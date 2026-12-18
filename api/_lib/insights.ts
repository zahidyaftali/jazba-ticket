// Event insights: how many people visit an event's page, where they came
// from, and the organiser's own tracking links (?ref=instagram, ?ref=flyer).
// Orders carry the link they came through (`ref` on the booking), so sales
// by source are added up from the orders themselves.
//
// Kept in eventInsights/<eventId>, written and read only here (the security
// rules close the collection to browsers):
//   views            visits in all (one per browser per event per day)
//   days.dYYYYMMDD   visits that day (UTC)
//   refs.<code>      visits through each link / utm_source
//   links            [{ code, label, createdAt }] made by the organiser
import { HttpError, hasPermission, type Account } from './adminAuth.js';
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { createDocuments, getDocument, incrementFields, patchDocument, type DocData } from './firestoreAdmin.js';
import { logActivity } from './activityLog.js';
import { cleanRef } from './refCode.js';

export { cleanRef };

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
/** Visits from more different sources than this are counted as "other". */
const MAX_SOURCES = 60;
const MAX_LINKS = 30;
const BOT_RE = /bot|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|pingdom|monitor|curl|wget|python|axios|node-fetch/i;


/** A map key as a field path segment (dashes need backquotes). */
const seg = (key: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? key : `\`${key}\``);

export const dayKey = (d: Date) => `d${d.toISOString().slice(0, 10).replace(/-/g, '')}`;

/** Count one visit to an event's page. Quietly ignores what isn't a real
 *  visit to a live event (bots, unknown events, drafts). */
export async function recordView(sa: ServiceAccount, body: any, userAgent: string): Promise<{ counted: boolean }> {
  const eventId = typeof body.eventId === 'string' ? body.eventId : '';
  if (!ID_RE.test(eventId) || BOT_RE.test(userAgent || '') || !userAgent) return { counted: false };
  const ev = await getDocument(sa, `events/${eventId}`);
  if (!ev || ev.status !== 'published') return { counted: false };
  const path = `eventInsights/${eventId}`;
  let doc = await getDocument(sa, path);
  if (!doc) {
    await createDocuments(sa, [{ path, data: { eventId, organizerId: String(ev.organizerId || ''), views: 0, createdAt: new Date().toISOString() } }]);
    doc = (await getDocument(sa, path)) || ({ id: eventId } as DocData);
  }
  const ref = cleanRef(body.ref);
  const refs: Record<string, unknown> = doc.refs && typeof doc.refs === 'object' ? doc.refs : {};
  const links: any[] = Array.isArray(doc.links) ? doc.links : [];
  // Links the organiser made always count; other sources until there are many.
  const known = Object.prototype.hasOwnProperty.call(refs, ref) || links.some((l) => l?.code === ref);
  const source = !ref ? '' : known || Object.keys(refs).length < MAX_SOURCES ? ref : 'other';
  const by: Record<string, number> = { views: 1, [`days.${dayKey(new Date())}`]: 1 };
  if (source) by[`refs.${seg(source)}`] = 1;
  return { counted: await incrementFields(sa, path, by) };
}

async function insightsEvent(sa: ServiceAccount, account: Account, eventId: unknown): Promise<DocData> {
  const id = typeof eventId === 'string' ? eventId : '';
  if (!ID_RE.test(id)) throw new HttpError('Unknown event.');
  const ev = await getDocument(sa, `events/${id}`);
  if (!ev) throw new HttpError('Insights work for events set up on Jazba Tickets.', 404);
  const allowed = hasPermission(account, 'events') || hasPermission(account, 'tickets') || (account.isOrganizer && ev.organizerId === account.uid);
  if (!allowed) throw new HttpError('That isn’t one of your events.', 403);
  return ev;
}

export interface TrackingLink {
  code: string;
  label: string;
  createdAt: string;
}

/** Visits, sources and links for one event (the last 90 days by day). */
export async function eventInsights(sa: ServiceAccount, account: Account, body: any) {
  const ev = await insightsEvent(sa, account, body.eventId);
  const doc = await getDocument(sa, `eventInsights/${ev.id}`);
  const days: Record<string, number> = {};
  const from = dayKey(new Date(Date.now() - 89 * 86400000));
  for (const [k, v] of Object.entries(doc?.days || {})) if (k >= from && Number(v) > 0) days[k] = Number(v);
  const refs: Record<string, number> = {};
  for (const [k, v] of Object.entries(doc?.refs || {})) if (Number(v) > 0) refs[k] = Number(v);
  return {
    views: Number(doc?.views) || 0,
    since: String(doc?.createdAt || ''),
    days,
    refs,
    links: (Array.isArray(doc?.links) ? doc!.links : []) as TrackingLink[],
  };
}

/** Save an event's tracking links (the whole list). */
export async function saveLinks(sa: ServiceAccount, account: Account, body: any) {
  const ev = await insightsEvent(sa, account, body.eventId);
  const raw: any[] = Array.isArray(body.links) ? body.links : [];
  if (raw.length > MAX_LINKS) throw new HttpError(`An event can have up to ${MAX_LINKS} tracking links.`);
  const doc = await getDocument(sa, `eventInsights/${ev.id}`);
  const before: TrackingLink[] = Array.isArray(doc?.links) ? doc!.links : [];
  const now = new Date().toISOString();
  const seen = new Set<string>();
  const links: TrackingLink[] = raw.map((l) => {
    const label = typeof l?.label === 'string' ? l.label.trim().slice(0, 60) : '';
    const code = cleanRef(l?.code || label);
    if (!label || !code) throw new HttpError('Give every link a name.');
    if (code === 'other') throw new HttpError('“other” is kept for visits from unnamed sources. Choose another name.');
    if (seen.has(code)) throw new HttpError(`Two links would both be “${code}”. Give them different names.`);
    seen.add(code);
    return { code, label, createdAt: before.find((b) => b?.code === code)?.createdAt || now };
  });
  await patchDocument(sa, `eventInsights/${ev.id}`, { eventId: ev.id, organizerId: String(ev.organizerId || ''), links, linksUpdatedAt: now });
  const added = links.filter((l) => !before.some((b) => b?.code === l.code)).map((l) => l.label);
  const removed = before.filter((b) => !links.some((l) => l.code === b?.code)).map((b) => b?.label || b?.code);
  if (added.length || removed.length) {
    await logActivity(sa, {
      by: account.email || account.uid,
      byUid: account.uid,
      actor: account.isAdmin || account.role === 'manager' ? (account.isAdmin ? 'admin' : 'manager') : 'organizer',
      action: 'event.links',
      summary: [
        added.length ? `Added tracking link${added.length > 1 ? 's' : ''} ${added.join(', ')}` : '',
        removed.length ? `Removed tracking link${removed.length > 1 ? 's' : ''} ${removed.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('; '),
      eventId: ev.id,
      organizerId: String(ev.organizerId || ''),
    });
  }
  return { links };
}
