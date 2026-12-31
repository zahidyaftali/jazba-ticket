import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarDays, MapPin, Search, Ticket } from 'lucide-react';
import { EventItem, eventFromPrice, eventPath, isPastEvent, salesClosed, ticketsOnSale } from '../types';
import { eventCities, eventEndDay, eventSortTime, eventStartDay } from '../eventDates';
import { categories } from '../data';
import { useLocalCurrency } from '../currency';
import { hasFormattedDescription } from '../../api/_lib/codeEvents';
import { descriptionText } from '../../api/_lib/descriptionText';
import { isHeadingLine } from '../descriptionBlocks';
import BlindsSlider, { BlindsSlide } from './BlindsSlider';
import { TicketShape } from './Decor';

// ── Home page hero: a slider of the next upcoming events ──────────────────
// Each event's banner turns over into the next in slats (BlindsSlider), with
// the title, date, place and price and a button to the event page, and a slim
// search underneath.

interface HeroSectionProps {
  /** Live events: the slider shows the next few that haven't happened yet. */
  events?: EventItem[];
  /** True until the events have loaded. */
  loading?: boolean;
  onSearchSubmit: (filters: { query: string; city: string }) => void;
}

const MAX_SLIDES = 6;
const DAY = 24 * 60 * 60 * 1000;
const overline = 'text-[10px] font-bold tracking-[0.18em] uppercase';
const CATEGORY_NAMES = new Map(categories.map((c) => [c.id, c.name]));

/** One or two sentences from the event's description, for the slide. */
function shortDescription(event: EventItem, max = 170): string {
  const lines = descriptionText(event.description || '', { skipHeadings: true }).split(/\n+/).map((s) => s.trim());
  // A formatted description opens with a heading: use the text under it.
  const first = lines.find((s) => s && !(hasFormattedDescription(event.id) && isHeadingLine(s))) || '';
  const text = first.replace(/\s+/g, ' ');
  if (!text) return event.location ? `Live at ${event.location}.` : '';
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const sentenceEnd = cut.lastIndexOf('. ');
  if (sentenceEnd > max * 0.5) return cut.slice(0, sentenceEnd + 1);
  return `${cut.slice(0, cut.lastIndexOf(' ')).replace(/[\s,;:–—-]+$/, '')}…`;
}

/** "Fri 18 Dec 2026", or "Sat 6 Nov – Sun 8 Nov 2026" for a run of days. */
function dateLabel(event: EventItem): string {
  const start = eventStartDay(event);
  if (!start) return event.fullDate || [event.date, event.year].filter(Boolean).join(' ') || 'Date to be announced';
  const fmt = (d: Date, withYear: boolean) =>
    d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) });
  const end = eventEndDay(event);
  return end && end.getTime() > start.getTime() ? `${fmt(start, false)} – ${fmt(end, true)}` : fmt(start, true);
}

/** "Today", "Tomorrow", "In 5 days": only for shows in the next two weeks. */
function whenLabel(event: EventItem): string | null {
  const start = eventStartDay(event);
  if (!start) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((start.getTime() - today.getTime()) / DAY);
  if (days < 0) return 'On now';
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return days <= 14 ? `In ${days} days` : null;
}

/** Behind the words of an event without a banner. */
const PLAIN = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='9'%3E%3Crect width='16' height='9' fill='%23222'/%3E%3C/svg%3E";

export default function HeroSection({ events = [], loading = false, onSearchSubmit }: HeroSectionProps) {
  const { formatFrom } = useLocalCurrency();

  // The next few shows, soonest first. Shows whose ticket sales have closed
  // stay in, after the ones people can still book.
  const slides = useMemo(
    () =>
      events
        .filter((e) => !isPastEvent(e))
        .map((e) => ({ e, closed: salesClosed(e) }))
        .sort((a, b) => Number(a.closed) - Number(b.closed) || eventSortTime(a.e) - eventSortTime(b.e))
        .slice(0, MAX_SLIDES)
        .map(({ e }) => e),
    [events],
  );

  // Cities with shows coming up, busiest first, for the search's "Where".
  const cities = useMemo(() => {
    const counts = new Map<string, number>();
    events.filter((e) => !isPastEvent(e)).forEach((e) => eventCities(e).forEach((c) => counts.set(c, (counts.get(c) || 0) + 1)));
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([c]) => c);
  }, [events]);

  const priceLabel = (e: EventItem) => {
    if (!ticketsOnSale(e)) return salesClosed(e) ? 'Sales closed' : 'On sale soon';
    const from = eventFromPrice(e);
    return from > 0 ? `From ${formatFrom(from, e)}` : 'Tickets on sale';
  };

  const [searchVal, setSearchVal] = useState('');
  const [cityVal, setCityVal] = useState('');

  const items: BlindsSlide[] = slides.map((e) => ({
    key: e.id,
    src: e.image || PLAIN,
    title: e.title,
    kicker: <>{whenLabel(e) || 'Upcoming'}<span className="text-white/75"> · {CATEGORY_NAMES.get(e.category) || e.category}</span></>,
    details: (
      <>
        <p className="text-white/70 text-[15px] sm:text-base leading-relaxed max-w-xl line-clamp-3">{shortDescription(e)}</p>
        <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm text-white/90">
          <li className="inline-flex items-center gap-2"><CalendarDays className="w-4 h-4 text-[#ffed00] shrink-0" /> {dateLabel(e)}</li>
          {e.location && <li className="inline-flex items-center gap-2 min-w-0 max-w-full"><MapPin className="w-4 h-4 text-[#ffed00] shrink-0" /> <span className="truncate">{e.location}</span></li>}
          <li className="inline-flex items-center gap-2"><Ticket className="w-4 h-4 text-[#ffed00] shrink-0" /> {priceLabel(e)}</li>
        </ul>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link to={eventPath(e)} aria-label={`View details: ${e.title}`} className="jz-cta bg-[#ffed00] text-black font-bold text-sm px-7 py-3.5 hover:bg-[#e6d200] transition-colors inline-flex items-center gap-2">
            View details <ArrowRight className="w-4 h-4 jz-cta-arrow" />
          </Link>
          <Link to="/events" className="bg-white/15 backdrop-blur-md text-white font-bold text-sm px-7 py-3.5 hover:bg-white/25 transition-colors">All events</Link>
        </div>
      </>
    ),
  }));
  // A different set of events starts the slider afresh.
  const setKey = items.map((i) => i.key + i.src).join('|');

  return (
    <section id="hero-section" className="relative -mt-[60px] bg-black text-white overflow-hidden">
      <h1 className="sr-only">Jazba Tickets: concerts, qawwali nights, comedy and festivals in the UK, Pakistan and beyond</h1>
      {items.length > 0 ? (
        <div className="pt-[60px]"><React.Fragment key={setKey}><BlindsSlider slides={items} /></React.Fragment></div>
      ) : loading ? (
        <HeroSkeleton />
      ) : (
        <div className="pt-[60px] max-w-7xl mx-auto px-4 sm:px-6 md:px-8"><EmptyHero /></div>
      )}

      {/* FIND TICKETS — a slim search under the slider */}
      <div className="relative z-10 bg-black/50 backdrop-blur-md">
        <form
          role="search"
          aria-label="Find tickets"
          className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 py-4 grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1fr)_minmax(0,15rem)_auto] gap-x-3 md:gap-x-4 gap-y-3 items-end"
          onSubmit={(e) => {
            e.preventDefault();
            onSearchSubmit({ query: searchVal.trim(), city: cityVal });
          }}
        >
          <div className="col-span-2 md:col-span-1">
            <label className={`${overline} text-white/55 block mb-1.5`} htmlFor="finder-query">Find tickets</label>
            <div className="relative">
              <input
                type="text"
                id="finder-query"
                value={searchVal}
                onChange={(e) => setSearchVal(e.target.value)}
                placeholder="Artist, event or venue"
                className="w-full bg-transparent text-white placeholder-white/40 pr-8 py-2.5 text-base sm:text-sm"
                enterKeyHint="search"
              />
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-white/40 pointer-events-none" />
            </div>
          </div>

          <div className="min-w-0">
            <label className={`${overline} text-white/55 block mb-1.5`} htmlFor="finder-city">Where</label>
            <div className="relative">
              <select
                id="finder-city"
                value={cityVal}
                onChange={(e) => setCityVal(e.target.value)}
                className="w-full bg-transparent text-base sm:text-sm py-2.5 pr-8 cursor-pointer appearance-none"
                style={{ color: cityVal ? '#fff' : 'rgba(255,255,255,0.45)' }}
              >
                <option value="" className="bg-[#111111] text-white">Any city</option>
                {cities.map((c) => (
                  <option key={c} value={c} className="bg-[#111111] text-white">{c}</option>
                ))}
              </select>
              <MapPin className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-white/40 pointer-events-none" />
            </div>
          </div>

          <button
            type="submit"
            className="jz-cta bg-[#ffed00] text-black font-bold text-sm px-6 sm:px-7 py-3.5 cursor-pointer hover:bg-[#e6d200] transition-colors inline-flex items-center justify-center gap-2"
            id="hero-submit-search-btn"
          >
            <Search className="w-4 h-4 jz-cta-icon" /> <span className="hidden sm:inline">Search events</span><span className="sm:hidden">Search</span>
          </button>
        </form>
      </div>
    </section>
  );
}

/** Shown while events load, in the slider's own shape so nothing moves. */
function HeroSkeleton() {
  return (
    <div aria-busy="true" className="pt-[60px]">
      <span className="sr-only">Loading upcoming events</span>
      <div aria-hidden className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 pt-4 sm:pt-6 lg:pt-8 pb-5 lg:pb-7">
        <div className="grid lg:grid-cols-12 gap-6 lg:gap-12 items-center">
          <div className="lg:col-span-7 lg:order-2 aspect-video rounded-xl bg-white/[0.06] animate-pulse" />
          <div className="lg:col-span-5 space-y-4">
            <div className="h-3 w-40 bg-white/10 animate-pulse" />
            <div className="h-9 lg:h-12 w-11/12 bg-white/10 animate-pulse" />
            <div className="h-9 lg:h-12 w-2/3 bg-white/10 animate-pulse" />
            <div className="h-16 w-full bg-white/[0.07] animate-pulse" />
            <div className="h-12 w-44 bg-white/10 animate-pulse" />
          </div>
        </div>
        <div className="mt-6 h-11" />
      </div>
    </div>
  );
}

/** No upcoming shows to slide through: the site's own welcome instead. */
function EmptyHero() {
  return (
    <div className="py-8 sm:py-14 max-w-2xl">
      <span className={`${overline} text-[#ffed00] inline-flex items-center gap-2`}>
        <TicketShape className="w-6 h-4" /> Live events in the UK, Pakistan &amp; beyond
      </span>
      <h2 className="font-display font-bold text-[40px] sm:text-5xl md:text-[60px] leading-[0.95] tracking-tight mt-5">
        Your next great night out, <span className="text-[#ffed00]">booked in a minute.</span>
      </h2>
      <p className="text-white/70 text-base sm:text-lg mt-6 max-w-xl leading-relaxed">
        New shows are on their way. See every event we have listed, or check back soon.
      </p>
      <Link
        to="/events"
        className="jz-cta mt-9 bg-[#ffed00] text-black font-bold text-sm px-7 py-4 hover:bg-[#e6d200] transition-colors inline-flex items-center gap-2"
      >
        Browse events <ArrowRight className="w-4 h-4 jz-cta-arrow" />
      </Link>
    </div>
  );
}
