// Discount codes organisers (and admins) create in their portal, stored in
// promoCodes/<CODE>. The payment server checks them here, so a code can't
// be stretched: it only works on its organiser's own events (an admin's code,
// organizerId 'admin', works on any event), inside its dates, until its use
// limit, and only for the ticket types it names. Codes written into the
// code itself (PROMO_CODES in stripePayment.ts) are checked first.
//
// Codes an admin adds on an event's edit page belong to that event alone and
// are stored in promoCodes/<eventId>__<CODE> (see eventPromos.ts), so the
// same code can exist on several events with different discounts.
import { USD_RATES } from './currencyRates.js';
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { getDocument, incrementFields, type DocData } from './firestoreAdmin.js';

export const PROMO_CODE_RE = /^[A-Z0-9]{3,24}$/;

export const PROMO_CURRENCIES = ['PKR', 'GBP', 'USD'] as const;
export type PromoCurrency = (typeof PROMO_CURRENCIES)[number];

/** What a code takes off one ticket: a percentage, or an amount of money. */
export type PromoOff = { type: 'percent'; value: number } | { type: 'amount'; value: number; currency: PromoCurrency };

export interface DbPromo {
  code: string;
  /** The discount on every ticket type it covers (null when offByTier is set). */
  off: PromoOff | null;
  /** A different discount per ticket type; types not listed get nothing. */
  offByTier: Record<string, PromoOff> | null;
  /** Ticket types it covers; empty = all. */
  tiers: string[];
  label: string;
  /** Most tickets one order may use it on (0 = no limit). */
  maxPerOrder: number;
  /** Discounted tickets it still has (null = no limit). */
  ticketsLeft: number | null;
}

/** Why this many tickets can't use the code ('' when they can). */
export function promoQuantityProblem(promo: Pick<DbPromo, 'code' | 'maxPerOrder' | 'ticketsLeft'>, quantity: number): string {
  if (promo.maxPerOrder > 0 && quantity > promo.maxPerOrder) {
    return `${promo.code} works on up to ${promo.maxPerOrder} ticket${promo.maxPerOrder === 1 ? '' : 's'} per order — please choose fewer.`;
  }
  if (promo.ticketsLeft !== null && quantity > promo.ticketsLeft) {
    return promo.ticketsLeft <= 0
      ? 'That code has been used up.'
      : `${promo.code} has only ${promo.ticketsLeft} discounted ticket${promo.ticketsLeft === 1 ? '' : 's'} left — please choose fewer.`;
  }
  return '';
}

/** A stored discount, or null when it isn't a usable one. */
function readOff(raw: any): PromoOff | null {
  const value = Number(raw?.value);
  if (!(value > 0)) return null;
  if (raw.type === 'percent') return value <= 100 ? { type: 'percent', value } : null;
  if (raw.type === 'amount' && PROMO_CURRENCIES.includes(raw.currency)) return { type: 'amount', value, currency: raw.currency };
  return null;
}

/** The share of a ticket's price (USD) a discount takes off. Must stay
 *  identical to offRate() in src/types.ts. */
export function offRate(off: PromoOff | null | undefined, price: number): number {
  if (!off || !(off.value > 0)) return 0;
  if (off.type === 'percent') return Math.min(100, off.value) / 100;
  return price > 0 ? Math.min(1, off.value / USD_RATES[off.currency] / price) : 0;
}

/** The share a stored code takes off this ticket type (0 = not covered). */
export function storedPromoRate(promo: DbPromo, tier: string, price: number): number {
  if (promo.offByTier) return Object.prototype.hasOwnProperty.call(promo.offByTier, tier) ? offRate(promo.offByTier[tier], price) : 0;
  if (promo.tiers.length && !promo.tiers.includes(tier)) return 0;
  return offRate(promo.off, price);
}

/** Where a code made for one event is stored. */
export const eventPromoPath = (eventId: string, code: string) => `promoCodes/${eventId}__${code}`;

export type PromoCheck = { ok: true; promo: DbPromo } | { ok: false; reason: string };

/** Is a stored code usable on this event right now? */
/** `now` decides whether the code has ended; `startNow` whether it has
 *  started (Easypaisa orders get an hour's grace on the end only). */
export function checkStoredPromo(doc: DocData | null, eventId: string, eventOrganizerId: string, now = Date.now(), startNow = now): PromoCheck {
  if (!doc) return { ok: false, reason: 'That code isn’t valid.' };
  if (doc.active === false) return { ok: false, reason: 'That code isn’t active.' };
  const owner = String(doc.organizerId || '');
  if (owner !== 'admin' && (!eventOrganizerId || owner !== eventOrganizerId)) return { ok: false, reason: 'That code isn’t valid for this event.' };
  const events: string[] = Array.isArray(doc.eventIds) ? doc.eventIds : [];
  if (events.length && !events.includes(eventId)) return { ok: false, reason: 'That code isn’t valid for this event.' };
  const starts = Date.parse(String(doc.startsAt || ''));
  if (Number.isFinite(starts) && startNow < starts) return { ok: false, reason: 'That code can’t be used yet.' };
  const ends = Date.parse(String(doc.endsAt || ''));
  if (Number.isFinite(ends) && now >= ends) return { ok: false, reason: 'That code has expired.' };
  const max = Math.max(0, Math.floor(Number(doc.maxUses) || 0));
  if (max > 0 && (Number(doc.uses) || 0) >= max) return { ok: false, reason: 'That code has been used up.' };
  const maxTickets = Math.max(0, Math.floor(Number(doc.maxTickets) || 0));
  const ticketsLeft = maxTickets > 0 ? Math.max(0, maxTickets - Math.max(0, Math.floor(Number(doc.ticketsUsed) || 0))) : null;
  if (ticketsLeft === 0) return { ok: false, reason: 'That code has been used up.' };
  let offByTier: Record<string, PromoOff> | null = null;
  if (doc.offByTier && typeof doc.offByTier === 'object') {
    offByTier = {};
    for (const [tier, raw] of Object.entries(doc.offByTier)) {
      const tierOff = readOff(raw);
      if (tierOff) offByTier[tier] = tierOff;
    }
  }
  // Organisers' codes hold a whole percentage instead.
  const off = offByTier ? null : readOff(doc.off) || readOff({ type: 'percent', value: Math.floor(Number(doc.percentOff) || 0) });
  if (offByTier ? !Object.keys(offByTier).length : !off) return { ok: false, reason: 'That code isn’t valid.' };
  return {
    ok: true,
    promo: {
      code: String(doc.code || doc.id || ''),
      off,
      offByTier,
      tiers: offByTier ? Object.keys(offByTier) : Array.isArray(doc.tiers) ? doc.tiers.filter((t: unknown) => typeof t === 'string') : [],
      label: String(doc.label || ''),
      maxPerOrder: Math.max(0, Math.floor(Number(doc.maxPerOrder) || 0)),
      ticketsLeft,
    },
  };
}

export async function lookupStoredPromo(
  sa: ServiceAccount | null,
  code: string,
  eventId: string,
  eventOrganizerId: string,
  now = Date.now(),
  startNow = now,
): Promise<PromoCheck> {
  const clean = code.trim().toUpperCase();
  if (!PROMO_CODE_RE.test(clean)) return { ok: false, reason: 'That code isn’t valid.' };
  // The event's own code wins over an organiser's code with the same name.
  const doc = (await getDocument(sa, eventPromoPath(eventId, clean))) || (await getDocument(sa, `promoCodes/${clean}`));
  return checkStoredPromo(doc, eventId, eventOrganizerId, now, startNow);
}

/** Count one more use of a stored code, and the tickets it covered, after
 *  a paid (or free) order on `eventId`. Codes that aren't stored are left alone. */
export async function countPromoUse(sa: ServiceAccount | null, code: string, eventId: string, tickets = 1): Promise<void> {
  const clean = code.trim().toUpperCase();
  if (!PROMO_CODE_RE.test(clean)) return;
  const by = { uses: 1, ticketsUsed: Math.max(1, Math.floor(tickets) || 1) };
  if (eventId && (await incrementFields(sa, eventPromoPath(eventId, clean), by).catch(() => false))) return;
  await incrementFields(sa, `promoCodes/${clean}`, by).catch(() => false);
}

// One person can't try thousands of codes: a few dozen checks per address
// every ten minutes, per server instance.
const attempts = new Map<string, { n: number; since: number }>();
export function tooManyPromoChecks(key: string, limit = 40, windowMs = 10 * 60 * 1000): boolean {
  const now = Date.now();
  const a = attempts.get(key);
  if (!a || now - a.since > windowMs) {
    attempts.set(key, { n: 1, since: now });
    return false;
  }
  a.n += 1;
  return a.n > limit;
}
