// POST /api/admin-promos  { idToken, action, eventId, ... }
// An event's own promo codes, added on its edit page in the admin portal (see
// api/_lib/eventPromos.ts). Full admins only. Every action answers with the
// event's codes as they are afterwards.
//   list    { eventId }
//   create  { eventId, promo }
//   update  { eventId, promo }
//   active  { eventId, code, active }
//   delete  { eventId, code }
import { HttpError, verifyAdmin } from '../_lib/adminAuth.js';
import { deleteEventPromo, listEventPromos, saveEventPromo, setEventPromoActive } from '../_lib/eventPromos.js';
import { serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const admin = await verifyAdmin(typeof body.idToken === 'string' ? body.idToken : '', 'Only full admins can manage promo codes.');
    const sa = serviceAccountFromEnv(process.env);
    if (!sa) throw new HttpError('FIREBASE_SERVICE_ACCOUNT is not set on the server.', 500);
    if (body.action === 'create' || body.action === 'update') {
      await saveEventPromo(sa, body.eventId, body.promo, body.action === 'create', admin.email);
    } else if (body.action === 'active') {
      await setEventPromoActive(sa, body.eventId, body.code, body.active === true, admin.email);
    } else if (body.action === 'delete') {
      await deleteEventPromo(sa, body.eventId, body.code);
    } else if (body.action !== 'list') {
      throw new HttpError('Unknown action.');
    }
    res.status(200).json(await listEventPromos(sa, body.eventId));
  } catch (err: any) {
    if (!(err instanceof HttpError)) console.error('admin-promos failed:', err?.message || err);
    res.status(err instanceof HttpError ? err.status : 502).json({
      error: err instanceof HttpError ? err.message : 'Something went wrong. Please try again.',
    });
  }
}
