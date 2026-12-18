// POST /api/track  { action, ... }
// Event insights — see api/_lib/insights.ts:
//   view        — { eventId, ref? }            count a visit to an event page (no sign-in)
//   insights    — { idToken, eventId }         visits, sources and tracking links
//   links-save  — { idToken, eventId, links }  the event's tracking links
//   two-step    — {}                           is two-step sign-in on for the site? (no sign-in)
import { HttpError, verifyAccount } from '../_lib/adminAuth.js';
import { serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';
import { eventInsights, recordView, saveLinks } from '../_lib/insights.js';
import { twoStepOnForSite } from '../_lib/twoStepConfig.js';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const sa = serviceAccountFromEnv(process.env);
    if (!sa) throw new HttpError('FIREBASE_SERVICE_ACCOUNT is not set on the server.', 500);
    if (body.action === 'view') {
      const ua = String(req.headers?.['user-agent'] || '');
      res.status(200).json(await recordView(sa, body, ua).catch((err) => {
        console.error('track view failed:', err?.message || err);
        return { counted: false };
      }));
      return;
    }
    if (body.action === 'two-step') {
      res.status(200).json(await twoStepOnForSite(sa));
      return;
    }
    const account = await verifyAccount(typeof body.idToken === 'string' ? body.idToken : '', 'Please sign in again.');
    let result: unknown;
    switch (body.action) {
      case 'insights':
        result = await eventInsights(sa, account, body);
        break;
      case 'links-save':
        result = await saveLinks(sa, account, body);
        break;
      default:
        throw new HttpError('Unknown action.');
    }
    res.status(200).json(result);
  } catch (err: any) {
    const known = err instanceof HttpError;
    if (!known) console.error('track failed:', err?.message || err);
    res.status(known ? err.status : 502).json({ error: known ? err.message : 'That didn’t work. Please try again.' });
  }
}
