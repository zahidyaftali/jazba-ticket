// POST /api/my-settings { idToken, action: 'get' | 'save', prefs? } → { prefs }
// Which emails the signed-in person wants (api/_lib/userPrefs.ts).
import { HttpError, verifyAccount } from '../_lib/adminAuth.js';
import { serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';
import { readPrefs, savePrefs } from '../_lib/userPrefs.js';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const account = await verifyAccount(typeof body.idToken === 'string' ? body.idToken : '');
    const sa = serviceAccountFromEnv(process.env);
    if (!sa) throw new HttpError('Your settings can’t be saved right now.', 503);
    res.status(200).json({ prefs: body.action === 'save' ? await savePrefs(sa, account.uid, body.prefs) : await readPrefs(sa, account.uid) });
  } catch (err: any) {
    const known = err instanceof HttpError;
    if (!known) console.error('my-settings failed:', err?.message || err);
    res.status(known ? err.status : 502).json({ error: known ? err.message : 'That didn’t work. Please try again.' });
  }
}
