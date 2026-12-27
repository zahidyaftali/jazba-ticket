// Events written in code, shared by the site (src/seedLiveEvents.ts) and the
// server (checkout prices in stripePayment.ts, link previews in seedEvents.ts,
// and their database copies, see api/_routes/sync-code-events.ts). No runtime
// imports, so both sides can load it.
import type { EventItem, TicketOption } from '../../src/types';

/** Shaam-e-Jazba: Mehak Ali Live is three events, one per city, each with its
 *  own date and venue and the same banner, packages and offers. The student
 *  code JAZBA20, the early-bird code EARLYBIRD20 and the New Year code
 *  NEWYEAR27 (PROMO_CODES in src/types.ts and stripePayment.ts) work on all
 *  three. */
const MEHAK_ALI_DATES = [
  { city: 'Karachi', id: 'shaam-e-jazba-mehak-ali-karachi-2027', day: 16, venue: 'Club432, Commercial Lane, Zamzama', short: 'Club432, Zamzama' },
  { city: 'Islamabad', id: 'shaam-e-jazba-mehak-ali-islamabad-2027', day: 23, venue: 'PNCA, F-5/1', short: 'PNCA' },
  { city: 'Lahore', id: 'shaam-e-jazba-mehak-ali-lahore-2027', day: 30, venue: 'Alhamra Cultural Complex, Gaddafi Stadium', short: 'Alhamra Cultural Complex' },
];

// Not "vip" ids: a VIP id gets a random seat number printed on its ticket
// (isSeatedTier in src/types.ts).
const MEHAK_ALI_PACKAGES: TicketOption[] = [
  { id: 'silver', name: 'Silver (STD)', note: 'Standard', price: 2350 / 280 },
  { id: 'silver-group-of-4', name: 'Group of 4 (STD)', note: '4 people, Standard', price: 8200 / 280, groupSize: 4 },
  { id: 'gold', name: 'Gold (VIP)', note: 'VIP', price: 5050 / 280 },
  { id: 'gold-group-of-4', name: 'Group of 4 (VIP)', note: '4 people, VIP', price: 18010 / 280, groupSize: 4 },
];

const MEHAK_ALI_BANNER =
  'https://pmntmpxh58pvsuhh.public.blob.vercel-storage.com/media/events/shaam-e-jazba-mehak-ali-banner-jpg-LTDiL6CtE30LPcxRBWcikJJDOeppRk.webp';

const MULTI_DATE_OFFER = 'To attend 2 or all 3 venues, just pay 50% extra: book your first date here, then DM us to book another date at 50% off.';

function mehakAliEvent(show: (typeof MEHAK_ALI_DATES)[number]): EventItem {
  const others = MEHAK_ALI_DATES.filter((d) => d !== show).map((d) => `${d.city} on ${d.day} January`);
  const allDates = MEHAK_ALI_DATES.map((d) => `${d.city} (Sat ${d.day} Jan)`).join(', ');
  const location = `${show.venue}, ${show.city}`;
  return {
    id: show.id,
    slug: `shaam-e-jazba-mehak-ali-${show.city.toLowerCase()}`,
    // Titles must differ: the site keeps one event per title.
    title: `Shaam-e-Jazba: Mehak Ali Live – ${show.city}`,
    image: MEHAK_ALI_BANNER,
    category: 'music',
    date: `${show.day} Jan`,
    year: '2027',
    fullDate: `${show.day} January 2027`,
    location,
    time: 'Time to be announced',
    price: 2350 / 280,
    type: 'top',
    description:
      `Jazba Entertainment presents Shaam-e-Jazba, an evening of live music with Mehak Ali at ${location}, on Saturday ${show.day} January 2027. ` +
      `Shaam-e-Jazba also plays ${others.join(' and ')}. If you miss your date, you can attend another venue and date. ${MULTI_DATE_OFFER}`,
    highlights: [
      `Mehak Ali live at ${show.short}, ${show.city}`,
      'Silver PKR 2,350 · Gold (VIP) PKR 5,050 · Groups of 4 from PKR 8,200',
      'Miss your date? Attend another venue and date',
      'Attend 2 or all 3 venues for just 50% extra per date',
      'Tickets sold on Jazba Tickets',
    ],
    lineup: [{ name: 'Mehak Ali', role: 'Live', avatar: '', bio: 'Shaam-e-Jazba, live on tour.' }],
    venueInfo: { mapUrl: location, transport: [], parking: [] },
    gallery: ['/images/events/shaam-e-jazba-poster.jpg'],
    faqs: [
      { question: 'How much are tickets?', answer: 'Silver (STD) PKR 2,350, Group of 4 (STD) PKR 8,200, Gold (VIP) PKR 5,050 and Group of 4 (VIP) PKR 18,010. A Group of 4 ticket lets in 4 people.' },
      { question: 'What if I miss my date?', answer: `You can attend another Shaam-e-Jazba venue and date instead: ${allDates} 2027.` },
      { question: 'Can I attend more than one date?', answer: `Yes. ${MULTI_DATE_OFFER}` },
      { question: 'Who can I call about tickets?', answer: '+92 329 5777014 or +44 7779 007636. More at www.jazbaentertainment.com.' },
    ],
    organizerName: 'Jazba Entertainment',
    organizerBio: 'Presenting live music, memorable performances and exceptional event experiences.',
    organizerImage: '/images/jazba-entertainment-logo.png',
    ticketOptions: MEHAK_ALI_PACKAGES.map((o) => ({ ...o })),
    tierPrices: { general: 2350 / 280 },
  };
}

export const MEHAK_ALI_EVENTS: EventItem[] = MEHAK_ALI_DATES.map(mehakAliEvent);

/** Events whose database copy the server saves when it's missing (see
 *  api/_routes/sync-code-events.ts), so checkout, the door scanner and the
 *  admin all find them. */
export const CODE_EVENTS: EventItem[] = [...MEHAK_ALI_EVENTS];

/** Events replaced in code: their database copy is taken off sale (status
 *  draft) by the same sync. `heirs` are the code events that replace it: a
 *  new copy of one takes its organiser, so whoever ran it runs them. */
export const RETIRED_EVENTS: { id: string; heirs: string[] }[] = [
  // The single Shaam-e-Jazba event for all three cities.
  { id: 'shaam-e-jazba-mehak-ali-live-2027', heirs: MEHAK_ALI_EVENTS.map((e) => e.id) },
];

/** Events whose ticket sales are stopped here, and since when. Every package
 *  stops selling then, whatever its saved copy says: the site shows "Sales
 *  ended", checkout and Easypaisa refuse it, and availability (organiser
 *  portal) shows it closed. The event itself stays listed. Admins can still
 *  issue complimentary tickets. */
const SALES_CLOSED = new Map<string, string>([
  // TYOT – Ten Years of Toshi, Karachi: sales stopped on 16 Dec 2026.
  ['tyot-ten-years-of-toshi-karachi-2026', '2026-12-16T04:00:00.000Z'],
]);

/** When a package's sales end: its own time, or the event's in SALES_CLOSED
 *  when that comes first. '' = they don't. */
export function packageSalesEnd(eventId: string, own?: string): string {
  const closed = SALES_CLOSED.get(eventId);
  if (!closed) return own || '';
  const ownEnd = own ? Date.parse(own) : NaN;
  return Number.isFinite(ownEnd) && ownEnd < Date.parse(closed) ? own! : closed;
}

/** Events put back on the site (status published) by the same sync, once:
 *  the sync marks the copy with `key`, so an admin's later choice stands. */
export const RELISTED_EVENTS: { id: string; key: string }[] = [
  // TYOT stays listed, with its sales closed (SALES_CLOSED above).
  { id: 'tyot-ten-years-of-toshi-karachi-2026', key: 'tyot-sales-closed-2026-12-16' },
];

/** A Night of Barakah, Birmingham, 31 January 2027 (made in the portal). */
const NIGHT_OF_BARAKAH = 'wvaF8ukd7xssyPU5ZHCx';

/** Events made on the site whose URL isn't the one from their title. The sync
 *  saves `slug` on the database copy; links to the `was` ones still open the
 *  event (and move to the new URL). */
export const EVENT_SLUGS: { id: string; slug: string; was: string[] }[] = [
  { id: NIGHT_OF_BARAKAH, slug: 'barakha-birmingham', was: ['a-night-of-barakah'] },
];

/** The id of the event in EVENT_SLUGS with this URL, now or before; or ''. */
export function eventIdForSlug(slug: string): string {
  return EVENT_SLUGS.find((e) => e.slug === slug || e.was.includes(slug))?.id || '';
}

/** Events whose description is shown formatted: **bold** lines as headings,
 *  blank lines between paragraphs, line breaks kept. */
const FORMATTED_DESCRIPTIONS = new Set([NIGHT_OF_BARAKAH]);

export function hasFormattedDescription(eventId: string): boolean {
  return FORMATTED_DESCRIPTIONS.has(eventId);
}

/** A promo video on an event's page, as YouTube video ids: `landscape` plays
 *  on tablets and computers, `vertical` (a Short) on phones. */
export interface EventVideo {
  landscape: string;
  vertical?: string;
}

// Shaam-e-Jazba promo (youtu.be/bz9MvE9fsBw) and reel (shorts/tCd-YGZXYQU).
const MEHAK_ALI_VIDEO: EventVideo = { landscape: 'bz9MvE9fsBw', vertical: 'tCd-YGZXYQU' };

const EVENT_VIDEOS = new Map<string, EventVideo>(MEHAK_ALI_DATES.map((d) => [d.id, MEHAK_ALI_VIDEO]));

/** The event's promo video, or null. */
export function eventVideo(eventId: string): EventVideo | null {
  return EVENT_VIDEOS.get(eventId) || null;
}
