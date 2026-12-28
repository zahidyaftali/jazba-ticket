// POST /api/admin-artist-drafts  { idToken, action, ... }
// Artists the team is still talking to. Drafts live in `artistDrafts`, which
// firestore.rules gives no browser access to (artists/* is public), so they
// can hold contact details. Full admins, and managers with "artists".
//   list
//   save     { id?, profile, contact }
//   publish  { id }  copies the profile, never the contact, to artists/<id>
//   delete   { id }  the draft only; a published artist stays
// Every action answers with the drafts as they are afterwards.
import { randomUUID } from 'node:crypto';
import { HttpError, verifyPermission } from '../_lib/adminAuth.js';
import { serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';
import { commitWrites, createDocuments, deleteDocument, getDocumentVersion, latestDocuments } from '../_lib/firestoreAdmin.js';

const CATEGORIES = ['music', 'theater', 'sports', 'conference', 'exhibition'];
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown) => Math.max(0, Number(v) || 0);
const list = (v: unknown): any[] => (Array.isArray(v) ? v.slice(0, 100) : []);

/** Only the fields a public artist page has: anything else is dropped. */
function cleanProfile(p: any) {
  const stageName = text(p?.stageName, 200);
  if (!stageName) throw new HttpError('Stage name is required.');
  return {
    stageName,
    bio: text(p.bio, 10000),
    category: CATEGORIES.includes(p.category) ? p.category : 'music',
    subCategory: text(p.subCategory, 200),
    profileImage: text(p.profileImage, 2000),
    coverImage: text(p.coverImage, 2000),
    genres: list(p.genres).map((g) => text(g, 60)).filter(Boolean),
    hourlyRate: num(p.hourlyRate),
    location: text(p.location, 200),
    experienceYears: num(p.experienceYears),
    availableNow: p.availableNow !== false,
    featured: p.featured === true,
    socialLinks: {
      website: text(p.socialLinks?.website, 500),
      instagram: text(p.socialLinks?.instagram, 500),
      spotify: text(p.socialLinks?.spotify, 500),
      youtube: text(p.socialLinks?.youtube, 500),
    },
    rating: Math.min(5, num(p.rating)),
    totalReviews: num(p.totalReviews),
    eventsHosted: num(p.eventsHosted),
    totalAudience: text(p.totalAudience, 60),
    pastShows: list(p.pastShows)
      .map((s) => ({ title: text(s?.title, 200), date: text(s?.date, 60), venue: text(s?.venue, 200) }))
      .filter((s) => s.title),
  };
}

const cleanContact = (c: any) => ({ email: text(c?.email, 200), phone: text(c?.phone, 60), notes: text(c?.notes, 5000) });

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const account = await verifyPermission(typeof body.idToken === 'string' ? body.idToken : '', 'artists');
    const sa = serviceAccountFromEnv(process.env);
    if (!sa && !process.env.FIRESTORE_EMULATOR_HOST) throw new HttpError('FIREBASE_SERVICE_ACCOUNT is not set on the server.', 500);

    const now = new Date().toISOString();
    const id = typeof body.id === 'string' ? body.id : '';
    if (id && !/^[A-Za-z0-9-]{1,64}$/.test(id)) throw new HttpError('Unknown draft.');
    const existing = async () => {
      const found = id ? await getDocumentVersion(sa, `artistDrafts/${id}`) : null;
      if (!found) throw new HttpError('This draft no longer exists.', 404);
      if (found.doc.publishedAt) throw new HttpError('This artist is already published.', 409);
      return found;
    };

    if (body.action === 'save') {
      const data = { profile: cleanProfile(body.profile), contact: cleanContact(body.contact), updatedAt: now, updatedBy: account.email };
      if (id) {
        const { updateTime } = await existing();
        await commitWrites(sa, [{ patch: { path: `artistDrafts/${id}`, data, ifUpdateTime: updateTime } }]);
      } else {
        await createDocuments(sa, [{ path: `artistDrafts/${randomUUID()}`, data: { ...data, createdAt: now, publishedAt: '' } }]);
      }
    } else if (body.action === 'publish') {
      const { doc, updateTime } = await existing();
      await commitWrites(sa, [
        { create: { path: `artists/${id}`, data: { ...cleanProfile(doc.profile), id, userId: account.uid } } },
        { patch: { path: `artistDrafts/${id}`, data: { publishedAt: now, updatedAt: now, updatedBy: account.email }, ifUpdateTime: updateTime } },
      ]);
    } else if (body.action === 'delete') {
      if (!id) throw new HttpError('Unknown draft.');
      await deleteDocument(sa, `artistDrafts/${id}`);
    } else if (body.action !== 'list') {
      throw new HttpError('Unknown action.');
    }
    res.status(200).json({ drafts: await latestDocuments(sa, 'artistDrafts', 'updatedAt', 500) });
  } catch (err: any) {
    if (!(err instanceof HttpError)) console.error('admin-artist-drafts failed:', err?.message || err);
    const changed = err instanceof HttpError && (err.message === 'changed' || err.message === 'exists');
    res.status(err instanceof HttpError ? err.status : 502).json({
      error: changed
        ? 'Someone else changed this draft. Reload and try again.'
        : err instanceof HttpError ? err.message : 'Something went wrong. Please try again.',
    });
  }
}
