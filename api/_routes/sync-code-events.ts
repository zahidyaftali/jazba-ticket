// POST /api/sync-code-events
// Public and takes no input. Saves the database copy of every event written in
// code (CODE_EVENTS in api/_lib/codeEvents.ts) that has none yet, the copy an
// admin's first "Save changes" would make, then takes the events those replace
// (RETIRED_EVENTS) off sale, puts the events in RELISTED_EVENTS back on the
// site, once each, saves the URLs in EVENT_SLUGS, and replaces the texts of
// the events in REWRITTEN_EVENTS, once each. Checkout, the door
// scanner and the admin read that copy. A copy that exists is never changed
// otherwise, so admins' edits stay and calling this again does nothing.
// Artists in CODE_ARTISTS are added to the roster the same way, once each.
import { HttpError } from '../_lib/adminAuth.js';
import { serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';
import { createDocuments, getDocument, patchDocument } from '../_lib/firestoreAdmin.js';
import { CODE_EVENTS, EVENT_SLUGS, RELISTED_EVENTS, RETIRED_EVENTS, REWRITTEN_EVENTS } from '../_lib/codeEvents.js';
import { CODE_ARTISTS } from '../_lib/codeArtists.js';
import type { EventItem } from '../../src/types';

/** An event as the admin event editor saves it the first time: venue and
 *  city instead of one location line, published, with the packages in code. */
function savedCopy(e: EventItem, organizerId: string, now: string): Record<string, unknown> {
  const parts = e.location.split(',').map((p) => p.trim()).filter(Boolean);
  return {
    id: e.id,
    slug: e.slug || '',
    title: e.title,
    description: e.description || '',
    category: e.category,
    venue: parts.slice(0, -1).join(', '),
    city: parts[parts.length - 1] || '',
    country: '',
    date: e.date,
    year: e.year || '',
    fullDate: e.fullDate || '',
    bannerImage: e.image,
    image: e.image,
    layoutImage: e.layoutImage || '',
    capacity: 1000,
    type: e.type,
    status: 'published',
    everPublished: true,
    highlights: e.highlights || [],
    agenda: e.agenda || [],
    lineup: e.lineup || [],
    organizerName: e.organizerName || '',
    organizerBio: e.organizerBio || '',
    organizerImage: e.organizerImage || '',
    coPresenters: e.coPresenters || [],
    organizerId,
    venueInfo: e.venueInfo || { mapUrl: '', transport: [], parking: [] },
    gallery: e.gallery || [],
    faqs: e.faqs || [],
    ticketOptions: e.ticketOptions || [],
    price: e.price,
    tierPrices: e.tierPrices || { general: e.price },
    // Every event in CODE_EVENTS is priced in rupees.
    priceCurrency: 'PKR',
    createdAt: now,
    updatedAt: now,
  };
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const sa = serviceAccountFromEnv(process.env);
    if (!sa && !process.env.FIRESTORE_EMULATOR_HOST) throw new HttpError('Not available.', 503);
    const now = new Date().toISOString();

    // Whoever ran a replaced event runs the events that replace it.
    const retiredDocs = await Promise.all(RETIRED_EVENTS.map((r) => getDocument(sa, `events/${r.id}`)));
    const owners = new Map<string, string>();
    RETIRED_EVENTS.forEach((r, i) => {
      const owner = String(retiredDocs[i]?.organizerId || '');
      if (owner) for (const id of r.heirs) owners.set(id, owner);
    });

    const created: string[] = [];
    const existing: string[] = [];
    for (const e of CODE_EVENTS) {
      const result = await createDocuments(sa, [{ path: `events/${e.id}`, data: savedCopy(e, owners.get(e.id) || '', now) }]);
      (result === 'created' ? created : existing).push(e.id);
    }

    // Only now that the new events are saved, so there's never a moment with
    // neither on sale.
    const retired: string[] = [];
    for (const [i, r] of RETIRED_EVENTS.entries()) {
      if (retiredDocs[i]?.status !== 'published') continue;
      await patchDocument(sa, `events/${r.id}`, { status: 'draft', updatedAt: now }, { mustExist: true });
      retired.push(r.id);
    }

    // Back on the site, once: the copy is marked with the entry's key, so an
    // admin who takes the event off again later isn't overruled.
    const relisted: { id: string; was: string }[] = [];
    for (const r of RELISTED_EVENTS) {
      const doc = await getDocument(sa, `events/${r.id}`);
      if (!doc || doc.relistedBy === r.key) continue;
      const was = String(doc.status || '');
      const fields: Record<string, unknown> = { relistedBy: r.key, updatedAt: now };
      if (was !== 'published') Object.assign(fields, { status: 'published', everPublished: true });
      await patchDocument(sa, `events/${r.id}`, fields, { mustExist: true });
      if (was !== 'published') relisted.push({ id: r.id, was });
    }

    const renamed: string[] = [];
    for (const e of EVENT_SLUGS) {
      const doc = await getDocument(sa, `events/${e.id}`);
      if (!doc || doc.slug === e.slug) continue;
      await patchDocument(sa, `events/${e.id}`, { slug: e.slug, updatedAt: now }, { mustExist: true });
      renamed.push(e.slug);
    }

    // New texts, once: the copy is marked with the entry's key.
    const rewritten: string[] = [];
    for (const { event, key } of REWRITTEN_EVENTS) {
      const doc = await getDocument(sa, `events/${event.id}`);
      if (!doc || doc.rewrittenBy === key) continue;
      const codeFaqs = event.faqs || [];
      const ownFaqs = (Array.isArray(doc.faqs) ? doc.faqs : []).filter((f: any) => !codeFaqs.some((c) => c.question === f?.question));
      await patchDocument(sa, `events/${event.id}`, {
        description: event.description || '',
        lineup: event.lineup || [],
        faqs: [...codeFaqs, ...ownFaqs],
        rewrittenBy: key,
        updatedAt: now,
      }, { mustExist: true });
      rewritten.push(event.id);
    }
    if (rewritten.length) console.log(`Event texts replaced: ${rewritten.join(', ')}.`);

    // The marker is saved with the artist, all or nothing: an artist an admin
    // deletes later isn't added again.
    const artists: string[] = [];
    for (const a of CODE_ARTISTS) {
      const result = await createDocuments(sa, [
        { path: `codeArtists/${a.id}`, data: { addedAt: now } },
        { path: `artists/${a.id}`, data: { ...a } },
      ]);
      if (result === 'created') artists.push(a.id);
    }
    if (artists.length) console.log(`Artists added: ${artists.join(', ')}.`);

    if (created.length || retired.length || relisted.length || renamed.length) {
      console.log(`Code events saved: ${created.join(', ') || 'none'}; taken off sale: ${retired.join(', ') || 'none'}; back on the site: ${relisted.map((r) => `${r.id} (was ${r.was || 'no status'})`).join(', ') || 'none'}; new URLs: ${renamed.join(', ') || 'none'}.`);
    }
    res.status(200).json({ ok: true, created, existing, retired, relisted, renamed, rewritten, artists });
  } catch (err: any) {
    if (!(err instanceof HttpError)) console.error('sync-code-events failed:', err?.message || err);
    res.status(err instanceof HttpError ? err.status : 502).json({ error: err instanceof HttpError ? err.message : 'Could not save the events.' });
  }
}
