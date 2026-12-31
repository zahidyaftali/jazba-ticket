// Every event on sale to the public, with its page address: the server's
// counterpart of the list App.tsx builds (code events, then WordPress, then
// the database; one per title). Used by the sitemap and the daily emails.
import { CODE_EVENTS, EVENT_SLUGS } from './codeEvents.js';
import { eventFirstDay, eventLastDay, eventPlace } from './eventDay.js';
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { queryDocuments } from './firestoreAdmin.js';
import { fetchWordPressEvents } from './wordpressEvents.js';

export interface PublicEvent {
  id: string;
  slug: string;
  title: string;
  image: string;
  firstDay: string;
  lastDay: string;
  place: string;
  time: string;
  dateText: string;
  organizerId: string;
  linkOnly: boolean;
}

/** Same as slugifyTitle() in src/types.ts. */
export function slugifyTitle(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
}

const SEED_SLUGS = new Map([
  ['tyot-ten-years-of-toshi-karachi-2026', 'tyotkarachi'],
  ...CODE_EVENTS.map((e) => [e.id, e.slug || e.id] as [string, string]),
  ...EVENT_SLUGS.map((e) => [e.id, e.slug] as [string, string]),
]);

/** Where and when come from the code for an event written there, until its
 *  organiser changes them in the portal (the same rule as App.tsx). */
export function whereWhen(ev: Record<string, any>): Record<string, any> {
  const code = CODE_EVENTS.find((e) => e.id === ev.id);
  return code && !ev.whereWhenEditedAt ? { ...ev, date: code.date, year: code.year, fullDate: code.fullDate, location: code.location, time: code.time, endsOn: code.endsOn } : ev;
}

export function toPublicEvents(lists: Record<string, any>[][]): PublicEvent[] {
  const out: PublicEvent[] = [];
  const taken = new Set<string>();
  const titles = new Set<string>();
  // Code events first, as on the site, so they keep their own address.
  const all = lists.flat().sort((a, b) => Number(SEED_SLUGS.has(b.id)) - Number(SEED_SLUGS.has(a.id)));
  for (const raw of all) {
    const ev = whereWhen(raw);
    const title = String(ev.title || '').trim();
    if (!title || titles.has(title.toLowerCase())) continue;
    titles.add(title.toLowerCase());
    const base = SEED_SLUGS.get(ev.id) || ev.slug || slugifyTitle(title) || String(ev.id).toLowerCase();
    let slug = base;
    if (taken.has(slug)) slug = `${base}-${String(ev.id).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6)}`;
    if (taken.has(slug)) slug = `${base}-${ev.id}`;
    taken.add(slug);
    out.push({
      id: String(ev.id), slug, title, image: String(ev.image || ''), firstDay: eventFirstDay(ev), lastDay: eventLastDay(ev), place: eventPlace(ev),
      time: String(ev.time || ev.startTime || ''), dateText: String(ev.fullDate || [ev.date, ev.year].filter(Boolean).join(' ')),
      organizerId: String(ev.organizerId || ''), linkOnly: ev.visibility === 'link',
    });
  }
  return out;
}

/** `complete` is false when one of the two sources couldn't be read. */
export async function publicEvents(sa: ServiceAccount | null, statuses = ['published']): Promise<{ events: PublicEvent[]; complete: boolean }> {
  const [wp, db] = await Promise.allSettled([fetchWordPressEvents(), queryDocuments(sa, 'events', [{ field: 'status', op: 'IN', value: statuses }])]);
  for (const r of [wp, db]) if (r.status === 'rejected') console.error('publicEvents:', r.reason?.message || r.reason);
  return {
    events: toPublicEvents([wp.status === 'fulfilled' ? wp.value : [], db.status === 'fulfilled' ? db.value : []]),
    complete: wp.status === 'fulfilled' && db.status === 'fulfilled',
  };
}
