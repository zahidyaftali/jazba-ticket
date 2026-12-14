import { EventItem } from './types';
// Shaam-e-Jazba: Mehak Ali Live (Karachi, Islamabad, Lahore) is written
// there, where the server reads it too.
import { MEHAK_ALI_EVENTS } from '../api/_lib/codeEvents';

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
  ...MEHAK_ALI_EVENTS,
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
