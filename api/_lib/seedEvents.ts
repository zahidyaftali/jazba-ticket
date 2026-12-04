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
];
