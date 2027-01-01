// /api/unsubscribe?u=<hash>&k=<key>, from the link in event news emails.
// GET asks first, because mail scanners open links; POST (the button here, or
// the mail app's own Unsubscribe) stops them. Ticket emails still arrive.
import { optOut, unsubscribeLinkValid } from '../_lib/announcement.js';
import { serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';

const page = (title: string, body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title></head>
<body style="font-family:Arial,sans-serif;max-width:480px;margin:60px auto;padding:0 20px;color:#111"><h1 style="font-size:24px">${title}</h1>${body}</body></html>`;

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  const q = new URL(req.url || '/', 'https://jazbatickets.com').searchParams;
  const u = req.query?.u ?? q.get('u');
  const k = req.query?.k ?? q.get('k');
  const contact = '<p>Email <a href="mailto:info@jazbatickets.com">info@jazbatickets.com</a> and we’ll do it for you.</p>';
  try {
    const sa = serviceAccountFromEnv(process.env);
    if (!sa || !unsubscribeLinkValid(sa, u, k)) {
      res.status(400).send(page('This link doesn’t work', contact));
      return;
    }
    if (req.method === 'POST') {
      await optOut(sa, u);
      res.status(200).send(page('You’re unsubscribed', '<p>We won’t email you about new events. You’ll still get the tickets you buy.</p>'));
      return;
    }
    res.status(200).send(page('Unsubscribe from event news?', '<p>You’ll still get the tickets you buy.</p><form method="post"><button style="background:#000;color:#fff;border:0;padding:14px 22px;font-size:16px;font-weight:bold;cursor:pointer">Unsubscribe</button></form>'));
  } catch (err: any) {
    console.error('unsubscribe failed:', err?.message || err);
    res.status(502).send(page('Something went wrong', contact));
  }
}
