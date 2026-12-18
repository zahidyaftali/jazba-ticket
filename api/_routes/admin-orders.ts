// POST /api/admin-orders  { idToken, action, ... }
// Admin-only order actions that touch money, so they run on the server:
//   refund — { orderId, mode: 'full'|'less-fee'|'custom'|'none', amount?, cancel?, notify?, reason? }
//            refund a card order through Stripe and cancel its tickets
//            (api/_lib/refunds.ts).
import { HttpError, verifyAdmin } from '../_lib/adminAuth.js';
import { serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';
import { refundOrder } from '../_lib/refunds.js';
import { mailConfigFromEnv } from '../_lib/sendEmail.js';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const admin = await verifyAdmin(typeof body.idToken === 'string' ? body.idToken : '', 'Only admins can refund orders.');
    const sa = serviceAccountFromEnv(process.env);
    if (!sa) throw new HttpError('The database isn’t set up on the server.', 500);
    switch (body.action) {
      case 'refund': {
        const secretKey = process.env.STRIPE_SECRET_KEY;
        if (!secretKey) throw new HttpError('Stripe is not configured on the server.', 500);
        const result = await refundOrder(sa, mailConfigFromEnv(process.env), secretKey, admin, {
          orderId: String(body.orderId || ''),
          mode: body.mode,
          amount: typeof body.amount === 'number' ? body.amount : Number(body.amount),
          cancel: body.cancel !== false,
          notify: body.notify !== false,
          reason: typeof body.reason === 'string' ? body.reason : '',
        });
        res.status(200).json(result);
        return;
      }
      default:
        throw new HttpError('Unknown action.');
    }
  } catch (err: any) {
    const known = err instanceof HttpError;
    if (!known) console.error('admin-orders failed:', err?.message || err);
    res.status(known ? err.status : 502).json({ error: known ? err.message : 'That didn’t work. Please try again.' });
  }
}
