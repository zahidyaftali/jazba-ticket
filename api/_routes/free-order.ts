// POST /api/free-order  { idToken, eventId, tier, quantity, promoCode, fullName, email, acceptedTerms, marketing? }
// An order a discount code makes free (e.g. 100% off): checked and priced
// exactly like a paid order, then saved and emailed without Stripe — see
// api/_lib/freeOrder.ts. Returns { orderId, emailedTo }.
import { serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';
import { createFreeOrder } from '../_lib/freeOrder.js';
import { mailConfigFromEnv } from '../_lib/sendEmail.js';
import { getOrigin } from '../_lib/stripePayment.js';
import { limitRequests } from '../_lib/guard.js';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    limitRequests(req, 'free', 15);
    const result = await createFreeOrder(serviceAccountFromEnv(process.env), mailConfigFromEnv(process.env), body, getOrigin(req));
    res.status(200).json(result);
  } catch (err: any) {
    const status = Number(err?.status) || 0;
    if (!status) console.error('free-order failed:', err?.message || err);
    res.status(status || 502).json({ error: status ? err.message : 'Your free tickets couldn’t be issued. Please try again.' });
  }
}
