// GET  /api/site-config → the public site settings (api/_lib/siteConfig.ts)
//                         and the advertised offer (api/_lib/siteOffer.ts)
// POST /api/site-config { idToken, config }  full admins only
import { HttpError, verifyAdmin } from '../_lib/adminAuth.js';
import { serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';
import { cleanConfig, readSiteConfig, saveSiteConfig } from '../_lib/siteConfig.js';
import { readSiteOffer } from '../_lib/siteOffer.js';

export default async function handler(req: any, res: any) {
  try {
    const sa = serviceAccountFromEnv(process.env);
    if (req.method === 'GET') {
      // A hiccup just means no statistics for this visit.
      const [config, offer] = await Promise.all([readSiteConfig(sa).catch(() => null), readSiteOffer(sa).catch(() => undefined)]);
      res.setHeader('Cache-Control', config && offer !== undefined ? 'public, max-age=60, s-maxage=300, stale-while-revalidate=86400' : 'no-store');
      res.status(200).json({ ...(config || cleanConfig(null)), offer });
      return;
    }
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const admin = await verifyAdmin(typeof body.idToken === 'string' ? body.idToken : '', 'Only full admins can change these.');
    res.status(200).json(await saveSiteConfig(sa, body.config, admin.email));
  } catch (err: any) {
    const known = err instanceof HttpError;
    if (!known) console.error('site-config failed:', err?.message || err);
    res.status(known ? err.status : 502).json({ error: known ? err.message : 'That didn’t work. Please try again.' });
  }
}
