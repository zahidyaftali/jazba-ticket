// GET /sitemap.xml (rewritten here in vercel.json): every public page, for
// Google and Bing. Events, artists and approved organisers are read live.
import { serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';
import { queryDocuments, type DocData } from '../_lib/firestoreAdmin.js';
import { publicEvents } from '../_lib/publicEvents.js';

const SITE = 'https://jazbatickets.com';
const PAGES = ['', '/events', '/artists', '/organizers', '/for-organizers', '/help', '/about', '/contact', '/affiliates', '/ticket-safety', '/refund-policies', '/terms-of-use', '/privacy'];
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export default async function handler(req: any, res: any) {
  let sa = null;
  try {
    sa = serviceAccountFromEnv(process.env);
  } catch (err: any) {
    console.error('sitemap:', err?.message || err);
  }
  const none = () => [] as DocData[];
  const [{ events, complete }, artists, organizers] = await Promise.all([
    publicEvents(sa),
    queryDocuments(sa, 'artists', []).catch(none),
    queryDocuments(sa, 'organizers', [{ field: 'status', op: 'EQUAL', value: 'approved' }]).catch(none),
  ]);
  const today = new Date().toISOString().slice(0, 10);
  const urls = [
    ...PAGES.map((p) => ({ loc: `${SITE}${p || '/'}`, priority: p === '' ? '1.0' : p === '/events' ? '0.9' : '0.5' })),
    ...events.filter((e) => !e.linkOnly).map((e) => ({ loc: `${SITE}/events/${encodeURIComponent(e.slug)}`, priority: e.lastDay && e.lastDay < today ? '0.3' : '0.9' })),
    ...artists.filter((a) => a.status !== 'pending' && a.status !== 'rejected' && a.status !== 'suspended' && a.status !== 'draft').map((a) => ({ loc: `${SITE}/artists/${encodeURIComponent(a.id)}`, priority: '0.5' })),
    ...organizers.map((o) => ({ loc: `${SITE}/organizers/${encodeURIComponent(o.id)}`, priority: '0.4' })),
  ];
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  // A partly read list isn't kept, or events would drop out of Google.
  res.setHeader('Cache-Control', complete ? 'public, s-maxage=3600, stale-while-revalidate=86400' : 'no-store');
  res.status(200).send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${xml(u.loc)}</loc><priority>${u.priority}</priority></url>`).join('\n')}\n</urlset>\n`,
  );
}
