import Stripe from 'stripe';
// The .js extensions are required: Vercel runs these as native ESM.
import { MIN_CHARGE_MINOR, USD_RATES } from './currencyRates.js';
import { consentToMetadata, readConsent } from './consent.js';
import { EMAIL_RE } from './sendEmail.js';
import { newOrderId } from './orderId.js';
import { WP_EVENT_PREFIX, fetchWordPressEvent, isWordPressEventOver } from './wordpressEvents.js';
import { availabilityForCheckout, salesHaveEnded } from './availability.js';
import { lookupStoredPromo, promoQuantityProblem, storedPromoRate, type DbPromo } from './promoCodes.js';
import { serviceAccountFromEnv, type ServiceAccount } from './firebaseAuthUsers.js';
import {
  CARD_HOLD_MINUTES, CARD_SESSION_MINUTES, closeOldCheckouts, noteStripeSession, releaseSeats, takeSeats, type SeatAssignment,
} from './seating.js';
import { MAX_ORDER_PLACES } from './seatMap.js';
import { CODE_EVENTS, packageSalesEnd } from './codeEvents.js';
import { cleanRef } from './refCode.js';
import { isGuestUid } from './guest.js';
import { linesFromMetadata, linesToMetadata, readLines, type OrderLine } from './orderLines.js';

// Shared by the Vercel serverless functions (api/create-checkout-session.ts,
// api/get-checkout-session.ts) and the Vite dev-server middleware
// (vite.config.ts), so local dev and production run the exact same logic.
//
// Security model: the client only tells us WHAT it wants to buy
// (eventId / tier / quantity / promo). The price is computed here from the
// event document in Firestore, and the buyer must present a valid Firebase
// ID token — so neither the amount nor the login can be faked in the browser.
//
// Payment itself happens entirely on Stripe's own hosted Checkout page
// (outside this site). We create a Checkout Session with the verified order
// details, the buyer pays on checkout.stripe.com, and Stripe redirects them
// back to /checkout/success?session_id=... where getCheckoutSession() below
// re-verifies the payment before a booking is ever written.

// Public Firebase web config (same values shipped in the frontend bundle).
const FIREBASE = {
  projectId: 'gen-lang-client-0037466749',
  apiKey: 'AIzaSyBn7JXZLWICgJ4Bw6bNBUWfWQ5XAng6gdU',
  databaseId: 'ai-studio-3fd360dc-3f27-4806-97c6-a0dfddc09741',
};

// Promo codes: the share taken off the order (or, with pkrOff, a fixed number
// of rupees off each package, or with pkrOffByTier a set amount per package)
// and, when set, the only events and ticket packages (tier ids) the code works
// on. Must stay identical to PROMO_CODES in src/types.ts.
export const PROMO_CODES = new Map<string, { rate: number; pkrOff?: number; pkrOffByTier?: Record<string, number>; eventIds?: string[]; tiers?: string[]; startsAt?: string; endsAt?: string }>([
  ['EVENT18', { rate: 0.18 }],
  ['HAMILTON18', { rate: 0.18 }],
  // Aa – Tenu Moaj Karawan Live: Islamabad (wp-607) and Lahore (wp-700),
  // Standard (PKR 3,000) and Standard Group (PKR 11,000) only.
  ['DAKHLAY26', { rate: 0.4, eventIds: ['wp-607', 'wp-700'], tiers: ['standard', 'standard-group'] }],
  // TYOT – Ten Years of Toshi, Karachi: PKR 500 off every package with
  // NAV500 or ALY500
  // (Standard PKR 2,999 → 2,499, Duo PKR 4,999 → 4,499, and so on).
  ['NAV500', { rate: 0, pkrOff: 500, eventIds: ['tyot-ten-years-of-toshi-karachi-2026'] }],
  ['ALY500', { rate: 0, pkrOff: 500, eventIds: ['tyot-ten-years-of-toshi-karachi-2026'] }],
  // TYOTFAM: PKR 500 off Standard (Girls) and Duo / Couple, PKR 1,000 off the
  // VIP Girl Pass (Balcony) and VIP Duo Balcony Pass. Group of 3 not included.
  ['TYOTFAM', {
    rate: 0,
    eventIds: ['tyot-ten-years-of-toshi-karachi-2026'],
    tiers: ['standard-girls', 'duo-couple', 'vip-girl-balcony', 'vip-duo-balcony'],
    pkrOffByTier: { 'standard-girls': 500, 'duo-couple': 500, 'vip-girl-balcony': 1000, 'vip-duo-balcony': 1000 },
  }],
  // JAZBA20, the student discount: 20% off every package of Shaam-e-Jazba:
  // Mehak Ali Live in Karachi, Islamabad and Lahore, and no other event.
  ['JAZBA20', {
    rate: 0.2,
    eventIds: ['shaam-e-jazba-mehak-ali-karachi-2027', 'shaam-e-jazba-mehak-ali-islamabad-2027', 'shaam-e-jazba-mehak-ali-lahore-2027'],
  }],
  // EARLYBIRD20, the early-bird offer: 20% off every package of Shaam-e-Jazba:
  // Mehak Ali Live in all 3 cities, from Fri 18 Dec 2026 00:00 until the end
  // of Mon 28 Dec 2026, Pakistan time.
  ['EARLYBIRD20', {
    rate: 0.2,
    eventIds: ['shaam-e-jazba-mehak-ali-karachi-2027', 'shaam-e-jazba-mehak-ali-islamabad-2027', 'shaam-e-jazba-mehak-ali-lahore-2027'],
    startsAt: '2026-12-18T00:00:00+05:00',
    endsAt: '2026-12-29T00:00:00+05:00',
  }],
  // NEWYEAR27, the New Year offer: 30% off every package of Shaam-e-Jazba:
  // Mehak Ali Live in all 3 cities, from now until the end of Fri 1 Jan 2027,
  // Pakistan time.
  ['NEWYEAR27', {
    rate: 0.3,
    eventIds: ['shaam-e-jazba-mehak-ali-karachi-2027', 'shaam-e-jazba-mehak-ali-islamabad-2027', 'shaam-e-jazba-mehak-ali-lahore-2027'],
    endsAt: '2027-01-02T00:00:00+05:00',
  }],
]);

/** Events where only codes made for them work: the site-wide codes above
 *  (EVENT18, HAMILTON18) give nothing here. Must stay identical to
 *  OWN_CODES_ONLY in src/types.ts. */
export const OWN_CODES_ONLY = ['tyot-ten-years-of-toshi-karachi-2026'];

// Timed sales on the listed events, from startsAt until (not including)
// endsAt. A package is charged the organiser's offer price when the post lists
// one (offerPrice), otherwise `rate` comes off. Outside the window the regular
// price applies even if the post still shows the offer. Must stay identical
// to SALES in src/types.ts.
export const SALES: { rate: number; eventIds: string[]; startsAt: string; endsAt: string }[] = [
  // Aa – Tenu Moaj Karawan Live, Lahore (wp-700): 25% off for 48 hours,
  // Sat 31 Oct 00:00 to Sun 1 Nov 2026 11:59 PM Pakistan time. The post's
  // offer prices apply (Student Group is PKR 8,500 → 7,200).
  { rate: 0.25, eventIds: ['wp-700'], startsAt: '2026-10-31T00:00:00+05:00', endsAt: '2026-11-02T00:00:00+05:00' },
];

/** The share the event's running sale takes off a package (0 when none).
 *  Same as saleRate() in src/types.ts. */
export function saleRate(eventId: string, tier: { price: number; offerPrice?: number }, now = Date.now()): number {
  const sale = SALES.find(
    (s) => s.eventIds.includes(eventId) && Date.parse(s.startsAt) <= now && now < Date.parse(s.endsAt),
  );
  if (!sale) return 0;
  const offer = tier.offerPrice;
  if (offer && offer > 0 && offer < tier.price) return 1 - offer / tier.price;
  return sale.rate;
}

/** Only VIP packages (vip, vip-group) come with a seat — every other ticket
 *  is standing. Same rule as isSeatedTier() in src/types.ts. */
export function isSeatedTier(tier: string): boolean {
  return /(^|-)vip(-|$)/.test(tier.toLowerCase());
}

/** The discount a code gives on an event's package (0.18 = 18%), or 0 when
 *  the code is unknown or doesn't cover that event or package. A pkrOff code
 *  becomes the share those rupees are of the package's price (USD). Same as
 *  promoRate() in src/types.ts. */
export function promoRate(code: string, eventId: string, tier: string, price = 0, now = Date.now(), startNow = now): number {
  const promo = PROMO_CODES.get(code.trim().toUpperCase());
  if (!promo) return 0;
  if (promo.eventIds ? !promo.eventIds.includes(eventId) : OWN_CODES_ONLY.includes(eventId)) return 0;
  // Outside the code's dates (an early-bird offer before it starts or after
  // it ends). Easypaisa orders get an hour's grace at the end (`now` set
  // back), never an hour less at the start (`startNow`, the real time).
  if ((promo.startsAt && startNow < Date.parse(promo.startsAt)) || (promo.endsAt && now >= Date.parse(promo.endsAt))) return 0;
  if (promo.tiers && !promo.tiers.includes(tier)) return 0;
  const pkrOff = promo.pkrOffByTier ? promo.pkrOffByTier[tier] || 0 : promo.pkrOff || 0;
  if (promo.pkrOffByTier || promo.pkrOff) return pkrOff && price > 0 ? Math.min(1, pkrOff / USD_RATES.PKR / price) : 0;
  return promo.rate;
}

/** What comes off an order: the event's sale or the promo code, whichever is
 *  bigger. They never add up. Same rule as orderDiscount() in src/types.ts.
 *  `code` is the promo only when it set the price. */
export function orderDiscountRate(
  promoCode: string,
  eventId: string,
  tier: string,
  pricing: { price: number; offerPrice?: number },
  now = Date.now(),
  stored: DbPromo | null = null,
  startNow = now,
): { rate: number; code: string; sale: number } {
  const sale = saleRate(eventId, pricing, now);
  let codeRate = promoRate(promoCode, eventId, tier, pricing.price, now, startNow);
  // A code from the event's edit page or an organiser's own (checked against
  // the database beforehand).
  if (!codeRate && stored) codeRate = storedPromoRate(stored, tier, pricing.price);
  return codeRate > sale ? { rate: codeRate, code: promoCode, sale: 0 } : { rate: sale, code: '', sale };
}

export class PaymentError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Derive the site origin from request headers — never trust a client-supplied value. */
export function getOrigin(req: any): string {
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'jazbatickets.com';
  const forwardedProto = req.headers['x-forwarded-proto'];
  const isLocal = String(host).startsWith('localhost') || String(host).startsWith('127.0.0.1');
  const proto = forwardedProto || (isLocal ? 'http' : 'https');
  return `${proto}://${host}`;
}

/** Verify a Firebase ID token and return the signed-in user. */
export async function verifyFirebaseUser(idToken: string): Promise<{ uid: string; email: string }> {
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE.apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    },
  );
  const data: any = await res.json().catch(() => ({}));
  const user = data?.users?.[0];
  if (!res.ok || !user?.localId) {
    throw new PaymentError('You must be signed in to pay. Please log in and try again.', 401);
  }
  return { uid: user.localId, email: user.email || '' };
}

/** Unwrap a Firestore REST value ({stringValue}/{integerValue}/...) to plain JS. */
function fsValue(v: any): any {
  if (v == null || typeof v !== 'object') return undefined;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  // Lists, e.g. the event's ticket types (ticketOptions). Without this every
  // event with its own ticket types fell back to General/VIP/Elite and its
  // packages were refused at checkout.
  if ('arrayValue' in v) return (v.arrayValue?.values || []).map(fsValue);
  if ('mapValue' in v) {
    const out: Record<string, any> = {};
    const fields = v.mapValue?.fields || {};
    for (const k of Object.keys(fields)) out[k] = fsValue(fields[k]);
    return out;
  }
  return undefined;
}

/** What the e-ticket prints about the event. */
export interface EventDetails {
  date: string;
  time: string;
  venue: string;
  image: string;
  category: string;
}

interface EventPricing {
  title: string;
  /** The event page on this site — where Stripe's "back" link returns to. */
  path: string;
  /** Ticket packages on sale, keyed by tier id. */
  tiers: Record<string, { price: number; name: string; offerPrice?: number; groupSize?: number; capacity?: number; salesEnd?: string }>;
  details: EventDetails;
  /** Buyers choose their seats (see seating.ts). */
  seating?: boolean;
  /** Tickets available in total (site events only); 0 = not limited. */
  capacity?: number;
  /** The organiser's account id (site events made by an organiser). */
  organizerId?: string;
  /** The currency the event was priced in. 'GBP': charged in GBP to everyone. */
  priceCurrency?: string;
  /** The name the event is presented under (for checkout's consent wording). */
  organizerName?: string;
}

/** Date line for a ticket, e.g. "15 November 2026". */
function dateLabel(fullDate: unknown, date: unknown, year: unknown): string {
  const full = typeof fullDate === 'string' ? fullDate.trim() : '';
  if (full) return full;
  return [date, year].filter((v) => typeof v === 'string' && v.trim()).join(' ');
}

/** Ticket details for an event from WordPress (also used for orders whose
 *  checkout started before event details were stored on the session). */
export function wordPressEventDetails(event: {
  fullDate?: string; date?: string; year?: string; time?: string; location?: string; image?: string; category?: string;
}): EventDetails {
  return {
    date: dateLabel(event.fullDate, event.date, event.year),
    time: event.time || '',
    venue: event.location || '',
    image: event.image || '',
    category: event.category || '',
  };
}

const DEFAULT_TIER_NAMES: Record<string, string> = { general: 'General admission', vip: 'VIP', elite: 'Elite' };

/** Under this a saved ticket price (USD) is a mistake, not a price: e.g. a
 *  USD price saved as rupees, Rs 11 for a PKR 2,999 ticket. Same as
 *  MIN_TICKET_USD in src/seedLiveEvents.ts. */
const MIN_TICKET_USD = 0.5;

/** Ticket prices (USD) of events defined in code: charged instead of a saved
 *  price under MIN_TICKET_USD. Must match ticketOptions in
 *  src/seedLiveEvents.ts (the site shows the same, see fixedPrice() there);
 *  the events in codeEvents.ts are read from there. */
const CODE_TICKET_PRICES: Record<string, Record<string, number>> = {
  'tyot-ten-years-of-toshi-karachi-2026': {
    'standard-girls': 2999 / 280,
    'duo-couple': 4999 / 280,
    'group-of-3': 9999 / 280,
    'vip-girl-balcony': 7999 / 280,
    'vip-duo-balcony': 14999 / 280,
  },
  ...Object.fromEntries(
    CODE_EVENTS.map((e) => [e.id, Object.fromEntries((e.ticketOptions || []).map((o) => [o.id, o.price]))]),
  ),
};

/** Pricing for an event from jazbaentertainment.com, read live from WordPress
 *  through the same mapper that builds the public listing. */
async function fetchWordPressEventPricing(eventId: string): Promise<EventPricing> {
  const event = await fetchWordPressEvent(eventId).catch((err) => {
    console.error('WordPress event lookup failed:', err?.message || err);
    throw new PaymentError('We could not load this event right now. Please try again in a moment.', 502);
  });
  if (!event) throw new PaymentError('This event could not be found.', 404);
  if (event.externalTicketUrl) throw new PaymentError('Tickets for this event are sold by our partner — use the booking link on the event page.');
  if (isWordPressEventOver(event)) throw new PaymentError('This event has ended.');

  const tiers: EventPricing['tiers'] = {};
  for (const option of event.ticketOptions || []) {
    if (option.price > 0) {
      tiers[option.id] = {
        price: option.price,
        name: option.name,
        ...(option.offerPrice ? { offerPrice: option.offerPrice } : {}),
      };
    }
  }
  if (Object.keys(tiers).length === 0) throw new PaymentError('Tickets for this event are not on sale yet.');
  return {
    title: event.title,
    path: `/events/${encodeURIComponent(event.slug || eventId)}`,
    tiers,
    details: wordPressEventDetails(event),
  };
}

/** Fetch a published event's pricing straight from Firestore, reading as the
 *  verified buyer (their ID token) so security rules see a signed-in user. */
export async function fetchEventPricing(eventId: string, idToken: string): Promise<EventPricing> {
  if (eventId.startsWith(WP_EVENT_PREFIX)) return fetchWordPressEventPricing(eventId);

  const url =
    `https://firestore.googleapis.com/v1/projects/${FIREBASE.projectId}` +
    `/databases/${FIREBASE.databaseId}/documents/events/${encodeURIComponent(eventId)}` +
    `?key=${FIREBASE.apiKey}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${idToken}` } });
  if (!res.ok) throw new PaymentError('This event could not be found.', 404);
  const doc: any = await res.json();
  const f = doc?.fields || {};

  if (fsValue(f.status) !== 'published') {
    throw new PaymentError('This event is not on sale.', 400);
  }

  const basePrice = Number(fsValue(f.price)) || 0;
  const tp = fsValue(f.tierPrices) || {};
  // Same tier availability logic as getAvailableTiers() in src/types.ts:
  // the event's own ticket types when it has them, else General/VIP/Elite.
  const tiers: EventPricing['tiers'] = {};
  const options: any[] = Array.isArray(fsValue(f.ticketOptions)) ? fsValue(f.ticketOptions) : [];
  if (options.length) {
    for (const o of options) {
      if (!o || typeof o.id !== 'string' || !/^[a-z0-9-]{1,64}$/.test(o.id) || !(Number(o.price) > 0)) continue;
      const saved = Number(o.price);
      const fallback = saved < MIN_TICKET_USD ? CODE_TICKET_PRICES[eventId]?.[o.id] : undefined;
      tiers[o.id] = {
        price: fallback || saved,
        name: String(o.name || o.id).slice(0, 80),
        ...(Number(o.offerPrice) > 0 ? { offerPrice: Number(o.offerPrice) } : {}),
        groupSize: Math.max(1, Math.floor(Number(o.groupSize) || 1)),
        capacity: Math.max(0, Math.floor(Number(o.capacity) || 0)),
        // Includes the event's closing in code (SALES_CLOSED in codeEvents.ts).
        salesEnd: packageSalesEnd(eventId, typeof o.salesEnd === 'string' ? o.salesEnd : ''),
      };
    }
  } else {
    const general = Number(tp.general) || basePrice;
    const salesEnd = packageSalesEnd(eventId);
    if (general > 0) tiers.general = { price: general, name: DEFAULT_TIER_NAMES.general, salesEnd };
    if (Number(tp.vip) > 0) tiers.vip = { price: Number(tp.vip), name: DEFAULT_TIER_NAMES.vip, salesEnd };
    if (Number(tp.elite) > 0) tiers.elite = { price: Number(tp.elite), name: DEFAULT_TIER_NAMES.elite, salesEnd };
  }

  // The page redirects an id link to its readable /events/<slug> URL.
  return {
    seating: fsValue(f.seating) === true,
    capacity: Math.max(0, Math.floor(Number(fsValue(f.capacity)) || 0)),
    organizerId: String(fsValue(f.organizerId) || ''),
    priceCurrency: String(fsValue(f.priceCurrency) || ''),
    organizerName: String(fsValue(f.organizerName) || '').slice(0, 120),
    title: fsValue(f.title) || 'Event',
    path: `/events/${encodeURIComponent(eventId)}`,
    tiers,
    details: {
      date: dateLabel(fsValue(f.fullDate), fsValue(f.date), fsValue(f.year)),
      time: String(fsValue(f.time) || ''),
      // Events saved from the admin editor keep venue and city, not one
      // location line (same fallback as normalizeEvent() on the site).
      venue: String(fsValue(f.location) || [fsValue(f.venue), fsValue(f.city)].filter(Boolean).join(', ')),
      image: String(fsValue(f.image) || ''),
      category: String(fsValue(f.category) || ''),
    },
  };
}

export interface PricedOrder {
  event: EventPricing;
  selected: EventPricing['tiers'][string];
  discount: { rate: number; code: string; sale: number };
  amountUsd: number;
  /** The database code behind the discount, if any. */
  stored: DbPromo | null;
  /** Tickets left in the whole event (null: no limit, or not checked). */
  eventLeft: number | null;
}

/** Everything the server checks before taking money for an order: the
 *  ticket type exists and is still on sale, there are enough tickets left
 *  (in total and of that type), and the promo code — written in the code or
 *  an organiser's own — really applies. Used by card and Easypaisa orders. */
export async function priceOrder(input: {
  eventId: string;
  tier: string;
  quantity: number;
  promoCode: string;
  idToken: string;
  now?: number;
}): Promise<PricedOrder> {
  const now = input.now ?? Date.now();
  const event = await fetchEventPricing(input.eventId, input.idToken);
  const selected = Object.prototype.hasOwnProperty.call(event.tiers, input.tier) ? event.tiers[input.tier] : undefined;
  if (!selected) throw new PaymentError('That ticket package is not available for this event.');
  // A package priced under $0.50 (about PKR 140) is a pricing mistake (e.g. a
  // USD price saved as rupees): never sell it at that price.
  if (selected.price < MIN_TICKET_USD) {
    console.error(`Refusing checkout: ${input.eventId}/${input.tier} is priced at $${selected.price}.`);
    throw new PaymentError(`${selected.name} tickets aren't on sale right now. Please try again shortly.`, 409);
  }
  if (salesHaveEnded(selected.salesEnd, now)) throw new PaymentError(`Sales for ${selected.name} tickets have ended.`, 409);

  let eventLeft: number | null = null;
  const limited = !!event.capacity || Object.values(event.tiers).some((t) => (t.capacity || 0) > 0);
  if (limited && !input.eventId.startsWith(WP_EVENT_PREFIX)) {
    const avail = await availabilityForCheckout(input.eventId);
    eventLeft = avail ? avail.left : null;
    const left = avail ? (avail.tiers[input.tier]?.left ?? avail.left) : null;
    if (left !== null && input.quantity > left) {
      throw new PaymentError(
        left <= 0
          ? `Sorry — ${selected.name} tickets are sold out.`
          : `Only ${left} ${selected.name} ticket${left === 1 ? '' : 's'} left — please choose fewer.`,
        409,
      );
    }
  }

  let stored: DbPromo | null = null;
  let rejected = '';
  if (input.promoCode && !PROMO_CODES.has(input.promoCode)) {
    try {
      const sa = serviceAccountFromEnv(process.env);
      if (sa || process.env.FIRESTORE_EMULATOR_HOST) {
        const check = await lookupStoredPromo(sa, input.promoCode, input.eventId, event.organizerId || '', now, Math.max(now, Date.now()));
        if (check.ok === true) stored = (check as { ok: true; promo: DbPromo }).promo;
        else rejected = (check as { reason: string }).reason;
      }
    } catch (err: any) {
      console.error('Promo code lookup failed:', err?.message || err);
    }
  }
  // A code the buyer applied that no longer works (used up, expired,
  // paused) is explained, never silently charged at full price.
  if (rejected) throw new PaymentError(`${rejected} Remove the code to pay the full price.`, 409);
  if (stored) {
    const problem = promoQuantityProblem(stored, input.quantity);
    if (problem) throw new PaymentError(problem, 409);
  }
  const discount = orderDiscountRate(input.promoCode, input.eventId, input.tier, selected, now, stored, Math.max(now, Date.now()));
  const amountUsd = computeTotalUsd(selected.price, input.quantity, discount.rate);
  return { event, selected, discount, amountUsd, stored, eventLeft };
}

/** Several ticket types in one order: each is checked and priced on its own,
 *  then together against the event's capacity and the code's own limits. */
export async function priceLines(input: {
  eventId: string;
  lines: { tier: string; quantity: number }[];
  promoCode: string;
  idToken: string;
}): Promise<PricedOrder[]> {
  const priced: PricedOrder[] = [];
  for (const l of input.lines) {
    priced.push(await priceOrder({ eventId: input.eventId, tier: l.tier, quantity: l.quantity, promoCode: input.promoCode, idToken: input.idToken }));
  }
  checkLinesTogether(input.lines, priced);
  return priced;
}

export function checkLinesTogether(lines: { quantity: number }[], priced: Pick<PricedOrder, 'eventLeft' | 'stored' | 'discount'>[]): void {
  const total = lines.reduce((n, l) => n + l.quantity, 0);
  const left = priced[0].eventLeft;
  if (left !== null && total > left) {
    throw new PaymentError(`Only ${left} ticket${left === 1 ? '' : 's'} left for this event — please choose fewer.`, 409);
  }
  const stored = priced[0].stored;
  if (stored) {
    const discounted = lines.reduce((n, l, i) => n + (priced[i].discount.code ? l.quantity : 0), 0);
    const problem = promoQuantityProblem(stored, discounted);
    if (problem) throw new PaymentError(problem, 409);
  }
}

/** Where a buyer's ticket goes. A guest has no account email to fall back
 *  on, so theirs has to be a real address. */
export function ticketEmailFor(user: { uid: string; email: string }, typed: string): string {
  if (EMAIL_RE.test(typed)) return typed;
  if (isGuestUid(user.uid) || !user.email) throw new PaymentError('Please enter a valid email address. Your tickets are sent there.');
  return user.email;
}

/** Compute the USD total exactly like the checkout page displays it —
 *  must stay identical to computeOrderTotals() in src/types.ts. No rounding
 *  in USD: prices converted from PKR/GBP only come out exact in the buyer's
 *  currency, and toChargeAmount() rounds once, at the end. */
export function computeTotalUsd(tierPrice: number, quantity: number, discountRate: number): number {
  const subtotal = tierPrice * quantity;
  const discount = subtotal * discountRate;
  return subtotal - discount;
}

/** Convert a USD order total to the smallest unit of the charge currency. */
export function toChargeAmount(amountUsd: number, currency: string): number {
  if (currency === 'PKR') {
    // PKR totals are shown rounded to the rupee; charge exactly that.
    return Math.round(amountUsd * USD_RATES.PKR) * 100;
  }
  return Math.round(amountUsd * USD_RATES[currency] * 100);
}

export interface CreateCheckoutSessionBody {
  eventId?: unknown;
  tier?: unknown;
  quantity?: unknown;
  promoCode?: unknown;
  currency?: unknown;
  idToken?: unknown;
  fullName?: unknown;
  /** The email typed at checkout — where the e-ticket is sent. */
  email?: unknown;
  /** The buyer ticked "I accept the terms and refund policy". */
  acceptedTerms?: unknown;
  /** Optional marketing consent for the event's organiser (see consent.ts). */
  marketing?: unknown;
  /** The tracking link the buyer came through (?ref=…), see insights.ts. */
  ref?: unknown;
  /** Seat ids, for an event with a seating layout. */
  seats?: unknown;
  /** Several ticket types: [{ tier, quantity }]. Replaces tier and quantity. */
  lines?: unknown;
}

/** The seat ids an order asks for ([] when it names none). */
export function seatIds(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  if (v.length > MAX_ORDER_PLACES || v.some((s) => typeof s !== 'string' || !/^[a-z]{1,2}\d{1,3}(\.\d{1,4}){1,2}$|^[a-z]{1,2}\d{1,3}\.\*$/.test(s))) {
    throw new PaymentError('Please choose your seats again.');
  }
  return v as string[];
}

/** The server's database account: a seated order can't go through without
 *  it, or the same seat could be sold twice. */
export function seatingAccount(): ServiceAccount | null {
  const sa = serviceAccountFromEnv(process.env);
  if (!sa && !process.env.FIRESTORE_EMULATOR_HOST) throw new PaymentError('Seats can’t be booked right now. Please try again shortly.', 503);
  return sa;
}

/** Close a Stripe payment page so it can't be paid any more. */
export async function expireStripeSession(secretKey: string, sessionId: string): Promise<'closed' | 'paid'> {
  const stripe = new Stripe(secretKey);
  try {
    await stripe.checkout.sessions.expire(sessionId);
    return 'closed';
  } catch {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    return session.status === 'expired' ? 'closed' : 'paid';
  }
}

/** Stripe metadata values are capped at 500 characters. */
const meta = (value: string) => (value.length > 500 ? '' : value);

/** Create a Stripe-hosted Checkout Session — the buyer pays on Stripe's own
 *  page, entirely outside this site, then is redirected back to /checkout/success. */
export async function createCheckoutSession(
  secretKey: string,
  body: CreateCheckoutSessionBody,
  origin: string,
): Promise<{ url: string }> {
  const eventId = typeof body.eventId === 'string' ? body.eventId : '';
  const asked = Array.isArray(body.lines) && body.lines.length ? readLines(body.lines) : null;
  if (Array.isArray(body.lines) && body.lines.length && !asked) throw new PaymentError('Please choose up to 10 tickets.');
  const tier = asked ? asked[0].tier : typeof body.tier === 'string' ? body.tier : '';
  const quantity = asked ? asked[0].quantity : Number(body.quantity);
  const promoCode = typeof body.promoCode === 'string' ? body.promoCode.trim().toUpperCase() : '';
  const currency = typeof body.currency === 'string' ? body.currency.toUpperCase() : '';
  const idToken = typeof body.idToken === 'string' ? body.idToken : '';
  const fullName = typeof body.fullName === 'string' ? body.fullName.trim().slice(0, 200) : '';
  const typedEmail = typeof body.email === 'string' ? body.email.trim().slice(0, 200) : '';

  if (!eventId || !/^[a-zA-Z0-9_-]{1,128}$/.test(eventId)) throw new PaymentError('Invalid event.');
  if (!/^[a-z0-9-]{1,64}$/.test(tier)) throw new PaymentError('Invalid ticket type.');
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) throw new PaymentError('Invalid ticket quantity.');
  if (!(currency in USD_RATES)) throw new PaymentError('Unsupported currency.');
  if (!idToken) throw new PaymentError('You must be signed in to pay. Please log in and try again.', 401);
  if (body.acceptedTerms !== true) throw new PaymentError('Please confirm you accept the terms and refund policy.');

  const user = await verifyFirebaseUser(idToken);
  const wanted = asked || [{ tier, quantity }];
  const priced = await priceLines({ eventId, lines: wanted, promoCode, idToken });
  const { event, selected, discount } = priced[0];
  if (event.seating && priced.length > 1) throw new PaymentError('This event has numbered seats: please book one ticket type at a time.');
  const amountUsd = priced.reduce((n, p) => n + p.amountUsd, 0);
  const promoApplied = priced.some((p) => p.discount.code !== '');
  const salePercent = discount.sale ? `${Math.round(discount.sale * 100)}%` : '';
  if (amountUsd === 0 && promoApplied) throw new PaymentError('Your code covers the whole price — choose “Get free tickets” instead.');
  if (amountUsd <= 0 || amountUsd > 10000) throw new PaymentError('Invalid payment amount.');
  // An event priced in pounds is charged in pounds, whatever the page sent:
  // a £10 ticket costs exactly £10.
  const chargeCurrency = event.priceCurrency === 'GBP' ? 'GBP' : currency;
  const lines: OrderLine[] = priced.map((p, i) => ({
    tier: wanted[i].tier,
    tierName: p.selected.name,
    quantity: wanted[i].quantity,
    amountUsd: p.amountUsd,
    amountMinor: toChargeAmount(p.amountUsd, chargeCurrency),
    promo: p.discount.code !== '',
  }));
  if (lines.reduce((n, l) => n + l.amountMinor, 0) < MIN_CHARGE_MINOR[chargeCurrency]) {
    throw new PaymentError('After the discount the total is below the smallest card payment we can take. Add a ticket or use a different code.');
  }
  const consent = readConsent(body.marketing, event.organizerId || '', event.organizerName || '');

  // The e-ticket goes to the email typed at checkout (it starts out as the
  // login email); the login email gets a copy when the two differ.
  const ticketEmail = ticketEmailFor(user, typedEmail);

  // A stable, human-readable order number, later reused as the Firestore
  // booking doc id — so a refreshed success page overwrites the same
  // document instead of creating a duplicate booking.
  const orderId = newOrderId('TT');
  const tierLabel = selected.name;

  // With a seating layout the buyer's own seats are kept for them until a
  // little after Stripe's payment page closes.
  let assigned: SeatAssignment | null = null;
  const seatSa = event.seating ? seatingAccount() : null;
  if (event.seating) {
    const keep = await closeOldCheckouts(seatSa, eventId, user.uid, (id) => expireStripeSession(secretKey, id));
    assigned = await takeSeats(seatSa, eventId, {
      id: orderId, status: 'held', tier, quantity, groupSize: selected.groupSize, seats: seatIds(body.seats),
      uid: user.uid, name: fullName, minutes: CARD_HOLD_MINUTES, keep,
    });
  }
  // Without a layout only VIP tickets are seated; everything else is
  // standing, so no seat.
  const seat = assigned ? assigned.label : event.seating ? '' : isSeatedTier(tier)
    ? `${String.fromCharCode(65 + Math.floor(Math.random() * 10))}-${Math.floor(1 + Math.random() * 24)}`
    : '';
  const stripe = new Stripe(secretKey);
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    ...(assigned ? { expires_at: Math.floor(Date.now() / 1000) + CARD_SESSION_MINUTES * 60 } : {}),
    payment_method_types: ['card'],
    line_items: lines.map((l) => ({
      quantity: 1,
      price_data: {
        currency: chargeCurrency.toLowerCase(),
        unit_amount: l.amountMinor,
        product_data: {
          name: `${event.title} — ${l.tierName} × ${l.quantity}`,
          description: `${assigned ? `${assigned.label} — ` : ''}Jazba Tickets order${l.promo ? ' — promo applied' : salePercent ? ` — ${salePercent} off sale` : ''}`,
        },
      },
    })),
    customer_email: ticketEmail || undefined,
    success_url: `${origin}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}${event.path}`,
    metadata: {
      order_id: orderId,
      event_id: eventId,
      tier,
      tier_name: tierLabel,
      quantity: String(quantity),
      promo: promoApplied ? promoCode : '',
      sale: salePercent,
      amount_usd: lines[0].amountUsd.toFixed(2),
      ...(lines.length > 1 ? { amount_minor: String(lines[0].amountMinor), promo_first: lines[0].promo ? '1' : '0', ...linesToMetadata(lines.slice(1)) } : {}),
      buyer_uid: user.uid,
      buyer_email: user.email,
      buyer_name: fullName,
      ticket_email: ticketEmail,
      seat: meta(seat),
      ...(assigned ? { seats: assigned.seats.map((s) => s.id).join(',') } : {}),
      // Printed on the e-ticket emailed once the payment goes through.
      event_title: meta(event.title),
      event_date: meta(event.details.date),
      event_time: meta(event.details.time),
      event_venue: meta(event.details.venue),
      event_image: meta(event.details.image),
      event_category: meta(event.details.category),
      terms_accepted_at: new Date().toISOString(),
      ref: cleanRef(body.ref),
      ...consentToMetadata(consent),
    },
  }).catch(async (err) => {
    if (assigned) await releaseSeats(seatSa, eventId, orderId).catch(() => undefined);
    throw err;
  });
  if (assigned) {
    try {
      await noteStripeSession(seatSa, eventId, orderId, session.id);
    } catch (err) {
      // Never leave a payable page for seats that may go to someone else.
      await stripe.checkout.sessions.expire(session.id).catch(() => undefined);
      await releaseSeats(seatSa, eventId, orderId).catch(() => undefined);
      throw err;
    }
  }

  if (!session.url) throw new PaymentError('Stripe did not return a checkout URL.', 500);
  return { url: session.url };
}

export interface VerifiedCheckoutSession {
  paid: boolean;
  orderId: string;
  eventId: string;
  tier: string;
  tierName: string;
  quantity: number;
  seat: string;
  /** Seat ids, for an event with a seating layout. */
  seatIds: string[];
  /** Those seats once confirmed: on the order, and one label per ticket. */
  assigned?: SeatAssignment;
  /** Seats that had gone to someone else when this payment arrived. */
  seatProblem?: string;
  buyerUid: string;
  /** The login email of the account that paid. */
  buyerEmail: string;
  /** Where the e-ticket goes — the email typed at checkout. */
  ticketEmail: string;
  buyerName: string;
  amountUsd: number;
  promoApplied: boolean;
  /** An order with several ticket types: what this one cost, and the rest. */
  amountMinor?: number;
  extraLines?: OrderLine[];
}

/** Order details from a Checkout Session's metadata. */
export function readCheckoutSession(session: Stripe.Checkout.Session): VerifiedCheckoutSession {
  const m = session.metadata || {};
  const tier = /^[a-z0-9-]{1,64}$/.test(m.tier || '') ? m.tier : 'general';
  const buyerEmail = m.buyer_email || session.customer_details?.email || '';
  const extraLines = linesFromMetadata(m);
  return {
    paid: session.payment_status === 'paid',
    orderId: m.order_id || session.id,
    eventId: m.event_id || '',
    tier,
    tierName: m.tier_name || DEFAULT_TIER_NAMES[tier] || tier,
    quantity: Number(m.quantity) || 1,
    seat: m.seats || isSeatedTier(tier) ? m.seat || '' : '',
    seatIds: m.seats ? m.seats.split(',') : [],
    buyerUid: m.buyer_uid || '',
    buyerEmail,
    ticketEmail: m.ticket_email || buyerEmail,
    buyerName: m.buyer_name || '',
    amountUsd: Number(m.amount_usd) || 0,
    promoApplied: extraLines.length ? m.promo_first === '1' : !!m.promo,
    ...(extraLines.length ? { extraLines, amountMinor: Number(m.amount_minor) || 0 } : {}),
  };
}

/** Re-verify a Checkout Session with Stripe (server-to-server) — the success
 *  page never trusts the redirect alone. The payment is expanded so the
 *  order emails can record on it that they were sent. */
export async function retrieveCheckoutSession(
  secretKey: string,
  sessionId: string,
): Promise<{ stripe: Stripe; session: Stripe.Checkout.Session; order: VerifiedCheckoutSession }> {
  if (!sessionId || !/^cs_[a-zA-Z0-9_]+$/.test(sessionId)) {
    throw new PaymentError('Invalid checkout session.');
  }
  const stripe = new Stripe(secretKey);
  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent'] });
  return { stripe, session, order: readCheckoutSession(session) };
}
