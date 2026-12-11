import { EventItem } from './types';

/**
 * Published code-backed event. Keeping this in the public event merge preserves
 * it even if Firestore or the WordPress feed is temporarily unavailable.
 */
export const SEED_LIVE_EVENTS: EventItem[] = [
  {
    id: 'tyot-ten-years-of-toshi-karachi-2026',
    slug: 'tyotkarachi',
    title: 'TYOT – Ten Years of Toshi.',
    subtitle: 'Chapter Karachi',
    image:
      'https://pmntmpxh58pvsuhh.public.blob.vercel-storage.com/media/events/event-banner-TyGnn6yZdm8hmlq6PEJY8LAgFrUxHt.webp',
    category: 'music',
    date: '18 Dec',
    year: '2026',
    fullDate: '18 December 2026',
    location: 'Padel X, Block 2, Clifton, Karachi',
    time: '6:30 PM to 11:00 PM',
    price: 2999 / 280,
    description:
      'Ten years of Toshi, live in Karachi. Join Toshi for a special night celebrating a decade of music, with opening acts to set the stage. This is the Karachi chapter of the TYOT concert series, presented by Jazba Entertainment.',
    highlights: [
      'Doors open at 6:30 PM',
      'Show starts at 7:30 PM',
      'No stags allowed',
      'No drugs allowed',
      'Tickets sold exclusively on Jazba Tickets',
    ],
    agenda: [
      { time: '6:30 PM', title: 'Doors open', desc: 'Guest entry begins' },
      { time: '7:30 PM', title: 'Opening acts', desc: 'Opening performances set the stage' },
      { time: '8:00 PM', title: 'Toshi', desc: 'Ten Years of Toshi — Chapter Karachi' },
    ],
    lineup: [
      { name: 'Toshi', role: 'Headliner', avatar: '', bio: 'A decade of music, live in Karachi.' },
    ],
    venueInfo: {
      mapUrl: 'Padel X, Block 2, Clifton, Karachi',
      transport: [],
      parking: [],
    },
    layoutImage: '/images/events/tyot-karachi-venue-layout.jpg',
    gallery: [
      'https://pmntmpxh58pvsuhh.public.blob.vercel-storage.com/media/events/whatsapp-image-2026-12-04-at-2-37-26-am-1-CwuCJ63wP74GJrTQmWvYfezwqiaibT.webp',
    ],
    faqs: [
      { question: 'What is the event policy?', answer: 'No stags and no drugs allowed.' },
      { question: 'Where can I buy tickets?', answer: 'Tickets are sold exclusively on Jazba Tickets.' },
      { question: 'What time do doors open?', answer: 'Doors open at 6:30 PM. The show starts at 7:30 PM.' },
    ],
    type: 'top',
    organizerName: 'Jazba Entertainment',
    organizerBio: 'Presenting live music, memorable performances and exceptional event experiences.',
    organizerImage: '/images/jazba-entertainment-logo.png',
    // Co-presented. Once Toshi Music's organiser login runs this event
    // (Admin → Events → TYOT → Managed by), their profile becomes the main
    // card and Jazba Entertainment shows here; whichever is the main card is
    // not repeated.
    coPresenters: [
      { name: 'Jazba Entertainment', bio: 'Presenting live music, memorable performances and exceptional event experiences.', imageUrl: '/images/jazba-entertainment-logo.png' },
      { name: 'Toshi Music' },
    ],
    ticketOptions: [
      { id: 'standard-girls', name: 'STANDARD (GIRLS)', note: '', price: 2999 / 280 },
      { id: 'duo-couple', name: 'DUO / COUPLE PASS', note: '2 girls, or 1 male + 1 female', price: 4999 / 280, groupSize: 2 },
      { id: 'group-of-3', name: 'GROUP OF 3', note: 'Minimum 1 female', price: 9999 / 280, groupSize: 3 },
      { id: 'vip-girl-balcony', name: 'VIP GIRL PASS (BALCONY)', note: 'Single VIP girl pass', price: 7999 / 280 },
      { id: 'vip-duo-balcony', name: 'VIP DUO BALCONY PASS', note: '2 girls, or a couple', price: 14999 / 280, groupSize: 2 },
    ],
    tierPrices: {
      general: 2999 / 280,
    },
  },
  {
    // Announced, not on sale yet: no ticketOptions and price 0, so
    // getAvailableTiers() is empty and every "Get tickets" turns into
    // "On sale soon". To open sales, add ticketOptions and a price.
    id: 'shaam-e-jazba-mehak-ali-live-2027',
    slug: 'shaam-e-jazba-mehak-ali',
    title: 'Shaam-e-Jazba: Mehak Ali Live',
    subtitle: 'Karachi · Islamabad · Lahore',
    image: '/images/events/shaam-e-jazba-banner.jpg',
    category: 'music',
    date: '16 Jan',
    year: '2027',
    fullDate: '16 January 2027',
    endsOn: '2027-01-30',
    location: 'Karachi, Islamabad & Lahore',
    time: 'Time to be announced',
    price: 0,
    type: 'top',
    description:
      'Jazba Entertainment presents Shaam-e-Jazba, an evening of live music with Mehak Ali, touring Karachi, Islamabad and Lahore in January 2027. Tickets go on sale soon on Jazba Tickets, from PKR 2,500, with group discounts available.',
    highlights: [
      'Mehak Ali live in three cities',
      'Tickets from PKR 2,500',
      'Group discounts available',
      'Tickets sold on Jazba Tickets',
    ],
    shows: [
      { name: 'Karachi', when: 'Sat 16 Jan 2027', details: ['Club432, Commercial Lane, Zamzama'], prices: [] },
      { name: 'Islamabad', when: 'Sat 23 Jan 2027', details: ['PNCA, F-5/1, Islamabad'], prices: [] },
      { name: 'Lahore', when: 'Sat 30 Jan 2027', details: ['Alhamra Cultural Complex, Gaddafi Stadium'], prices: [] },
    ],
    lineup: [{ name: 'Mehak Ali', role: 'Live', avatar: '', bio: 'Shaam-e-Jazba, live on tour.' }],
    gallery: ['/images/events/shaam-e-jazba-poster.jpg'],
    faqs: [
      { question: 'When do tickets go on sale?', answer: 'Soon. Tickets will be sold on Jazba Tickets. Check back here for the release.' },
      { question: 'How much are tickets?', answer: 'Tickets start from PKR 2,500. Group discounts are available.' },
      { question: 'Who can I call about tickets?', answer: '+92 329 5777014 or +44 7779 007636. More at www.jazbaentertainment.com.' },
    ],
    organizerName: 'Jazba Entertainment',
    organizerBio: 'Presenting live music, memorable performances and exceptional event experiences.',
  },
];

/** Under this a saved ticket price (USD) is a mistake, not a price: e.g. a
 *  USD price saved as rupees, Rs 11 for a PKR 2,999 ticket. */
export const MIN_TICKET_USD = 0.5;

/** A saved price, or, when it is impossibly low and the event is defined
 *  above, the price written here: that ticket type's (tierId), else the
 *  event's "from" price. Checkout does the same (CODE_TICKET_PRICES in
 *  api/_lib/stripePayment.ts). */
export function fixedPrice(eventId: string, saved: number, tierId?: string): number {
  if (!(saved > 0) || saved >= MIN_TICKET_USD) return saved;
  const seed = SEED_LIVE_EVENTS.find((s) => s.id === eventId);
  const code = tierId ? seed?.ticketOptions?.find((o) => o.id === tierId)?.price : seed?.price;
  return code || saved;
}
