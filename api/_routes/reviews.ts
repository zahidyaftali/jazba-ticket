// GET  /api/reviews?eventId=… | ?organizerId=…  → { reviews, average, count }
//   Approved reviews only, by people who bought a ticket.
// POST /api/reviews { idToken, action: 'list' | 'decide', id?, status? }
//   The team (events permission): approve or hide them.
import { HttpError, verifyPermission } from '../_lib/adminAuth.js';
import { logActivity } from '../_lib/activityLog.js';
import { serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';
import { getDocument, latestDocuments, patchDocument, queryDocuments } from '../_lib/firestoreAdmin.js';

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export default async function handler(req: any, res: any) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  try {
    const sa = serviceAccountFromEnv(process.env);
    if (!sa && !process.env.FIRESTORE_EMULATOR_HOST) throw new HttpError('Reviews can’t be shown right now.', 503);
    if (req.method === 'GET') {
      const field = req.query?.eventId ? 'eventId' : 'organizerId';
      const value = String(req.query?.[field] || '');
      if (!ID_RE.test(value)) throw new HttpError('Unknown event.', 404);
      const all = (await queryDocuments(sa, 'reviews', [{ field, op: 'EQUAL', value }])).filter((r) => r.status === 'approved');
      all.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      const count = all.length;
      res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
      res.status(200).json({
        count,
        average: count ? Math.round((all.reduce((n, r) => n + Number(r.rating), 0) / count) * 10) / 10 : 0,
        // Never the order number.
        reviews: all.slice(0, 30).map((r) => ({ rating: Number(r.rating), text: String(r.text || ''), name: String(r.name || 'Guest'), eventTitle: String(r.eventTitle || ''), at: String(r.createdAt || '').slice(0, 10) })),
      });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const admin = await verifyPermission(typeof body.idToken === 'string' ? body.idToken : '', 'events');
    if (body.action === 'list') {
      res.status(200).json({ reviews: await latestDocuments(sa, 'reviews', 'createdAt', 500) });
      return;
    }
    if (body.action !== 'decide') throw new HttpError('Unknown action.');
    const id = String(body.id || '');
    const status = body.status === 'approved' ? 'approved' : 'hidden';
    const review = ID_RE.test(id) ? await getDocument(sa, `reviews/${id}`) : null;
    if (!review) throw new HttpError('That review no longer exists.', 404);
    await patchDocument(sa, `reviews/${id}`, { status, decidedAt: new Date().toISOString(), decidedBy: admin.email }, { mustExist: true });
    await logActivity(sa, {
      by: admin.email, byUid: admin.uid, actor: admin.isAdmin ? 'admin' : 'manager', action: `review.${status}`,
      summary: `${status === 'approved' ? 'Published' : 'Hid'} a review of “${review.eventTitle}”`, orderId: id, eventId: String(review.eventId || ''), organizerId: String(review.organizerId || ''),
    });
    res.status(200).json({ status });
  } catch (err: any) {
    const known = err instanceof HttpError;
    if (!known) console.error('reviews failed:', err?.message || err);
    res.status(known ? err.status : 502).json({ error: known ? err.message : 'Reviews can’t be shown right now.' });
  }
}
