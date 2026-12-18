// Where a buyer came from: the organiser's tracking link (?ref=instagram) or
// an ad's utm_source. Remembered on this browser for 30 days per event (the
// latest link wins) and sent with the order, so sales can be added up by
// source. Also counts a visit to an event page, once per browser per event
// per day. Server side: api/_lib/insights.ts.
import { cleanRef } from '../api/_lib/refCode';

const REFS_KEY = 'jz-refs';
const VIEWS_KEY = 'jz-viewed';
const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const KEEP = 50;

type RefMap = Record<string, { ref: string; at: number }>;

function readMap<T>(key: string): Record<string, T> {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

function writeMap(key: string, map: object) {
  try {
    localStorage.setItem(key, JSON.stringify(map));
  } catch {
    // private mode or storage full: just not remembered
  }
}

const fresh = (v: unknown, now: number): v is { ref: string; at: number } =>
  !!v && typeof (v as any).ref === 'string' && typeof (v as any).at === 'number' && now - (v as any).at <= WINDOW_MS;

/** The source named in a page address (?ref=, else ?utm_source=). */
export function refFromSearch(search: string): string {
  const q = new URLSearchParams(search);
  return cleanRef(q.get('ref') || q.get('utm_source') || '');
}

/** Remember the source in this address for the event; returns the source
 *  that counts for it now (this one, or one remembered from before). */
export function rememberRef(eventId: string, search: string): string {
  const now = Date.now();
  const map: RefMap = {};
  for (const [k, v] of Object.entries(readMap<unknown>(REFS_KEY))) if (fresh(v, now)) map[k] = v;
  const ref = refFromSearch(search);
  if (ref) map[eventId] = { ref, at: now };
  const kept = Object.entries(map)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, KEEP);
  writeMap(REFS_KEY, Object.fromEntries(kept));
  return cleanRef(map[eventId]?.ref || '');
}

/** The source to send with an order for this event ('' if none). */
export function refForEvent(eventId: string): string {
  const v = readMap<unknown>(REFS_KEY)[eventId];
  return fresh(v, Date.now()) ? cleanRef(v.ref) : '';
}

/** Count a visit to an event page: once per browser per event per day. */
export function countVisit(eventId: string, ref: string): void {
  const today = new Date().toISOString().slice(0, 10);
  const seen = readMap<string>(VIEWS_KEY);
  if (seen[eventId] === today) return;
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries(seen)) if (v === today) next[k] = v;
  next[eventId] = today;
  writeMap(VIEWS_KEY, next);
  fetch('/api/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'view', eventId, ref }),
    keepalive: true,
  }).catch(() => undefined);
}
