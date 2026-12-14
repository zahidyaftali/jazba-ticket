// The .js extension is required: Vercel runs these as native ESM.
import { MEHAK_ALI_EVENTS } from './codeEvents.js';

/** Preview data for code-backed seed events (not in Firestore or WordPress). */
export interface SeedEventPreview {
  slug: string;
  title: string;
  description: string;
  image: string;
}

export const SEED_EVENT_PREVIEWS: SeedEventPreview[] = [
  {
    slug: 'tyotkarachi',
    title: 'TYOT – Ten Years of Toshi.',
    description:
      '18 December 2026 · Padel X, Block 2, Clifton, Karachi — Ten years of Toshi, live in Karachi. A special night celebrating a decade of music. No stags allowed. Chapter Karachi.',
    image:
      'https://pmntmpxh58pvsuhh.public.blob.vercel-storage.com/media/events/event-banner-TyGnn6yZdm8hmlq6PEJY8LAgFrUxHt.webp',
  },
  // Shaam-e-Jazba: Mehak Ali Live, one event per city.
  ...MEHAK_ALI_EVENTS.map((e) => ({
    slug: e.slug || e.id,
    title: e.title,
    description: `Sat ${e.fullDate} · ${e.location} — Mehak Ali live, presented by Jazba Entertainment. Tickets from PKR 2,350, groups of 4 from PKR 8,200.`,
    image: e.image,
  })),
];
