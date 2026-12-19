import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CalendarDays, MapPin, Pause, Play, Search, Ticket } from 'lucide-react';
import { EventItem, eventFromPrice, eventPath, isPastEvent, salesClosed, ticketsOnSale } from '../types';
import { eventCities, eventEndDay, eventSortTime, eventStartDay } from '../eventDates';
import { categories } from '../data';
import { useLocalCurrency } from '../currency';
import { hasFormattedDescription } from '../../api/_lib/codeEvents';
import { isHeadingLine } from '../descriptionBlocks';
import { TicketShape } from './Decor';

// ── Home page hero: a slider of the next upcoming events ──────────────────
// Each slide shows the event's banner in full (banners carry their own
// artwork and text, so they are never cropped to fill the screen), the same
// banner blurred behind the whole section, and the title, a short
// description, date, place and price with a button to the event page.
// Slides move on by themselves; a progress bar under each shows when. They
// stop while the pointer is over the slider, while it is scrolled away or
// the tab is hidden, when keyboard focus is inside, after "Pause", and
// always for people who prefer reduced motion.

interface HeroSectionProps {
  /** Live events: the slider shows the next few that haven't happened yet. */
  events?: EventItem[];
  /** True until the events have loaded. */
  loading?: boolean;
  onSearchSubmit: (filters: { query: string; city: string }) => void;
}

const SLIDE_MS = 7000;
const MAX_SLIDES = 6;
const DAY = 24 * 60 * 60 * 1000;
const overline = 'text-[10px] font-bold tracking-[0.18em] uppercase';
const CATEGORY_NAMES = new Map(categories.map((c) => [c.id, c.name]));

/** One or two sentences from the event's description, for the slide. */
function shortDescription(event: EventItem, max = 170): string {
  const lines = (event.description || '').split(/\n+/).map((s) => s.trim());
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

const pad = (n: number) => String(n).padStart(2, '0');

/** Fades and lifts a slide's text in, one line after another. */
const rise = (on: boolean) =>
  `transition-[opacity,transform] ease-[cubic-bezier(0.2,0.7,0.2,1)] ${on ? 'opacity-100 translate-y-0 duration-700' : 'opacity-0 translate-y-3 duration-300'}`;
const riseDelay = (on: boolean, ms: number): React.CSSProperties | undefined => (on ? { transitionDelay: `${ms + 150}ms` } : undefined);

const arrowButton =
  'w-10 h-10 sm:w-11 sm:h-11 inline-flex items-center justify-center bg-black/55 backdrop-blur-md border border-white/25 text-white hover:bg-[#ffed00] hover:text-black hover:border-[#ffed00] transition-colors cursor-pointer';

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

  const count = slides.length;
  const [index, setIndex] = useState(0);
  const active = count ? Math.min(index, count - 1) : 0;
  const go = (i: number) => {
    if (count) setIndex(((i % count) + count) % count);
  };

  // Slides appear with their entrance animation once they first have content
  // (a moment after they're drawn hidden, so the fade-in has a start).
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!count || ready) return;
    const t = window.setTimeout(() => setReady(true), 60);
    return () => window.clearTimeout(t);
  }, [count, ready]);

  // ---- When the slides move on by themselves
  const reducedMotion = useMemo(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    [],
  );
  const [userPaused, setUserPaused] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const [inView, setInView] = useState(true);
  const [pageVisible, setPageVisible] = useState(true);
  const sectionRef = useRef<HTMLElement>(null);
  const tablistRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onVisibility = () => setPageVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const autoplay = count > 1 && !reducedMotion;
  const running = autoplay && ready && !userPaused && !hovering && !keyboardFocus && inView && pageVisible;

  // ---- Swipe between slides on the banner
  const drag = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  const onPointerDown = (e: React.PointerEvent) => {
    swiped.current = false;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    drag.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const start = drag.current;
    drag.current = null;
    if (!start || count < 2) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      swiped.current = true;
      go(active + (dx < 0 ? 1 : -1));
    }
  };
  // A swipe that ends on the banner isn't a click on it.
  const onBannerClick = (e: React.MouseEvent) => {
    if (swiped.current) {
      e.preventDefault();
      swiped.current = false;
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (count < 2 || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    const next = (((active + (e.key === 'ArrowRight' ? 1 : -1)) % count) + count) % count;
    go(next);
    if ((e.target as HTMLElement).getAttribute('role') === 'tab') {
      tablistRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
    }
  };

  const priceLabel = (e: EventItem) => {
    if (!ticketsOnSale(e)) return salesClosed(e) ? 'Sales closed' : 'On sale soon';
    const from = eventFromPrice(e);
    return from > 0 ? `From ${formatFrom(from, e)}` : 'Tickets on sale';
  };

  const [searchVal, setSearchVal] = useState('');
  const [cityVal, setCityVal] = useState('');

  const current = slides[active];
  const when = current ? whenLabel(current) : null;

  return (
    <section
      ref={sectionRef}
      id="hero-section"
      className="relative bg-black text-white overflow-hidden"
      aria-roledescription="carousel"
      aria-label="Upcoming events"
    >
      <h1 className="sr-only">Jazba Tickets: concerts, qawwali nights, comedy and festivals in the UK, Pakistan and beyond</h1>

      {/* The current banner, blurred into the background */}
      <div aria-hidden className="absolute inset-0 pointer-events-none">
        {slides.map((e, i) =>
          e.image ? (
            <img
              key={e.id}
              src={e.image}
              alt=""
              referrerPolicy="no-referrer"
              decoding="async"
              className={`absolute inset-0 w-full h-full object-cover scale-125 blur-[70px] saturate-150 transition-opacity duration-[1400ms] ease-out ${
                ready && i === active ? 'opacity-[0.55]' : 'opacity-0'
              }`}
            />
          ) : null,
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-black/70 to-black" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(255,237,0,0.10),transparent_55%)]" />
      </div>

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 md:px-8 pt-5 pb-7 sm:pt-10 sm:pb-9 lg:pt-14 lg:pb-11">
        {count === 0 ? (
          loading ? <HeroSkeleton /> : <EmptyHero />
        ) : (
          <div
            onPointerEnter={(e) => e.pointerType === 'mouse' && setHovering(true)}
            onPointerLeave={(e) => e.pointerType === 'mouse' && setHovering(false)}
            onFocus={(e) => {
              if ((e.target as HTMLElement).matches?.(':focus-visible')) setKeyboardFocus(true);
            }}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setKeyboardFocus(false);
            }}
            onKeyDown={onKeyDown}
          >
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 lg:gap-12 items-center">
              {/* BANNER — the event's artwork, shown whole */}
              <div className="lg:col-span-7 lg:order-2">
                <div
                  className="relative aspect-video overflow-hidden bg-white/[0.04] ring-1 ring-white/10 select-none"
                  style={{ touchAction: 'pan-y' }}
                  onPointerDown={onPointerDown}
                  onPointerUp={onPointerUp}
                  onPointerCancel={() => (drag.current = null)}
                >
                  {slides.map((e, i) => {
                    const on = ready && i === active;
                    return (
                      <Link
                        key={e.id}
                        to={eventPath(e)}
                        tabIndex={-1}
                        aria-hidden
                        draggable={false}
                        onClick={onBannerClick}
                        className={`absolute inset-0 block transition-opacity duration-700 ease-out ${on ? 'opacity-100 z-[1]' : 'opacity-0 pointer-events-none'}`}
                      >
                        {e.image ? (
                          <img
                            src={e.image}
                            alt=""
                            draggable={false}
                            referrerPolicy="no-referrer"
                            loading={i === 0 ? 'eager' : 'lazy'}
                            fetchPriority={i === 0 ? 'high' : 'auto'}
                            decoding="async"
                            className={`w-full h-full object-cover transition-transform duration-[7000ms] ease-out ${on ? 'scale-100' : 'scale-[1.07]'}`}
                          />
                        ) : (
                          <span className="w-full h-full flex items-center justify-center bg-gradient-to-br from-neutral-800 to-black">
                            <TicketShape className="w-28 h-16 text-white/20" />
                          </span>
                        )}
                      </Link>
                    );
                  })}

                  <div aria-hidden className="absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-black/70 via-black/20 to-transparent pointer-events-none z-[2]" />

                  {when && (
                    <span
                      key={`when-${current.id}`}
                      className="jz-rise absolute top-3 left-3 sm:top-4 sm:left-4 z-[3] bg-[#ffed00] text-black text-[11px] font-bold tracking-[0.14em] uppercase px-2.5 py-1.5"
                    >
                      {when}
                    </span>
                  )}

                  <span aria-hidden className="hidden sm:inline absolute sm:bottom-5 sm:left-5 z-[3] font-display font-bold text-sm tabular-nums tracking-wider">
                    <span className="text-[#ffed00]">{pad(active + 1)}</span>
                    <span className="text-white/55"> / {pad(count)}</span>
                  </span>

                  {count > 1 && (
                    <div className="absolute bottom-3 right-3 sm:bottom-4 sm:right-4 z-[3] flex gap-2">
                      <button type="button" onClick={() => go(active - 1)} aria-label="Previous event" className={arrowButton}>
                        <ArrowLeft className="w-4 h-4" />
                      </button>
                      <button type="button" onClick={() => go(active + 1)} aria-label="Next event" className={arrowButton}>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* TEXT — every slide sits in the same cell, so the hero keeps
                  the height of the longest one and nothing below it jumps. */}
              <div className="lg:col-span-5 lg:order-1 grid" aria-live={running ? 'off' : 'polite'}>
                {slides.map((e, i) => {
                  const on = ready && i === active;
                  const category = CATEGORY_NAMES.get(e.category) || e.category;
                  return (
                    <div
                      key={e.id}
                      id={`hero-slide-${i}`}
                      role="group"
                      aria-roledescription="slide"
                      aria-label={`${i + 1} of ${count}`}
                      aria-hidden={i !== active}
                      className={`col-start-1 row-start-1 self-start lg:self-center min-w-0 ${on ? 'visible' : 'invisible'}`}
                      style={{ transitionProperty: 'visibility', transitionDelay: on ? '0ms' : '300ms' }}
                    >
                      <span className={`${overline} text-[#ffed00] inline-flex items-center gap-2 ${rise(on)}`} style={riseDelay(on, 0)}>
                        <TicketShape className="w-6 h-4" /> Upcoming
                        {category && <span className="text-white/55">· {category}</span>}
                      </span>

                      <h2
                        className={`font-display font-bold text-[30px] leading-[1.02] sm:text-[42px] sm:leading-[0.98] xl:text-[50px] tracking-tight mt-4 line-clamp-3 ${rise(on)}`}
                        style={riseDelay(on, 70)}
                      >
                        {e.title}
                      </h2>

                      {e.subtitle && (
                        <p className={`text-[#ffed00] font-bold text-base sm:text-lg mt-3 line-clamp-1 ${rise(on)}`} style={riseDelay(on, 130)}>
                          {e.subtitle}
                        </p>
                      )}

                      <p className={`text-white/70 text-[15px] sm:text-base leading-relaxed mt-4 max-w-xl line-clamp-3 ${rise(on)}`} style={riseDelay(on, 190)}>
                        {shortDescription(e)}
                      </p>

                      <ul className={`mt-5 flex flex-wrap gap-x-5 gap-y-2.5 text-[13px] sm:text-sm text-white/85 ${rise(on)}`} style={riseDelay(on, 250)}>
                        <li className="inline-flex items-center gap-2">
                          <CalendarDays className="w-4 h-4 text-[#ffed00] shrink-0" /> {dateLabel(e)}
                        </li>
                        {e.location && (
                          <li className="inline-flex items-center gap-2 min-w-0 max-w-full">
                            <MapPin className="w-4 h-4 text-[#ffed00] shrink-0" /> <span className="truncate">{e.location}</span>
                          </li>
                        )}
                        <li className="inline-flex items-center gap-2">
                          <Ticket className="w-4 h-4 text-[#ffed00] shrink-0" /> {priceLabel(e)}
                        </li>
                      </ul>

                      <div className={`mt-7 flex flex-wrap gap-3 ${rise(on)}`} style={riseDelay(on, 310)}>
                        <Link
                          to={eventPath(e)}
                          className="jz-cta bg-[#ffed00] text-black font-bold text-sm px-7 py-4 hover:bg-[#e6d200] transition-colors inline-flex items-center gap-2"
                          aria-label={`View details: ${e.title}`}
                        >
                          View details <ArrowRight className="w-4 h-4 jz-cta-arrow" />
                        </Link>
                        <Link
                          to="/events"
                          className="bg-white/5 text-white border border-white/50 font-bold text-sm px-7 py-4 hover:bg-white/10 hover:border-white transition-colors"
                        >
                          All events
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* PROGRESS + UP NEXT — a bar per slide on phones; with the
                banner, date and title on bigger screens. The active bar
                filling up is what moves the slider on. */}
            {count > 1 && (
              <div className="mt-5 sm:mt-8 lg:mt-10 flex items-center lg:items-start gap-3 sm:gap-4">
                {autoplay && (
                  <button
                    type="button"
                    onClick={() => setUserPaused((p) => !p)}
                    aria-label={userPaused ? 'Play slideshow' : 'Pause slideshow'}
                    className="shrink-0 w-9 h-9 lg:-mt-[3px] inline-flex items-center justify-center border border-white/25 text-white/80 hover:text-black hover:bg-[#ffed00] hover:border-[#ffed00] transition-colors cursor-pointer"
                  >
                    {userPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                  </button>
                )}
                <div
                  ref={tablistRef}
                  role="tablist"
                  aria-label="Choose an upcoming event"
                  className="flex-1 min-w-0 grid gap-2 lg:gap-5"
                  style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
                >
                  {slides.map((e, i) => {
                    const on = i === active;
                    return (
                      <button
                        key={e.id}
                        type="button"
                        role="tab"
                        aria-selected={on}
                        aria-controls={`hero-slide-${i}`}
                        tabIndex={on ? 0 : -1}
                        aria-label={`${e.title}${e.date ? `, ${e.date}` : ''}`}
                        onClick={() => go(i)}
                        className="group min-w-0 flex flex-col justify-start text-left cursor-pointer py-4 lg:py-0"
                      >
                        <span className={`block relative h-[3px] overflow-hidden transition-colors ${on ? 'bg-white/40' : 'bg-white/15 group-hover:bg-white/30'}`}>
                          {on && (
                            <span
                              key={`fill-${active}`}
                              className={`absolute inset-0 bg-[#ffed00] ${autoplay ? 'jz-hero-fill' : ''}`}
                              style={{ animationDuration: `${SLIDE_MS}ms`, animationPlayState: running ? 'running' : 'paused' }}
                              onAnimationEnd={(ev) => {
                                if (ev.target === ev.currentTarget) go(active + 1);
                              }}
                            />
                          )}
                        </span>
                        <span className="hidden lg:flex items-center gap-3 mt-3.5">
                          {e.image && (
                            <span className={`hidden xl:block relative w-[76px] aspect-video shrink-0 overflow-hidden bg-white/10 transition-opacity ${on ? 'opacity-100' : 'opacity-45 group-hover:opacity-80'}`}>
                              <img src={e.image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                            </span>
                          )}
                          <span className="min-w-0">
                            <span className={`block ${overline} ${on ? 'text-[#ffed00]' : 'text-white/45'}`}>{e.date || 'Date TBA'}</span>
                            <span className={`block text-[13px] font-bold leading-snug mt-1 line-clamp-2 transition-colors ${on ? 'text-white' : 'text-white/55 group-hover:text-white/85'}`}>
                              {e.title}
                            </span>
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* FIND TICKETS — a slim search under the slider */}
      <div className="relative z-10 border-t border-white/10 bg-black/50 backdrop-blur-md">
        <form
          role="search"
          aria-label="Find tickets"
          className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 py-5 sm:py-6 grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1fr)_minmax(0,15rem)_auto] gap-x-4 md:gap-x-8 gap-y-4 items-end"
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
              <Search className="absolute right-0 top-1/2 -translate-y-1/2 w-4 h-4 text-white/40 pointer-events-none" />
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
              <MapPin className="absolute right-0 top-1/2 -translate-y-1/2 w-4 h-4 text-white/40 pointer-events-none" />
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
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 lg:gap-12 items-center" aria-busy="true">
      <span className="sr-only">Loading upcoming events</span>
      <div aria-hidden className="lg:col-span-7 lg:order-2 aspect-video bg-white/[0.06] animate-pulse" />
      <div aria-hidden className="lg:col-span-5 lg:order-1 space-y-4">
        <div className="h-3 w-40 bg-white/10 animate-pulse" />
        <div className="h-9 sm:h-12 w-11/12 bg-white/10 animate-pulse" />
        <div className="h-9 sm:h-12 w-2/3 bg-white/10 animate-pulse" />
        <div className="h-4 w-full bg-white/[0.07] animate-pulse !mt-6" />
        <div className="h-4 w-4/5 bg-white/[0.07] animate-pulse" />
        <div className="h-12 w-44 bg-white/10 animate-pulse !mt-8" />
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
