// Limits on repeated requests, so a script can't hammer the checkout, guess
// links or flood the inbox. Counted twice: in this server's memory (free and
// instant) and, for the routes that matter most, in the database, where every
// server instance sees the same count. A database hiccup never blocks a buyer.
import { createHash } from 'node:crypto';
import { HttpError } from './adminAuth.js';
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { createDocuments, getDocument, incrementField } from './firestoreAdmin.js';

const TOO_MANY = 'Too many tries. Please wait a few minutes and try again.';
const seen = new Map<string, { n: number; since: number }>();

/** The caller's address. Vercel sets x-real-ip itself; a browser can't fake it. */
export function clientIp(req: any): string {
  const h = req?.headers || {};
  return String(h['x-real-ip'] || String(h['x-forwarded-for'] || '').split(',')[0] || req?.socket?.remoteAddress || 'unknown').trim();
}

/** Addresses are personal data: only a short hash of one is ever stored. */
export const hashed = (v: string) => createHash('sha256').update(v).digest('hex').slice(0, 16);

/** One more try for `key`: true when it's over the limit. */
export function overLimit(key: string, max: number, windowMs: number, now = Date.now()): boolean {
  if (seen.size > 5000) for (const [k, v] of seen) if (now - v.since > windowMs) seen.delete(k);
  const s = seen.get(key);
  if (!s || now - s.since >= windowMs) {
    seen.set(key, { n: 1, since: now });
    return false;
  }
  s.n += 1;
  return s.n > max;
}

/** Refuse a caller who has used `name` more than `max` times in the window. */
export function limitRequests(req: any, name: string, max: number, windowMs = 10 * 60 * 1000): void {
  if (overLimit(`${name}|${clientIp(req)}`, max, windowMs)) throw new HttpError(TOO_MANY, 429);
}

/** The same across every server instance, per hour. */
export async function limitShared(sa: ServiceAccount | null, req: any, name: string, maxPerHour: number, who = clientIp(req)): Promise<void> {
  limitRequests(req, name, maxPerHour, 60 * 60 * 1000);
  const now = new Date();
  const hour = now.toISOString().slice(0, 13);
  const path = `rateLimits/${name}-${hashed(who)}-${hour.replace(/\D/g, '')}`;
  let count = 0;
  try {
    const made = await createDocuments(sa, [{ path, data: { n: 1, day: hour.slice(0, 10) } }]);
    if (made === 'exists') {
      await incrementField(sa, path, 'n');
      count = Number((await getDocument(sa, path))?.n) || 0;
    }
  } catch (err: any) {
    console.error(`Rate limit ${name} skipped:`, err?.message || err);
  }
  if (count > maxPerHour) throw new HttpError(TOO_MANY, 429);
}
