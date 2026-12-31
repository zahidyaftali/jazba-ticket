// A private link to one order or ticket: /ticket/<number>?k=<key>. The key is
// worked out from the server's own secret, so only links we emailed (or
// showed to the buyer) open. This is how someone who bought as a guest, or
// was sent a ticket, sees it without an account.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { ServiceAccount } from './firebaseAuthUsers.js';

const SITE = 'https://jazbatickets.com';

export function ticketKey(sa: ServiceAccount, id: string): string {
  return createHmac('sha256', sa.private_key).update(`jazba-ticket-link:${id}`).digest('base64url').slice(0, 24);
}

export function ticketKeyMatches(sa: ServiceAccount, id: string, key: unknown): boolean {
  if (typeof key !== 'string' || key.length !== 24) return false;
  const want = Buffer.from(ticketKey(sa, id));
  const got = Buffer.from(key);
  return want.length === got.length && timingSafeEqual(want, got);
}

export function ticketUrl(sa: ServiceAccount, id: string): string {
  return `${SITE}/ticket/${encodeURIComponent(id)}?k=${ticketKey(sa, id)}`;
}
