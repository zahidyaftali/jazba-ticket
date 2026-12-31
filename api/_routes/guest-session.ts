// POST /api/guest-session → { idToken, uid, expiresIn }
// Lets someone buy without an account (api/_lib/guest.ts).
import { HttpError } from '../_lib/adminAuth.js';
import { serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';
import { startGuest } from '../_lib/guest.js';
import { limitShared } from '../_lib/guard.js';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const sa = serviceAccountFromEnv(process.env);
    if (!sa) throw new HttpError('Guest checkout isn’t available right now. Please sign in to continue.', 503);
    // Phones on one mobile network can share an address, so this is generous.
    await limitShared(sa, req, 'guest', 40);
    res.status(200).json(await startGuest(sa));
  } catch (err: any) {
    const known = err instanceof HttpError;
    if (!known) console.error('guest-session failed:', err?.message || err);
    res.status(known ? err.status : 502).json({ error: known ? err.message : 'Guest checkout isn’t available right now. Please sign in to continue.' });
  }
}
