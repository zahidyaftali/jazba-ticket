import type { EventItem } from './types';
import { getAllOrganizers, getOrganizerById, getOrganizerProfile, type OrganizerProfile } from './services/backendService';

// ── Who is behind an event ────────────────────────────────────────────────
// Organisers who signed up themselves own their events by account id (their
// profile's id is that same account id). Profiles an admin made earlier have
// a random id, and their events only carry the organiser's name. Events from
// jazbaentertainment.com carry a name too. This finds the public profile in
// every case, so Follow buttons and follower counts point at the same
// profile everywhere (the organiser page follows the profile id).

let allOrganizers: Promise<OrganizerProfile[]> | null = null;

function organizersList(): Promise<OrganizerProfile[]> {
  if (!allOrganizers) allOrganizers = getAllOrganizers().catch(() => []);
  return allOrganizers;
}

const isPublic = (o: OrganizerProfile | null | undefined): o is OrganizerProfile =>
  !!o && (!o.status || o.status === 'approved');

const norm = (s: unknown) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

/** A name without company suffixes, brackets and punctuation, so that
 *  "Jazba Entertainment Ltd." and "Toshi Music (SMC-Private Limited)" match
 *  "Jazba Entertainment" and "Toshi Music". */
export function looseName(s: unknown): string {
  return norm(s)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\b(ltd|limited|pvt|private|smc|llc|inc|plc|co)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** At most one letter added, removed or changed between a and b? */
function oneEditApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** Do two organiser names mean the same organiser? Longer names may differ
 *  by one typo ("Jazba Entertaiment Ltd" = "Jazba Entertainment"). */
export function sameOrganizerName(a: unknown, b: unknown): boolean {
  const x = looseName(a);
  const y = looseName(b);
  if (!x || !y) return false;
  return x === y || (Math.min(x.length, y.length) >= 10 && oneEditApart(x, y));
}

/** The approved organiser profile behind an event, or null. */
export async function resolveEventOrganizer(event: Pick<EventItem, 'organizerName'> & { organizerId?: string }): Promise<OrganizerProfile | null> {
  const ownerId = event.organizerId || '';
  if (ownerId) {
    const own = await getOrganizerById(ownerId);
    if (own) return isPublic(own) ? own : null;
  }
  const name = norm(event.organizerName);
  if (name) {
    const list = (await organizersList()).filter(isPublic);
    const match = list.find((o) => norm(o.companyName) === name) || list.find((o) => sameOrganizerName(o.companyName, name));
    if (match) return match;
    return null; // a named organiser without a profile: nothing to follow
  }
  if (ownerId) {
    const byAccount = await getOrganizerProfile(ownerId);
    if (isPublic(byAccount)) return byAccount;
  }
  return null;
}

/** Does this event belong to that organiser profile? */
export function eventBelongsTo(event: EventItem & { organizerId?: string }, org: OrganizerProfile): boolean {
  const selfRegistered = !!org.id && org.id === org.userId;
  if (selfRegistered && event.organizerId === org.userId) return true;
  return !!org.companyName && (norm(event.organizerName) === norm(org.companyName) || sameOrganizerName(event.organizerName, org.companyName));
}

/** A web address part for an organiser name: "Jazba Entertainment Ltd." → "jazba-entertainment". */
export function organizerSlug(name: unknown): string {
  return looseName(name).replace(/ /g, '-');
}

/** Is this organiser (by name) named on the event — as its organiser or a co-presenter? */
export function namedOnEvent(event: EventItem, name: unknown): boolean {
  return sameOrganizerName(event.organizerName, name) || (event.coPresenters || []).some((p) => sameOrganizerName(p?.name, name));
}

/** The approved profile whose name gives this slug, or null. */
export async function findOrganizerBySlug(slug: string): Promise<OrganizerProfile | null> {
  const list = (await organizersList()).filter(isPublic);
  return list.find((o) => organizerSlug(o.companyName) === slug) || null;
}
