// POST /api/client-error { message, stack, page }
// A page crashed in someone's browser: tell the team (api/_lib/alerts.ts).
import { alertTeam } from '../_lib/alerts.js';
import { overLimit, clientIp } from '../_lib/guard.js';

const clean = (v: unknown, max: number) =>
  (typeof v === 'string' ? v : '').replace(/([?&][^\s=]+=)[^\s&)]+/g, '$1…').replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g, '…').slice(0, max);

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const message = clean(body.message, 300);
    const ua = String(req.headers?.['user-agent'] || '');
    // Not more than a handful of different problems an hour from one place,
    // or from everyone together.
    if (message && !/bot|crawl|spider|headless/i.test(ua) && !overLimit(`crash|${clientIp(req)}`, 5, 3600000) && !overLimit('crash|all', 20, 3600000)) {
      await alertTeam('A page crashed for a visitor', message, { Page: clean(String(body.page || '').split('?')[0], 200), Browser: ua.slice(0, 200), Details: clean(body.stack, 1200) });
    }
  } catch (err: any) {
    console.error('client-error:', err?.message || err);
  }
  res.status(200).json({ ok: true });
}
