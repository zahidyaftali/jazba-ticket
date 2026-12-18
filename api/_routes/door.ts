// POST /api/door  { idToken, action, ... }
// Jazba Scan's server actions — see api/_lib/doorTools.ts:
//   undo-checkin — { passId, reason? }  undo a pass's latest check-in
//   door-setup   — { eventId }          what can be sold at the door, if anything
//   door-sale    — { eventId, tier, quantity, method: 'cash'|'card', name?, email?, phone?, admitNow? }
import { HttpError, verifyAccount } from '../_lib/adminAuth.js';
import { serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';
import { doorSale, doorSetup, undoCheckIn } from '../_lib/doorTools.js';
import { mailConfigFromEnv } from '../_lib/sendEmail.js';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const account = await verifyAccount(typeof body.idToken === 'string' ? body.idToken : '', 'Please sign in to Jazba Scan again.');
    const sa = serviceAccountFromEnv(process.env);
    if (!sa) throw new HttpError('FIREBASE_SERVICE_ACCOUNT is not set on the server.', 500);
    let result: unknown;
    switch (body.action) {
      case 'undo-checkin':
        result = await undoCheckIn(sa, account, body);
        break;
      case 'door-setup':
        result = await doorSetup(sa, account, body);
        break;
      case 'door-sale':
        result = await doorSale(sa, mailConfigFromEnv(process.env), account, body);
        break;
      default:
        throw new HttpError('Unknown action.');
    }
    res.status(200).json(result);
  } catch (err: any) {
    const known = err instanceof HttpError;
    if (!known) console.error('door failed:', err?.message || err);
    res.status(known ? err.status : 502).json({ error: known ? err.message : 'That didn’t work. Please try again.' });
  }
}
