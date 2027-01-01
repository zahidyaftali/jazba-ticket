import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowLeft, Calendar, MapPin, Clock, Ticket, Check,
  Share2, ShieldCheck, Heart, Plus, Minus, ChevronDown, ChevronUp, Image as ImageIcon, X, ArrowRight, ExternalLink, Info,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Block, ContentSectionView } from './EventContent';
import { descriptionBlocks } from '../descriptionBlocks';
import { DescriptionView } from '../descriptionHtml';
import { isHtmlDescription } from '../../api/_lib/descriptionText';
import { eventVideo, hasFormattedDescription } from '../../api/_lib/codeEvents';
import EventVideoSection from './EventVideo';
import {
  EventItem, TicketTier, defaultTier, getAvailableTiers, isPastEvent, findPromo, promoTimingReason,
  orderDiscount, salePrice, salePriceLabel, eventFromPrice, salesClosed, ticketsOnSale,
} from '../types';
import { NewYearBox } from './NewYearOffer';
import { SaleBanner, SaleTag } from './SaleBadge';
import { motion, AnimatePresence } from 'motion/react';
import type { OrganizerProfile } from '../services/backendService';
import { resolveEventOrganizer, sameOrganizerName } from '../organizerLookup';
import PresenterCard from './PresenterCard';
import { shareOrCopy } from '../share';
import { currencyCodeFor, regionForEvent, useLocalCurrency } from '../currency';
import { useSavedEvents } from '../savedEvents';
import { eventCities, eventSortTime, eventTimeZone } from '../eventDates';
import { AddToCalendar, DirectionsLink } from './AddToCalendar';
import WaitlistForm from './WaitlistForm';
import { salesEndLabel, tierState, useAvailability } from '../useAvailability';
import { checkPromoCode } from '../services/organizerToolsService';
import SeatPicker, { pickLabel, useSeatPlan } from './seating/SeatPicker';
import { GlowField } from './Decor';
import { categoryLabel } from '../data';
import TicketTypes from './TicketTypes';
import EventReviews from './EventReviews';
import { Chosen, OrderLineInput, priceChosen, settle, toLines } from '../orderLines';

interface EventDetailPageProps {
  event: EventItem;
  allEvents: EventItem[];
  onBack: () => void;
  /** promo: the code applied on this page ('' when none), kept at checkout. */
  onBook: (event: EventItem, quantity: number, tier: TicketTier, promo: string, seats?: string[], lines?: OrderLineInput[]) => void;
  onSelectRelatedEvent: (event: EventItem) => void;
  onRequireLogin: () => void;
  /** A draft or event in review, seen by its organiser or an admin: shown
   *  as buyers will see it, but nothing can be booked. */
  preview?: boolean;
}

const overline = 'text-[10px] font-bold tracking-[0.18em] uppercase';

export default function EventDetailPage({
  event,
  allEvents,
  onBack,
  onBook,
  onSelectRelatedEvent,
  onRequireLogin,
  preview = false,
}: EventDetailPageProps) {
  const { isSaved, toggleSaved } = useSavedEvents();
  const isLiked = isSaved(event.id);
  const [shareCopied, setShareCopied] = useState(false);
  const { format, formatFrom, region } = useLocalCurrency();
  const formatPrecise = (usd: number) => format(usd, { precise: true }, event);
  const eventEnded = isPastEvent(event);

  // Booking rail
  const [ticketTier, setTicketTier] = useState<TicketTier>('general');
  // How many of each type. (With a seating plan the seats decide instead.)
  const [picks, setPicks] = useState<Chosen>({});
  // Seats chosen on the seating plan ("a2.*" is a standing place).
  const [seats, setSeats] = useState<string[]>([]);
  const [pickingSeats, setPickingSeats] = useState(false);
  const [promoCode, setPromoCode] = useState('');
  const [appliedPromo, setAppliedPromo] = useState(''); // '' when none
  const [promoError, setPromoError] = useState('');
  const [promoChecking, setPromoChecking] = useState(false);

  // Agenda accordion
  const [selectedAgendaId, setSelectedAgendaId] = useState<number | null>(0);

  // Organiser — their public profile (found by account or by name) and Follow
  const [organizerProfile, setOrganizerProfile] = useState<OrganizerProfile | null>(null);
  const organizerUserId = (event as any).organizerId as string | undefined;
  useEffect(() => {
    let cancelled = false;
    setOrganizerProfile(null);
    resolveEventOrganizer(event).then((profile) => {
      if (!cancelled) setOrganizerProfile(profile);
    });
    return () => { cancelled = true; };
  }, [event.id, organizerUserId, event.organizerName]);

  // Gallery zoom + FAQ accordion
  const [zoomImage, setZoomImage] = useState<string | null>(null);
  const [openFaqId, setOpenFaqId] = useState<number | null>(null);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    const first = defaultTier(getAvailableTiers(event));
    setPicks({ [first]: 1 });
    setSeats([]);
    setPickingSeats(false);
    setTicketTier(first);
    setAppliedPromo('');
    setPromoCode('');
    setPromoError('');
    setOpenFaqId(null);
  }, [event]);

  // Pricing — only the packages this event offers are shown. Totals use the
  // same maths as the checkout and the payment server.
  const availableTiers = getAvailableTiers(event);
  // Tickets left / sales ended per type (site events; the server re-checks).
  const avail = useAvailability(event);
  const stateOf = (t: (typeof availableTiers)[number]) => tierState(t, avail);
  const openTiers = availableTiers.filter((t) => stateOf(t).open);
  const allClosed = availableTiers.length > 0 && openTiers.length === 0;
  const chosen = availableTiers.find((t) => t.tier === ticketTier);
  const selectedTier = chosen && stateOf(chosen).open ? chosen : openTiers[0] || availableTiers[0];
  useEffect(() => {
    setPicks((p) => settle(availableTiers, stateOf, avail?.left ?? null, p));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [avail, event]);
  // With a seating plan, the seats chosen decide how many tickets. A package
  // that isn't on the plan is sold by number as usual.
  const plan = useSeatPlan(event.id, !!event.seating && !eventEnded, preview, pickingSeats);
  const needsSeats = !!event.seating && (!plan.data || plan.tiers.has(selectedTier?.tier ?? ''));
  const seatedQuantity = needsSeats ? Math.floor(seats.length / Math.max(1, selectedTier?.groupSize || 1)) : picks[selectedTier?.tier ?? ''] || 0;
  // One type at a time with numbered seats; otherwise any mix. A running sale
  // and a promo code don't add up: the bigger one applies, type by type.
  const chosenTickets: Chosen = event.seating ? { [selectedTier?.tier ?? '']: seatedQuantity } : picks;
  const priced = priceChosen(event, availableTiers, chosenTickets, appliedPromo, currencyCodeFor(regionForEvent(event, region)) as 'PKR' | 'GBP' | 'USD');
  const quantity = priced.count;
  const codeAccepted = appliedPromo !== '';
  const discount = orderDiscount(appliedPromo, event.id, selectedTier);
  const promoApplied = priced.usesCode;

  const applyPromo = async (code: string) => {
    const clean = code.trim().toUpperCase();
    if (!clean) return;
    if (findPromo(clean, event.id)) {
      setAppliedPromo(clean);
      setPromoError('');
      return;
    }
    // A built-in code before or after its dates (e.g. an early-bird offer).
    const timing = promoTimingReason(clean, event.id);
    if (timing) {
      setPromoError(timing);
      setAppliedPromo('');
      return;
    }
    // An organiser's own code: the server checks it, then it works here.
    setPromoChecking(true);
    const check = await checkPromoCode(clean, event.id);
    setPromoChecking(false);
    if (check.ok === true) {
      setAppliedPromo(clean);
      setPromoError('');
    } else {
      setPromoError((check as { reason: string }).reason || 'That code isn\'t valid.');
      setAppliedPromo('');
    }
  };
  const handleApplyPromo = (e: React.FormEvent) => {
    e.preventDefault();
    void applyPromo(promoCode);
  };

  const handleShare = async () => {
    const result = await shareOrCopy({
      title: event.title,
      text: `${event.title} — ${event.date}, ${event.location}. Tickets on Jazba Tickets.`,
    });
    if (result === 'copied') {
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2000);
    }
  };

  // ---- Page content: everything below is admin-managed on the event
  // document. A section only renders when its content has been added. ----
  const description = event.description?.trim() || '';
  const highlights = event.highlights?.length ? event.highlights : [];
  const artistsList = event.lineup?.length ? event.lineup : [];
  const agendaSchedule = (event.agenda || []).map((item, idx) => ({ ...item, id: idx }));
  const venueTransport = event.venueInfo?.transport?.length ? event.venueInfo.transport : [];
  const venueParking = event.venueInfo?.parking?.length ? event.venueInfo.parking : [];
  const venueAccess = event.venueInfo?.access?.length ? event.venueInfo.access : [];
  const mapUrl = event.venueInfo?.mapUrl?.trim() || '';
  const galleryImages = event.gallery?.length ? event.gallery : [];
  const faqList = (event.faqs || []).map((f, idx) => ({ ...f, id: idx }));
  const promoVideo = eventVideo(event.id);

  // Live Google Map: accepts a Google Maps embed URL, a share/place URL, or a
  // plain venue address. Share URLs are reduced to a clean place query (or
  // coordinates) before embedding — feeding a raw URL into the search embed is
  // what triggers Google's "Some custom on-map content could not be displayed".
  const mapEmbedSrc = (() => {
    if (!mapUrl) return '';
    if (mapUrl.includes('google.com/maps/embed')) return mapUrl;
    let query = mapUrl;
    if (/^https?:\/\//i.test(mapUrl)) {
      const placeMatch = mapUrl.match(/\/maps\/place\/([^/@?]+)/);
      const coordMatch = mapUrl.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
      let qParam = '';
      try { qParam = new URL(mapUrl).searchParams.get('q') || ''; } catch { /* not a parseable URL */ }
      query =
        qParam ||
        (placeMatch ? decodeURIComponent(placeMatch[1].replace(/\+/g, ' ')) : '') ||
        (coordMatch ? `${coordMatch[1]},${coordMatch[2]}` : '') ||
        event.location;
    }
    return `https://maps.google.com/maps?q=${encodeURIComponent(query)}&z=15&ie=UTF8&output=embed`;
  })();

  const hasVenueSection = !!mapEmbedSrc || venueTransport.length > 0 || venueParking.length > 0;

  // Organizer card: live organiser profile first, then admin-entered
  // details on the event itself; hidden when neither exists.
  // A live profile speaks for itself: the event's own organiser bio/logo
  // only fill in when there is no profile.
  const organizerDetails = organizerProfile || event.organizerName?.trim()
    ? {
        name: organizerProfile?.companyName || event.organizerName || '',
        bio: organizerProfile ? organizerProfile.description || '' : event.organizerBio || '',
        imageUrl: organizerProfile ? organizerProfile.logoUrl || '' : event.organizerImage || '',
      }
    : null;

  // Suggestions are shows you can still book: same organiser, city and
  // category first, then the soonest.
  const sameOrganizer = (evt: EventItem) =>
    (!!organizerUserId && (evt as any).organizerId === organizerUserId) ||
    (!!event.organizerName && evt.organizerName === event.organizerName);
  const cities = eventCities(event);
  // Who presents the event, one card each. When the event lists its
  // presenters (co-presented shows), that list sets the order and each
  // entry's own logo and bio; the organiser account running the event is
  // matched to its entry by name ("Toshi Music" = "Toshi Music (SMC-Private
  // Limited)"), or shown first when it isn't listed.
  const listed = (event.coPresenters || []).filter(
    (p, i, all) => !!p?.name?.trim() && all.findIndex((q) => sameOrganizerName(q?.name, p.name)) === i,
  );
  const ownerName = organizerProfile?.companyName || '';
  const presenters: { name: string; bio?: string; imageUrl?: string; organizerId?: string }[] = listed.length
    ? listed.map((p) => ({
        name: p.name.trim(),
        bio: p.bio,
        imageUrl: p.imageUrl,
        organizerId: ownerName && sameOrganizerName(p.name, ownerName) ? organizerUserId : undefined,
      }))
    : [];
  if (organizerDetails && !presenters.some((p) => sameOrganizerName(p.name, organizerDetails.name) || (ownerName && sameOrganizerName(p.name, ownerName)))) {
    presenters.unshift(
      listed.length
        ? { name: organizerDetails.name, organizerId: organizerUserId }
        : { name: event.organizerName?.trim() || organizerDetails.name, bio: event.organizerBio, imageUrl: event.organizerImage, organizerId: organizerUserId },
    );
  }
  const relatedEvents = allEvents
    .filter((evt) => evt.id !== event.id && !isPastEvent(evt))
    .map((evt) => ({
      evt,
      score:
        (sameOrganizer(evt) ? 1 : 0) +
        (eventCities(evt).some((c) => cities.includes(c)) ? 2 : 0) +
        (eventTimeZone(evt) && eventTimeZone(evt) === eventTimeZone(event) ? 1 : 0) +
        (evt.category === event.category ? 1 : 0),
    }))
    .sort((a, b) => b.score - a.score || eventSortTime(a.evt) - eventSortTime(b.evt))
    .slice(0, 3)
    .map((r) => r.evt);

  // Phones: a bar with the price and "Get tickets" until the ticket box is on screen.
  const ticketsRef = useRef<HTMLDivElement | null>(null);
  const [ticketsInView, setTicketsInView] = useState(false);
  const onSale = !preview && !eventEnded && ((availableTiers.length > 0 && !allClosed) || !!event.externalTicketUrl);
  useEffect(() => {
    const el = ticketsRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => setTicketsInView(entry.isIntersecting), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, [event.id, onSale]);
  const scrollToTickets = () => {
    const el = ticketsRef.current;
    if (!el) return;
    const header = document.getElementById('main-navigation-header')?.offsetHeight ?? 60;
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - header - 16, behavior: 'smooth' });
  };

  // Tours and partner-sold events list each date/city with its prices.
  const shows = event.shows?.length ? event.shows : [];
  const enquiryPackages = event.enquiryPackages?.length ? event.enquiryPackages : [];
  const externalHost = (() => {
    try {
      return event.externalTicketUrl ? new URL(event.externalTicketUrl).hostname.replace(/^www\./, '') : '';
    } catch {
      return '';
    }
  })();

  // Full post content (jazbaentertainment.com events) and where its ticket
  // block and line-up sat, so the page can follow the post's own order.
  const content = event.content?.length ? event.content : [];
  const ticketsAfter = content.findIndex((section) => section.blocks.some((b) => b.type === 'tickets'));
  const lineupInContent = content.some((section) => section.blocks.some((b) => b.type === 'lineup'));

  const solo = artistsList.length === 1 ? artistsList[0] : null;
  const lineupGrid = solo ? (
    // One performer: a wide card with a large photo
    <div className="bg-[#f7f7f7] rounded-xl overflow-hidden flex flex-col sm:flex-row">
      {solo.avatar && (
        <img src={solo.avatar} alt={solo.name} referrerPolicy="no-referrer" loading="lazy" className="w-full sm:w-56 h-72 sm:h-auto sm:min-h-56 object-cover object-top shrink-0" />
      )}
      <div className="p-6 sm:p-7 flex flex-col justify-center min-w-0">
        {solo.role && <span className={`${overline} text-[#666]`}>{solo.role}</span>}
        <h3 className="font-display font-bold text-2xl leading-tight mt-1.5">{solo.name}</h3>
        {solo.bio && <p className="text-[15px] text-[#444] leading-relaxed mt-3">{solo.bio}</p>}
        {solo.artistId && (
          <Link to={`/artists/${encodeURIComponent(solo.artistId)}`} className="inline-flex items-center gap-2 w-fit bg-black text-white text-sm font-bold px-5 py-3 mt-5 hover:bg-neutral-800 transition-colors">
            View artist <ArrowRight className="w-4 h-4" />
          </Link>
        )}
      </div>
    </div>
  ) : artistsList.length > 1 ? (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 jz-tiles">
      {artistsList.map((artist, idx) => (
        <div key={idx} className="bg-white p-6 text-center">
          <div className="w-16 h-16 rounded-full overflow-hidden mx-auto bg-[#f2f2f2] flex items-center justify-center">
            {artist.avatar ? (
              <img
                src={artist.avatar}
                alt={artist.name}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <span className="font-bold text-lg">{artist.name.charAt(0)}</span>
            )}
          </div>
          <h4 className="font-display font-bold text-base mt-4">{artist.name}</h4>
          <span className={`${overline} text-[#8a8a8a] block mt-1`}>{artist.role}</span>
          <p className="text-sm text-[#666] leading-relaxed mt-3">{artist.bio}</p>
        </div>
      ))}
    </div>
  ) : null;

  // Dates & venues (tours, partner-sold events) and enquiry-only packages.
  const ticketSections = (
    <>
      {/* Dates & venues — tours and partner-sold events, one row per city */}
      {shows.length > 0 && (
      <section>
        <h2 className="font-display font-bold text-2xl leading-[0.95]">
          {shows.length > 1 ? 'Dates & venues' : 'Tickets'}
        </h2>
        <div>
          {shows.map((show, idx) => (
            <div key={idx} className="py-3.5">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div className="min-w-0">
                  {show.when && <span className={`${overline} text-[#8a8a8a]`}>{show.when}</span>}
                  <h3 className="font-display font-bold text-xl mt-1.5">{show.name}</h3>
                  {show.details.map((line, i) => (
                    <p key={i} className="text-sm text-[#666] mt-1">{line}</p>
                  ))}
                </div>
                {event.externalTicketUrl && show.ticketUrl && !eventEnded && (
                  <a
                    href={show.ticketUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 bg-black text-white px-5 py-3 text-sm font-bold cursor-pointer hover:bg-neutral-800 transition-colors flex items-center justify-center gap-2"
                  >
                    Book {show.name} <ExternalLink className="w-4 h-4" />
                  </a>
                )}
              </div>
              {show.prices.length > 0 && (
                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 mt-4">
                  {show.prices.map((p, i) => (
                    <li key={i} className="flex items-baseline justify-between gap-4 py-3 text-sm">
                      <span className="min-w-0">
                        <span className="font-bold">{p.name}</span>
                        {p.note && <span className="block text-xs text-[#666] mt-0.5">{p.note}</span>}
                      </span>
                      <span className="font-display font-bold shrink-0">{p.price}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      </section>
      )}

      {/* Packages booked by enquiry, e.g. student batches */}
      {enquiryPackages.length > 0 && !eventEnded && (
      <section>
        <h2 className="font-display font-bold text-2xl leading-[0.95]">Group bookings</h2>
        <p className="text-sm text-[#666] leading-relaxed mt-6">
          These packages are booked directly with the Jazba team — get in touch and we'll reserve your places.
        </p>
        <ul className="mt-4">
          {enquiryPackages.map((p, i) => (
            <li key={i} className="flex items-baseline justify-between gap-4 py-2.5 text-sm">
              <span className="min-w-0">
                <span className="font-bold">{p.name}</span>
                {p.note && <span className="block text-xs text-[#666] mt-0.5">{p.note}</span>}
              </span>
              <span className="font-display font-bold shrink-0 text-right">
                {salePriceLabel(event.id, p) ? (
                  <>
                    <span className="block text-xs font-normal text-[#8a8a8a] line-through">{p.price}</span>
                    {salePriceLabel(event.id, p)}
                  </>
                ) : p.price}
              </span>
            </li>
          ))}
        </ul>
        <Link
          to="/contact"
          className="inline-flex items-center gap-2 bg-black text-white px-6 py-3.5 mt-6 text-sm font-bold hover:bg-neutral-800 transition-colors"
        >
          Enquire about group bookings <ArrowRight className="w-4 h-4" />
        </Link>
      </section>
      )}
    </>
  );

  return (
    <div className="jz-page bg-white min-h-screen text-black pb-24" id="event-detail-page">

      {preview && (
        <div className="bg-[#ffed00] text-black" role="status">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 py-3 text-sm flex items-start gap-2.5">
            <Info className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              <span className="font-bold">Preview.</span> This is how buyers will see your event. Only you and the Jazba team can open this
              page, and tickets can’t be booked until the event is approved.
            </span>
          </div>
        </div>
      )}

      {/* ── TOP STRIP ─────────────────────────────────────────── */}
      <div>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 h-14 flex items-center justify-between">
          <button
            onClick={onBack}
            className="flex items-center gap-2 text-black hover:opacity-60 text-sm font-bold transition-opacity cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>All events</span>
          </button>
          <div className="flex items-center gap-2">
            <button
              onClick={() => toggleSaved(event.id)}
              className="w-10 h-10 bg-[#f4f4f4] hover:bg-[#e8e8e8] flex items-center justify-center transition-colors cursor-pointer"
              title={isLiked ? 'Saved — tap to remove' : 'Save event'}
              aria-pressed={isLiked}
            >
              <Heart className={`w-4 h-4 ${isLiked ? 'fill-black text-black' : 'text-black'}`} />
            </button>
            <button
              onClick={handleShare}
              className="w-10 h-10 bg-[#f4f4f4] hover:bg-[#e8e8e8] flex items-center justify-center transition-colors cursor-pointer relative"
              title="Share event"
            >
              {shareCopied && (
                <span className="absolute -bottom-9 right-0 bg-black text-white text-[10px] font-bold py-1 px-3 whitespace-nowrap z-20">
                  Link copied
                </span>
              )}
              <Share2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* ── HERO — black band, full-bleed photo ───────────────── */}
      {/* Not overflow-hidden: the "Add to calendar" menu opens past the band. */}
      <section className="bg-black text-white relative">
        <div className="absolute inset-0 overflow-hidden">
          <img
            src={event.image}
            alt={event.title}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover opacity-40"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black via-black/60 to-black/20" />
        </div>
        <GlowField tone="dark" />

        <div className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 py-10 sm:py-14 relative z-10">
          <span className={`${overline} bg-[#ffed00] text-black px-3 py-1.5 inline-block`}>
            {categoryLabel(event.category)}
          </span>
          <h1 className="font-display font-bold text-4xl sm:text-5xl md:text-[56px] leading-[0.95] tracking-tight mt-5 max-w-3xl">
            {event.title}
          </h1>
          <span className="font-display font-bold text-2xl leading-[0.95] block mt-2">{event.subtitle}</span>
          {artistsList.length > 0 && (
            <p className="text-white/70 text-base sm:text-lg mt-5 max-w-2xl leading-relaxed">
              {shows.length > 1 ? `${shows.length} cities, one tour` : 'One night, one stage'} — featuring {artistsList.slice(0, 3).map((a) => a.name).join(', ')}.
            </p>
          )}

          <div className="flex flex-wrap gap-x-8 gap-y-3 mt-6 text-sm">
            <span className="flex items-center gap-2"><Calendar className="w-4 h-4 text-[#ffed00]" />{event.fullDate || `${event.date}, ${event.year || '2026'}`}</span>
            <span className="flex items-center gap-2"><Clock className="w-4 h-4 text-[#ffed00]" />{event.time}</span>
            <span className="flex items-center gap-2"><MapPin className="w-4 h-4 text-[#ffed00]" />{event.location}</span>
          </div>

          {!eventEnded && (
            <div className="flex flex-wrap gap-3 mt-6">
              <AddToCalendar event={event} variant="dark" />
              <DirectionsLink event={event} variant="dark" />
            </div>
          )}
        </div>
      </section>

      {/* ── BODY — white catalogue + booking rail ──────────────── */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 pt-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">

          {/* LEFT — content sections */}
          <div className="lg:col-span-7 space-y-9">

            {content.length > 0 ? (
              // Events from jazbaentertainment.com: the whole post, section by
              // section, in its own order. The ticket boxes go where the post had
              // its Tickets block, the performer cards where it had its line-up.
              content.map((section, idx) => (
                <React.Fragment key={idx}>
                  <ContentSectionView
                    section={section}
                    heading={idx === 0 && !section.heading ? 'About this event' : undefined}
                    lineup={lineupGrid}
                  />
                  {idx === ticketsAfter && ticketSections}
                </React.Fragment>
              ))
            ) : (
            <>
            {/* About — only when a description or highlights were added */}
            {(description || highlights.length > 0) && (
            <section>
              <h2 className="font-display font-bold text-2xl leading-[0.95]">About this event</h2>
              {isHtmlDescription(description) && <DescriptionView value={description} className="mt-6" />}
              {description && !isHtmlDescription(description) && hasFormattedDescription(event.id) && (
                <div className="space-y-5 mt-6">
                  {descriptionBlocks(description).map((block, idx) => (
                    <Block key={idx} block={block} lineup={null} />
                  ))}
                </div>
              )}
              {description && !isHtmlDescription(description) && !hasFormattedDescription(event.id) && (
                <div className="text-base text-[#222] leading-relaxed mt-6 space-y-4">
                  {description.split('\n').filter(Boolean).map((para, idx) => (
                    <p key={idx}>{para}</p>
                  ))}
                </div>
              )}

              {highlights.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 mt-4">
                  {highlights.map((h) => (
                    <div key={h} className="flex items-center gap-3 py-2.5 text-sm">
                      <Check className="w-4 h-4 shrink-0" />
                      <span>{h}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
            )}
            </>
            )}

            {ticketsAfter === -1 && ticketSections}
            {/* Promo video — reel on phones, landscape on wider screens */}
            {promoVideo && <EventVideoSection video={promoVideo} title={event.title} />}
            {/* Schedule — only when a running order was added */}
            {agendaSchedule.length > 0 && (
            <section>
              <div className="flex items-end justify-between">
                <h2 className="font-display font-bold text-2xl leading-[0.95]">Running order</h2>
                <span className={`${overline} text-[#8a8a8a]`}>Local time</span>
              </div>

              <div>
                {agendaSchedule.map((item) => {
                  const isSelected = selectedAgendaId === item.id;
                  return (
                    <div key={item.id} >
                      <button
                        onClick={() => setSelectedAgendaId(isSelected ? null : item.id)}
                        className="w-full flex items-center justify-between gap-4 py-5 cursor-pointer text-left group"
                      >
                        <div className="flex items-center gap-5 min-w-0">
                          <span className="font-bold text-sm w-20 shrink-0">{item.time}</span>
                          <h4 className="font-display font-bold text-base truncate group-hover:opacity-70 transition-opacity">
                            {item.title}
                          </h4>
                        </div>
                        {isSelected ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
                      </button>
                      <AnimatePresence initial={false}>
                        {isSelected && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.18 }}
                            className="overflow-hidden"
                          >
                            <p className="text-sm text-[#666] leading-relaxed pb-5 pl-25 sm:pl-[100px]">
                              {item.desc}
                            </p>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  );
                })}
              </div>
            </section>
            )}

            {/* Lineup — when performers were added and the post didn't already place them */}
            {lineupGrid && !lineupInContent && (
            <section>
              <h2 className="font-display font-bold text-2xl leading-[0.95]">On stage</h2>
              <div className="mt-4">{lineupGrid}</div>
            </section>
            )}

            {/* Stage & venue layout — only when a layout image was added */}
            {event.layoutImage && (
            <section>
              <h2 className="font-display font-bold text-2xl leading-[0.95]">Stage &amp; venue layout</h2>
              <button
                type="button"
                onClick={() => setZoomImage(event.layoutImage!)}
                className="group relative block w-full mt-4 overflow-hidden rounded-xl cursor-zoom-in bg-[#f7f7f7]"
                title="Tap to enlarge"
              >
                <img
                  src={event.layoutImage}
                  alt={`${event.title}: stage and venue layout`}
                  referrerPolicy="no-referrer"
                  className="w-full h-auto block"
                />
                <span className="absolute bottom-3 right-3 bg-black/75 text-white text-[11px] font-bold px-3 py-1.5 flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5" /> Tap to enlarge
                </span>
              </button>
            </section>
            )}

            {/* Venue — only when a map, transport or parking info was added */}
            {hasVenueSection && (
            <section>
              <h2 className="font-display font-bold text-2xl leading-[0.95]">Getting there</h2>

              {/* Live Google Map */}
              {mapEmbedSrc && (
                <div className="relative h-72 overflow-hidden rounded-xl mt-4 bg-[#f7f7f7]">
                  <iframe
                    src={mapEmbedSrc}
                    title={`Map — ${event.location}`}
                    className="w-full h-full border-0"
                    loading="lazy"
                    allowFullScreen
                    referrerPolicy="no-referrer-when-downgrade"
                  />
                </div>
              )}

              {(venueTransport.length > 0 || venueParking.length > 0) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 jz-tiles mt-6">
                  {venueTransport.length > 0 && (
                    <div className="bg-white p-6">
                      <span className={`${overline} text-[#666]`}>By public transport</span>
                      <ul className="text-sm text-[#222] leading-relaxed mt-3 space-y-2">
                        {venueTransport.map((line, idx) => (
                          <li key={idx}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {venueParking.length > 0 && (
                    <div className="bg-white p-6">
                      <span className={`${overline} text-[#666]`}>By car</span>
                      <ul className="text-sm text-[#222] leading-relaxed mt-3 space-y-2">
                        {venueParking.map((line, idx) => (
                          <li key={idx}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </section>
            )}

            {/* Access — what the organiser has told us; otherwise how to ask */}
            {!eventEnded && availableTiers.length > 0 && (
            <section>
              <h2 className="font-display font-bold text-2xl leading-[0.95]">Access</h2>
              {venueAccess.length > 0 && (
                <ul className="text-sm text-[#222] leading-relaxed mt-4 space-y-2">
                  {venueAccess.map((line, idx) => <li key={idx}>{line}</li>)}
                </ul>
              )}
              <p className="text-sm text-[#666] leading-relaxed mt-3">
                Need step-free entry, a wheelchair space, a companion seat or other help on the day?{' '}
                <Link to="/contact" className="font-bold text-black underline underline-offset-2">Tell us before you book</Link> and we’ll check with the venue.
              </p>
            </section>
            )}

            {/* Organizer and co-presenters — the same card for each */}
            {presenters.length > 0 && (
            <section>
              <h2 className="font-display font-bold text-2xl leading-[0.95]">Presented by</h2>
              <div className="mt-4 space-y-4">
                {presenters.map((p) => (
                  <React.Fragment key={p.name}>
                    <PresenterCard
                      name={p.name}
                      organizerId={p.organizerId}
                      bio={p.bio}
                      imageUrl={p.imageUrl}
                      allEvents={allEvents}
                      currentEventId={event.id}
                      onRequireLogin={onRequireLogin}
                    />
                  </React.Fragment>
                ))}
              </div>
            </section>
            )}

            {/* What people who had a ticket said; nothing until there is a review */}
            {eventEnded || !organizerUserId ? <EventReviews eventId={event.id} /> : <EventReviews organizerId={organizerUserId} />}

            {/* Gallery — only when past-show images were added */}
            {galleryImages.length > 0 && (
            <section>
              <h2 className="font-display font-bold text-2xl leading-[0.95]">From past shows</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 jz-tiles mt-4">
                {galleryImages.map((img, idx) => (
                  <button
                    key={idx}
                    onClick={() => setZoomImage(img)}
                    className="group relative h-28 sm:h-36 overflow-hidden cursor-zoom-in bg-[#f7f7f7]"
                  >
                    <img
                      src={img}
                      alt={`Gallery ${idx + 1}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                    />
                    <span className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                      <ImageIcon className="w-5 h-5 text-white" />
                    </span>
                  </button>
                ))}
              </div>
            </section>
            )}

            {/* FAQs — only when questions were added */}
            {faqList.length > 0 && (
            <section>
              <h2 className="font-display font-bold text-2xl leading-[0.95]">Good to know</h2>
              <div className="mt-4">
                {faqList.map((item) => {
                  const isOpen = openFaqId === item.id;
                  return (
                    <div key={item.id} >
                      <button
                        type="button"
                        onClick={() => setOpenFaqId(isOpen ? null : item.id)}
                        className="w-full flex items-center justify-between gap-4 py-5 text-left cursor-pointer group"
                      >
                        <span className="font-display font-bold text-base group-hover:opacity-70 transition-opacity">
                          {item.question}
                        </span>
                        <span className="w-8 h-8 rounded-full bg-[#f4f4f4] flex items-center justify-center shrink-0">
                          {isOpen ? <Minus className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                        </span>
                      </button>
                      <AnimatePresence initial={false}>
                        {isOpen && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.18 }}
                            className="overflow-hidden"
                          >
                            <p className="text-sm text-[#666] leading-relaxed pb-5">{item.answer}</p>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  );
                })}
              </div>
            </section>
            )}

          </div>

          {/* RIGHT — booking rail (or "event ended" notice) */}
          <div ref={ticketsRef} id="tickets" className="lg:col-span-5 lg:self-start">
            {eventEnded ? (
            <div className="jz-panel p-8">
              <span className={`${overline} bg-black text-white px-3 py-1.5 inline-block`}>Past event</span>
              <h3 className="font-display font-bold text-2xl leading-[0.95] mt-4">This event has ended</h3>
              <p className="text-sm text-[#666] leading-relaxed mt-3">
                {event.title} took place on {event.fullDate || `${event.date} ${event.year || ''}`.trim()} at {event.location}. Tickets are no longer on sale.
              </p>
              <button
                onClick={onBack}
                className="mt-6 w-full bg-[#ffed00] text-black py-4 font-bold text-sm cursor-pointer hover:bg-[#e6d200] transition-colors"
              >
                Browse upcoming events
              </button>
            </div>
            ) : allClosed ? (
            <div className="jz-panel p-6 sm:p-8">
              <span className={`${overline} bg-black text-[#ffed00] px-3 py-1.5 inline-block`}>
                {availableTiers.every((t) => stateOf(t).ended) ? 'Sales ended' : 'Sold out'}
              </span>
              <h3 className="font-display font-bold text-2xl leading-[0.95] mt-4">
                {availableTiers.every((t) => stateOf(t).ended) ? 'Ticket sales have closed' : 'This event is sold out'}
              </h3>
              <p className="text-sm text-[#666] leading-relaxed mt-3 mb-6">
                Tickets are sometimes released later. Join the waitlist and you’ll be among the first to hear.
              </p>
              <WaitlistForm eventId={event.id} eventTitle={event.title} compact />
            </div>
            ) : availableTiers.length === 0 ? (
            <div className="jz-panel p-8">
              <span className={`${overline} bg-[#ffed00] text-black px-3 py-1.5 inline-block`}>
                {event.externalTicketUrl ? 'Partner tickets' : 'On sale soon'}
              </span>
              <h3 className="font-display font-bold text-2xl leading-[0.95] mt-4">
                {event.externalTicketUrl ? 'Book with our partner' : 'Tickets on sale soon'}
              </h3>
              <p className="text-sm text-[#666] leading-relaxed mt-3">
                {event.externalTicketUrl
                  ? `Tickets for ${event.title} are sold by ${externalHost || 'our partner'}${shows.length > 1 ? ', with a separate booking link for each city' : ''}.`
                  : `Tickets for ${event.title} aren't on sale yet. Check back soon.`}
              </p>
              {event.externalTicketUrl ? (
                <a
                  href={event.externalTicketUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-6 w-full bg-[#ffed00] text-black py-4 font-bold text-sm cursor-pointer hover:bg-[#e6d200] transition-colors flex items-center justify-center gap-2"
                >
                  <Ticket className="w-4 h-4" /> Book on {externalHost || 'partner site'} <ExternalLink className="w-4 h-4" />
                </a>
              ) : (
                <button
                  onClick={onBack}
                  className="mt-6 w-full bg-black text-white py-4 font-bold text-sm cursor-pointer hover:bg-neutral-800 transition-colors"
                >
                  Browse upcoming events
                </button>
              )}
            </div>
            ) : (
            <div className="jz-panel jz-tickets">

              <SaleBanner eventId={event.id} />
              <NewYearBox
                eventId={event.id}
                applied={promoApplied ? appliedPromo : ''}
                busy={promoChecking}
                onApply={(code) => {
                  setPromoCode(code);
                  void applyPromo(code);
                }}
              />

              <div className="px-6 py-3">
                <span className={`${overline} text-[#666]`}>Tickets</span>
              </div>

              {/* Tier rows — only the packages this event offers */}
              {!event.seating && <TicketTypes event={event} tiers={availableTiers} avail={avail} chosen={picks} onChange={setPicks} format={formatPrecise} />}
              {event.seating && <div className="px-4 sm:px-5 pb-2 space-y-3">
                {availableTiers.map((option) => {
                  const { tier, name, note, price, groupSize } = option;
                  const st = stateOf(option);
                  const label = st.ended ? 'Sales ended' : st.soldOut ? 'Sold out' : st.left !== null && st.left <= 10 ? `Only ${st.left} left` : '';
                  const endsSoon = !st.ended && option.salesEnd ? salesEndLabel(option.salesEnd) : '';
                  return (
                  <button
                    key={tier}
                    onClick={() => {
                      if (!st.open || tier === selectedTier?.tier) return;
                      setTicketTier(tier);
                      setPicks({ [tier]: 1 });
                      setSeats([]);
                    }}
                    disabled={!st.open}
                    aria-disabled={!st.open}
                    className={`jz-pack ${selectedTier?.tier === tier ? 'jz-pack-on' : ''} w-full flex items-center justify-between px-4 py-3 text-left group ${
                      st.open ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'
                    }`}
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <span
                        className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                          selectedTier?.tier === tier ? 'border-black bg-black' : 'border-[#c4c4c4] group-hover:border-black'
                        }`}
                      >
                        {selectedTier?.tier === tier && <span className="w-2 h-2 rounded-full bg-[#ffed00]" />}
                      </span>
                      <div className="min-w-0">
                        <span className="font-bold text-sm block">{name}</span>
                        {note && <span className="text-xs text-[#666] block">{note}</span>}
                        {endsSoon && <span className="text-xs text-[#666] block">{endsSoon}</span>}
                      </div>
                    </div>
                    <div className="text-right shrink-0 pl-3">
                      {discount.sale && <span className="text-xs text-[#8a8a8a] line-through block">{formatPrecise(price)}</span>}
                      <span className="font-display font-bold text-base block">{formatPrecise(salePrice(event.id, option))}</span>
                      {label && (
                        <span className={`${overline} block mt-0.5 ${st.open ? 'text-[#b45309]' : 'text-[#8a8a8a]'}`}>{label}</span>
                      )}
                    </div>
                  </button>
                  );
                })}
              </div>}

              {/* Seats, or the number of tickets */}
              {needsSeats ? (
              <div className="px-6 py-3">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <span className="font-bold text-sm block">Seats</span>
                    <span className="text-sm text-[#666] block mt-0.5" id="chosen-seats">
                      {seats.length ? pickLabel(plan, seats) : plan.error && !plan.data ? plan.error : 'Choose your seats on the plan.'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPickingSeats(true)}
                    className="shrink-0 bg-[#f2f2f2] px-4 h-10 text-sm font-bold cursor-pointer hover:bg-[#e8e8e8] transition-colors"
                  >
                    {seats.length ? 'Change' : 'See the plan'}
                  </button>
                </div>
              </div>
              ) : event.seating && (
              <div className="px-6 py-3 flex items-center justify-between">
                <div>
                  <span className="font-bold text-sm block">Tickets</span>
                </div>
                <div className="flex items-center gap-4">
                  <button
                    aria-label="One ticket fewer"
                    disabled={quantity <= 1}
                    onClick={() => setPicks({ ...picks, [selectedTier!.tier]: quantity - 1 })}
                    className="w-10 h-10 bg-[#f2f2f2] flex items-center justify-center cursor-pointer hover:bg-[#e8e8e8] disabled:opacity-30 disabled:hover:bg-[#f2f2f2] transition-colors"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span className="font-display font-bold text-xl min-w-[24px] text-center">{quantity}</span>
                  <button
                    aria-label="One ticket more"
                    disabled={quantity >= Math.min(10, (selectedTier && stateOf(selectedTier).left) ?? 10)}
                    onClick={() => setPicks({ ...picks, [selectedTier!.tier]: quantity + 1 })}
                    className="w-10 h-10 bg-[#f2f2f2] flex items-center justify-center cursor-pointer hover:bg-[#e8e8e8] disabled:opacity-30 disabled:hover:bg-[#f2f2f2] transition-colors"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>
              )}

              {/* Promo */}
              <form onSubmit={handleApplyPromo} className="px-6 py-3">
                <label className={`${overline} text-[#666] block mb-2`}>Promo code</label>
                <div className="flex gap-3">
                  <input
                    type="text"
                    value={promoCode}
                    onChange={(e) => setPromoCode(e.target.value)}
                    disabled={codeAccepted}
                    placeholder="Enter code"
                    className="flex-1 bg-white px-0 py-2.5 text-sm text-black placeholder-[#8a8a8a] disabled:text-[#8a8a8a]"
                  />
                  <button
                    type="submit"
                    disabled={codeAccepted || !promoCode || promoChecking}
                    className="bg-black text-white text-sm font-bold px-5 cursor-pointer hover:bg-neutral-800 disabled:opacity-30 transition-colors"
                  >
                    {codeAccepted ? 'Applied' : promoChecking ? 'Checking…' : 'Apply'}
                  </button>
                </div>
                {promoApplied && (
                  <span className="flex items-center gap-1.5 text-sm font-bold mt-3">
                    <Check className="w-4 h-4" /> {priced.codeLine?.codeLabel} applied
                  </span>
                )}
                {priced.note && <span className="block text-sm text-[#666] mt-3">{priced.note}</span>}
                {promoError && <span className="block text-sm text-[#be6464] mt-3">{promoError}</span>}
              </form>

              {/* Totals + CTA */}
              <div className="px-6 py-6">
                <div className="space-y-2.5 text-sm">
                  {(priced.lines.length ? priced.lines : []).map((l) => (
                    <div key={l.option.tier} className="flex justify-between gap-4 text-[#666]">
                      <span>{l.quantity} × {l.option.name}</span>
                      <span className="shrink-0">{formatPrecise(l.subtotal)}</span>
                    </div>
                  ))}
                  {priced.discount > 0.001 && (
                    <div className="flex justify-between text-[#666]">
                      <span>{promoApplied ? `Discount${priced.lines.length === 1 ? ` (${priced.codeLine?.codeShort})` : ''}` : 'Sale discount'}</span>
                      <span>−{formatPrecise(priced.discount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between items-baseline mt-3 pt-1">
                    <span className="font-display font-bold text-lg">Total</span>
                    <span className="font-display font-bold text-2xl">{formatPrecise(priced.total)}</span>
                  </div>
                </div>

                {preview ? (
                  <button
                    type="button"
                    disabled
                    className="w-full bg-[#f2f2f2] text-[#666] py-4 mt-6 font-bold text-sm cursor-not-allowed flex items-center justify-center gap-2"
                    id="btn-confirm-reserve"
                  >
                    <Ticket className="w-4 h-4" /> Preview — not on sale yet
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      if (!selectedTier) return;
                      if (needsSeats && !quantity) return setPickingSeats(true);
                      const lines = toLines(availableTiers, chosenTickets);
                      if (!lines.length) return;
                      onBook(event, lines[0].quantity, lines[0].tier, appliedPromo, event.seating ? (needsSeats ? seats : []) : undefined, lines);
                    }}
                    disabled={!needsSeats && !quantity}
                    className="jz-cta jz-cta-pulse w-full bg-[#ffed00] text-black py-4 mt-6 font-bold text-sm cursor-pointer hover:bg-[#e6d200] transition-colors flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                    id="btn-confirm-reserve"
                  >
                    <Ticket className="w-4 h-4 jz-cta-icon" /> {quantity ? 'Get tickets' : needsSeats ? 'Choose seats' : 'Choose your tickets'} <ArrowRight className="w-4 h-4 jz-cta-arrow" />
                  </button>
                )}

                <p className="text-xs text-[#8a8a8a] text-center mt-4 flex items-center justify-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" /> Free cancellation within 24 hours of booking —{' '}
                  <a href="/refund-policies" className="underline hover:text-black">refund policy</a>
                </p>
              </div>
            </div>
            )}
          </div>
        </div>

        {/* ── RELATED EVENTS ─────────────────────────────────── */}
        {relatedEvents.length > 0 && (
        <div className="mt-12">
          <div className="flex items-end justify-between mb-5">
            <div>
              <h3 className="font-display font-bold text-3xl leading-[0.95]">You might also like</h3>
              <p className="text-sm text-[#666] mt-2">More live shows near {event.location.split(',').pop()?.trim() || 'you'}.</p>
            </div>
            <button
              onClick={onBack}
              className="text-sm font-bold underline cursor-pointer shrink-0"
            >
              Browse all events
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {relatedEvents.map((evt) => (
              <button
                key={evt.id}
                onClick={() => onSelectRelatedEvent(evt)}
                className="group text-left cursor-pointer"
              >
                <div className="aspect-video overflow-hidden bg-[#f7f7f7]">
                  <img
                    src={evt.image}
                    alt={evt.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                  />
                </div>
                <div className="pt-4">
                  <span className={`${overline} text-[#8a8a8a]`}>{categoryLabel(evt.category)} · {evt.date}</span>
                  <h4 className="font-display font-bold text-lg leading-tight mt-1.5 group-hover:underline">
                    {evt.title}
                  </h4>
                  <div className="flex items-center justify-between mt-2">
                    <span className="text-sm text-[#666] flex items-center gap-1.5 truncate">
                      <MapPin className="w-3.5 h-3.5 shrink-0" /> {evt.location}
                    </span>
                    <span className="font-bold text-sm flex items-center gap-1.5 shrink-0 pl-3">
                      {ticketsOnSale(evt) ? <>From {formatFrom(eventFromPrice(evt), evt)} <SaleTag eventId={evt.id} /></> : salesClosed(evt) ? "Sales closed" : "On sale soon"} <ArrowRight className="w-4 h-4" />
                    </span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
        )}
      </div>

      {/* ── PHONE TICKET BAR ──────────────────────────────────── */}
      {onSale && !ticketsInView && (
        <div
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white jz-bar-up px-4 pt-3 flex items-center justify-between gap-4"
          style={{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom))' }}
        >
          <div className="min-w-0">
            <span className={`${overline} text-[#666] flex items-center gap-1.5`}>
              {availableTiers.length > 0 ? 'Tickets from' : 'Partner tickets'} <SaleTag eventId={event.id} />
            </span>
            <span className="font-display font-bold text-lg leading-tight block truncate">
              {availableTiers.length > 0 ? formatFrom(eventFromPrice(event), event) : externalHost || 'Book online'}
            </span>
          </div>
          <button
            type="button"
            onClick={scrollToTickets}
            className="jz-cta shrink-0 bg-[#ffed00] text-black px-6 py-3.5 font-bold text-sm cursor-pointer hover:bg-[#e6d200] transition-colors flex items-center gap-2"
          >
            <Ticket className="w-4 h-4 jz-cta-icon" /> Get tickets
          </button>
        </div>
      )}

      {pickingSeats && (
        <SeatPicker
          plan={plan}
          tiers={availableTiers}
          tier={selectedTier?.tier ?? ''}
          isOpen={(t) => stateOf(t).open}
          picked={seats}
          priceOf={(t) => formatPrecise(salePrice(event.id, t))}
          onChange={(t, next) => {
            setTicketTier(t);
            setSeats(next);
          }}
          onClose={() => setPickingSeats(false)}
        />
      )}

      {/* ── GALLERY ZOOM MODAL ────────────────────────────────── */}
      <AnimatePresence>
        {zoomImage && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setZoomImage(null)}
            className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-6 cursor-zoom-out"
          >
            <button
              onClick={() => setZoomImage(null)}
              className="absolute top-6 right-6 w-11 h-11 border border-white/40 text-white flex items-center justify-center hover:border-white transition-colors cursor-pointer"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={zoomImage}
              alt="Gallery view"
              referrerPolicy="no-referrer"
              className="max-w-full max-h-[85vh] object-contain"
            />
          </motion.div>
        )}
      </AnimatePresence>

    </div>
  );
}
