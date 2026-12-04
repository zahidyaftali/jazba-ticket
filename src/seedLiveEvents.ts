import { EventItem } from './types';

/**
 * Published code-backed event. Keeping this in the public event merge preserves
 * it even if Firestore or the WordPress feed is temporarily unavailable.
 */
export const SEED_LIVE_EVENTS: EventItem[] = [
  {
    id: 'tyot-ten-years-of-toshi-karachi-2026',
    title: 'Jazba Entertainment presents TYOT – Ten Years of Toshi: Chapter Karachi',
    image: 'https://pmntmpxh58pvsuhh.public.blob.vercel-storage.com/media/events/event-banner-TyGnn6yZdm8hmlq6PEJY8LAgFrUxHt.webp',
    category: 'music',
    date: '18 Dec',
    year: '2026',
    fullDate: '18 December 2026',
    location: 'Padel X, Block 2, Clifton, Karachi',
    time: '6:30 PM to 11:00 PM',
    price: 2999 / 280,
    description: 'Ten years of Toshi, live in Karachi. Join Toshi for a special night celebrating a decade of music, with opening acts to set the stage. This is the Karachi chapter of the TYOT concert series, presented by Jazba Entertainment.',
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
    gallery: [
      'https://pmntmpxh58pvsuhh.public.blob.vercel-storage.com/media/events/whatsapp-image-2026-12-04-at-2-37-26-am-1-CwuCJ63wP74GJrTQmWvYfezwqiaibT.webp',
    ],
    faqs: [
      { question: 'What is the event policy?', answer: 'No stags and no drugs allowed.' },
      { question: 'Where can I buy tickets?', answer: 'Tickets are sold exclusively on Jazba Tickets.' },
      { question: 'What time do doors open?', answer: 'Doors open at 6:30 PM. The show starts at 7:30 PM.' },
    ],
    organizerName: 'Jazba Entertainment',
    organizerBio: 'Presenting live music, memorable performances and exceptional event experiences.',
    ticketOptions: [
      { id: 'standard-girls', name: 'Standard (Girls)', note: 'Standard girls pass', price: 2999 / 280 },
      { id: 'duo-couple', name: 'Duo / Couple Pass', note: '2 girls, or 1 male + 1 female', price: 4999 / 280, groupSize: 2 },
      { id: 'group-of-3', name: 'Group of 3', note: 'Minimum 1 female', price: 9999 / 280, groupSize: 3 },
      { id: 'vip-girl-balcony', name: 'VIP Girl Pass (Balcony)', note: 'Single VIP girl pass', price: 6999 / 280 },
      { id: 'vip-duo-balcony', name: 'VIP Duo Balcony Pass', note: '2 girls, or a couple', price: 14999 / 280, groupSize: 2 },
    ],
    tierPrices: {
      general: 2999 / 280,
    },
  },
];
