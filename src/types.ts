// Events whose sales are stopped in code (shared with the payment server).
import { packageSalesEnd } from '../api/_lib/codeEvents';

// ---- Admin-managed page-content structures (single event page) ----
export interface AgendaEntry {
  time: string;
  title: string;
  desc: string;
}

export interface LineupEntry {
  name: string;
  role: string;
  avatar: string;
  bio: string;
}

export interface EventReview {
  name: string;
  avatar?: string;
  rating: number; // 1..5
  date: string;
  text: string;
}

export interface EventFaq {
  question: string;
  answer: string;
}

export interface VenueInfo {
  mapUrl?: string; // Google Maps embed URL or a plain venue address
  transport?: string[]; // one line per bullet
  parking?: string[]; // one line per bullet
  /** Access information, one line each (step-free entry, wheelchair spaces…). */
  access?: string[];
}

// Per-package pricing — a package is only offered when its price is set (> 0)
export interface TierPrices {
  general?: number;
  vip?: number;
  elite?: number;
}

/** A ticket package id: "general" | "vip" | "elite" for admin-created events,
 *  or the event's own package ids (e.g. "meet-greet") when it has ticketOptions. */
export type TicketTier = string;

/** A purchasable package defined on the event itself — used by events from
 *  jazbaentertainment.com. When present it replaces general/vip/elite. */
export interface TicketOption {
  id: string;
  name: string;
  note?: string;
  price: number; // USD, like every stored price
  /** Sale price the organiser lists beside the struck-through regular one
   *  (USD). Only charged while a sale in SALES is running. */
  offerPrice?: number;
  /** Group package: people admitted on one ticket, e.g. 4. */
  groupSize?: number;
  /** How many of this type are for sale (0 / missing = no own limit). */
  capacity?: number;
  /** When this type stops selling (ISO time). */
  salesEnd?: string;
}

/** A price listed for information only (booked by enquiry or on a partner site). */
export interface PriceLine {
  name: string;
  note?: string;
  price: string; // as written by the organiser, e.g. "PKR 2,200 each"
  /** The organiser's sale price, e.g. "PKR 1,650 each" (shown only during a sale). */
  offer?: string;
}

// ---- Rich event content (the full body of a jazbaentertainment.com post) ----
// Parsed into plain data on the server — never raw HTML — so a post can't
// inject markup or scripts into the page.

/** A run of text, optionally bold/italic and/or a link. A link starting
 *  with "/" is a page on this site; others are http(s), mailto: or tel:. */
export interface TextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  href?: string;
}

export interface ContentPackage {
  name: string;
  badge?: string;
  price?: string;
  points: string[];
  featured?: boolean;
}

export type ContentBlock =
  | { type: 'paragraph'; runs: TextRun[] }
  | { type: 'subheading'; text: string }
  /** facts: every item is "Label: value" — shown as a checklist grid. */
  | { type: 'list'; items: TextRun[][]; facts?: boolean }
  | { type: 'table'; head: string[]; rows: string[][] }
  | { type: 'image'; src: string; alt: string; caption?: string }
  | { type: 'partners'; items: { name: string; role: string; logo: string }[] }
  | { type: 'packages'; lead?: string; items: ContentPackage[]; note?: string; action?: { label: string; href: string } }
  | { type: 'link'; label: string; href: string }
  /** Where the post shows its performers — the line-up cards render here. */
  | { type: 'lineup' }
  /** Where the post shows its ticket block — dates/venues and group packages render after this section. */
  | { type: 'tickets' };

export interface ContentSection {
  heading?: string;
  eyebrow?: string;
  blocks: ContentBlock[];
}

/** One date/city of a multi-show listing. */
export interface EventShow {
  name: string;
  when: string;
  details: string[];
  prices: PriceLine[];
  ticketUrl?: string;
}

export const DEFAULT_TIER_META: Record<'general' | 'vip' | 'elite', { name: string; note: string }> = {
  general: { name: 'General admission', note: 'Standard entry, unreserved seating' },
  vip: { name: 'VIP', note: 'Reserved seating and priority entry' },
  elite: { name: 'Elite', note: 'Front rows, lounge access and artist meet' },
};

/** Only VIP packages (vip, vip-group) come with a seat — every other ticket
 *  is standing. Same rule as isSeatedTier() in api/_lib/stripePayment.ts. */
export function isSeatedTier(tier?: string): boolean {
  return /(^|-)vip(-|$)/.test(String(tier || '').toLowerCase());
}

/** The seat to show on a ticket, or '' for a standing ticket. Online orders
 *  only keep a seat on VIP packages (older standing orders were given a
 *  random one by mistake); a seat typed in by an admin is always shown. */
export function ticketSeat(b: { seat?: string; seats?: unknown[]; tier?: string; ticketType?: string; source?: string }): string {
  const seat = (b.seat || '').trim();
  if (!seat) return '';
  // Chosen on the event's seating plan: always real.
  return b.source === 'admin' || !!b.seats?.length || isSeatedTier(b.tier || b.ticketType) ? seat : '';
}

/** A seat as shown on its own: "A-12" (the older style) needs "Row" in
 *  front; one from a seating plan ("Silver · Row B 4–5") says it itself. */
export const seatText = (seat: string): string => (/^[A-Z]-\d+$/.test(seat) ? `Row ${seat}` : seat);

/** People one admission pass lets in: 4 on a "Group of 4" package, else 1.
 *  The event's package says so (its name, e.g. "Standard Group", often
 *  doesn't); "Group of N" in the package name is the fallback. */
export function peoplePerPass(
  b: { tier?: string; ticketType?: string; tierName?: string } | null | undefined,
  event?: { ticketOptions?: TicketOption[] } | null,
): number {
  const tier = b?.tier || b?.ticketType || '';
  const size = tier ? Number(event?.ticketOptions?.find((o) => o.id === tier)?.groupSize) : 0;
  if (size > 1) return Math.min(100, Math.floor(size));
  const named = Number((b?.tierName || '').match(/\bgroups?\s+of\s+(\d{1,3})\b/i)?.[1]);
  return named > 1 ? named : 1;
}

/** A pass's door check-in in people. `perPass` is peoplePerPass() for its
 *  order; a number saved on the pass at its first check-in wins. A pass
 *  marked 'scanned' is used up, however it got there. */
export function passPeople(
  pass: { status: string; people?: number; peopleIn?: number },
  perPass: number,
): { total: number; inside: number; left: number } {
  const total = Math.max(1, Math.floor(Number(pass.people) || perPass || 1));
  if (pass.status === 'cancelled') return { total, inside: 0, left: 0 };
  if (pass.status === 'scanned') return { total, inside: total, left: 0 };
  const inside = Math.min(total, Math.max(0, Math.floor(Number(pass.peopleIn) || 0)));
  return { total, inside, left: total - inside };
}

/** Display name for a booked tier: the event's own package name, else the
 *  default label for general/vip/elite. */
export function tierDisplayName(tier: string, event?: EventItem): string {
  return (
    event?.ticketOptions?.find((o) => o.id === tier)?.name ||
    DEFAULT_TIER_META[tier as keyof typeof DEFAULT_TIER_META]?.name ||
    tier
  );
}

export interface AvailableTier {
  tier: TicketTier;
  price: number;
  name: string;
  note: string;
  offerPrice?: number;
  groupSize?: number;
  capacity?: number;
  salesEnd?: string;
}

/** Has this ticket type stopped selling? */
export function tierSalesEnded(t: { salesEnd?: string }, now = Date.now()): boolean {
  const end = t.salesEnd ? Date.parse(t.salesEnd) : NaN;
  return Number.isFinite(end) && end <= now;
}

/** The ticket packages this site's checkout sells for the event, in display
 *  order. General falls back to the event's base price so every admin-created
 *  event stays sellable. Events sold on a partner's site return none. A
 *  package's salesEnd includes the event's closing in code (packageSalesEnd). */
export function getAvailableTiers(event: EventItem): AvailableTier[] {
  if (event.externalTicketUrl) return [];
  if (event.ticketOptions?.length) {
    return event.ticketOptions
      .filter((o) => o.price > 0)
      .map((o) => {
        const salesEnd = packageSalesEnd(event.id, o.salesEnd);
        return {
          tier: o.id,
          price: o.price,
          name: o.name,
          note: o.note || '',
          ...(o.offerPrice ? { offerPrice: o.offerPrice } : {}),
          ...(o.groupSize ? { groupSize: o.groupSize } : {}),
          ...(o.capacity ? { capacity: o.capacity } : {}),
          ...(salesEnd ? { salesEnd } : {}),
        };
      });
  }
  const tp = event.tierPrices;
  const list: AvailableTier[] = [];
  const general = tp?.general ?? event.price;
  if (general > 0) list.push({ tier: 'general', price: general, ...DEFAULT_TIER_META.general });
  if (tp?.vip && tp.vip > 0) list.push({ tier: 'vip', price: tp.vip, ...DEFAULT_TIER_META.vip });
  if (tp?.elite && tp.elite > 0) list.push({ tier: 'elite', price: tp.elite, ...DEFAULT_TIER_META.elite });
  const salesEnd = packageSalesEnd(event.id);
  return salesEnd ? list.map((t) => ({ ...t, salesEnd })) : list;
}

/** Every package's sales have ended: the event stays listed but sells nothing. */
export function salesClosed(event: EventItem, now = Date.now()): boolean {
  const tiers = getAvailableTiers(event);
  return tiers.length > 0 && tiers.every((t) => tierSalesEnded(t, now));
}

/** Whether tickets can be bought right now, here or on a partner's site.
 *  An event with no ticket types and no partner link is "on sale soon"; one
 *  whose packages have all stopped selling has its sales closed. */
export function ticketsOnSale(event: EventItem): boolean {
  return !!event.externalTicketUrl || (getAvailableTiers(event).length > 0 && !salesClosed(event));
}

/** The ticket picked before the buyer chooses one: the standard single
 *  ticket (not a concession like Student), else the cheapest single ticket. */
export function defaultTier(tiers: AvailableTier[]): TicketTier {
  const singles = tiers.filter((t) => !t.groupSize);
  const pool = singles.length ? singles : tiers;
  const standard = pool.find((t) => /\b(?:standard|general)\b/i.test(t.name) && !/\bstudents?\b/i.test(t.name));
  const cheapest = pool.reduce<AvailableTier | undefined>((best, t) => (!best || t.price < best.price ? t : best), undefined);
  return (standard || cheapest)?.tier || 'general';
}

export type PromoCurrency = 'PKR' | 'GBP' | 'USD';

/** What a code takes off one ticket: a percentage, or an amount of money. */
export type PromoOff = { type: 'percent'; value: number } | { type: 'amount'; value: number; currency: PromoCurrency };

/** A promo code: the share taken off the order (or, with pkrOff, a fixed
 *  number of rupees off each package, or with pkrOffByTier a set amount per
 *  package) and, when set, the only events and ticket packages (tier ids) it
 *  works on. Codes from the database use `off` (the same on every package) or
 *  `offByTier` (a discount per package) instead of the first three. */
export interface PromoCode {
  rate: number;
  pkrOff?: number;
  pkrOffByTier?: Record<string, number>;
  off?: PromoOff;
  offByTier?: Record<string, PromoOff>;
  eventIds?: string[];
  tiers?: TicketTier[];
  /** Built-in codes: works from startsAt until (not including) endsAt. */
  startsAt?: string;
  endsAt?: string;
  /** Codes from the database: most tickets per order (0 = no limit) and
   *  discounted tickets left (null = no limit), as the server last said. */
  maxPerOrder?: number;
  ticketsLeft?: number | null;
}

/** Why this many tickets can't use the code ('' when they can). Same
 *  wording as promoQuantityProblem() in api/_lib/promoCodes.ts. */
export function promoQuantityNote(code: string, eventId: string, quantity: number): string {
  const promo = promoForEvent(code, eventId);
  if (!promo) return '';
  const clean = code.trim().toUpperCase();
  const perOrder = promo.maxPerOrder || 0;
  if (perOrder > 0 && quantity > perOrder) {
    return `${clean} works on up to ${perOrder} ticket${perOrder === 1 ? '' : 's'} per order — please choose fewer.`;
  }
  const left = promo.ticketsLeft;
  if (typeof left === 'number' && quantity > left) {
    return left <= 0
      ? 'That code has been used up.'
      : `${clean} has only ${left} discounted ticket${left === 1 ? '' : 's'} left — please choose fewer.`;
  }
  return '';
}

/** Rupees per US dollar — prices are stored in USD. Same as USD_RATES.PKR in
 *  api/_lib/currencyRates.ts and the PK rate in src/currency.ts. */
const PKR_PER_USD = 280;

/** Same as USD_RATES in api/_lib/currencyRates.ts. */
const PROMO_RATES: Record<PromoCurrency, number> = { USD: 1, GBP: 0.78, PKR: PKR_PER_USD };

/** The share of a ticket's price (USD) a discount takes off. Must stay
 *  identical to offRate() in api/_lib/promoCodes.ts. */
export function offRate(off: PromoOff | null | undefined, price: number): number {
  if (!off || !(off.value > 0)) return 0;
  if (off.type === 'percent') return Math.min(100, off.value) / 100;
  return price > 0 ? Math.min(1, off.value / PROMO_RATES[off.currency] / price) : 0;
}

/** "PKR 500", "£5" or "20%". */
export function offLabel(off: PromoOff): string {
  if (off.type === 'percent') return `${off.value}%`;
  const symbol = { PKR: 'PKR ', GBP: '£', USD: '$' }[off.currency];
  return `${symbol}${off.value.toLocaleString('en-US')}`;
}

/** Must stay identical to PROMO_CODES in api/_lib/stripePayment.ts, which
 *  sets the price actually charged. */
export const PROMO_CODES = new Map<string, PromoCode>([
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
 *  OWN_CODES_ONLY in api/_lib/stripePayment.ts. */
export const OWN_CODES_ONLY = ['tyot-ten-years-of-toshi-karachi-2026'];

/** Codes from the database the server has confirmed, by event: the same code
 *  can give a different discount on another event. */
const CHECKED_PROMOS = new Map<string, PromoCode>();
const checkedKey = (code: string, eventId: string) => `${eventId}|${code}`;

/** A code from the event's edit page or an organiser's own, after the server
 *  confirmed it works on this event (see checkPromoCode in
 *  services/organizerToolsService.ts). From then on it behaves like the
 *  built-in codes on this page; the payment server checks it again before
 *  charging. */
export function registerPromo(code: string, eventId: string, promo: PromoCode): void {
  const clean = code.trim().toUpperCase();
  if (PROMO_CODES.has(clean)) return; // never shadow a built-in code
  CHECKED_PROMOS.set(checkedKey(clean, eventId), promo);
}

/** The promo behind a code when it covers this event, whatever the date
 *  (the admin lists built-in codes with their dates). */
export function promoForEvent(code: string, eventId: string): PromoCode | undefined {
  const clean = code.trim().toUpperCase();
  const promo = PROMO_CODES.get(clean);
  if (!promo) return CHECKED_PROMOS.get(checkedKey(clean, eventId));
  if (promo.eventIds ? !promo.eventIds.includes(eventId) : OWN_CODES_ONLY.includes(eventId)) return undefined;
  return promo;
}

/** Why a built-in code that covers this event can't be used right now
 *  ('' when it can). Same wording as stored codes (api/_lib/promoCodes.ts). */
export function promoTimingReason(code: string, eventId: string, now = Date.now()): string {
  const promo = promoForEvent(code, eventId);
  if (!promo) return '';
  if (promo.startsAt && now < Date.parse(promo.startsAt)) return 'That code can’t be used yet.';
  if (promo.endsAt && now >= Date.parse(promo.endsAt)) return 'That code has expired.';
  return '';
}

/** The promo behind a code when it works on this event (on any package) now. */
export function findPromo(code: string, eventId: string, now = Date.now()): PromoCode | undefined {
  const promo = promoForEvent(code, eventId);
  return promo && !promoTimingReason(code, eventId, now) ? promo : undefined;
}

/** The discount a code gives on an event's package (0.18 = 18%), or 0 when
 *  the code is unknown or doesn't cover that event or package. A pkrOff code
 *  becomes the share those rupees are of the package's price (USD). */
export function promoRate(code: string, eventId: string, tier: TicketTier, price = 0): number {
  const promo = findPromo(code, eventId);
  if (!promo || (promo.tiers && !promo.tiers.includes(tier))) return 0;
  if (promo.off || promo.offByTier) return offRate(promoOffFor(promo, tier), price);
  const pkrOff = promoPkrOff(promo, tier);
  if (promo.pkrOffByTier || promo.pkrOff) return pkrOff && price > 0 ? Math.min(1, pkrOff / PKR_PER_USD / price) : 0;
  return promo.rate;
}

/** The rupees a fixed-amount code takes off this package (0 for a % code). */
function promoPkrOff(promo: PromoCode, tier: TicketTier): number {
  return promo.pkrOffByTier ? promo.pkrOffByTier[tier] || 0 : promo.pkrOff || 0;
}

/** The discount a code takes off this package, when it's an amount of money
 *  or comes from the database. */
function promoOffFor(promo: PromoCode, tier: TicketTier): PromoOff | undefined {
  if (promo.offByTier) return promo.offByTier[tier];
  if (promo.off) return promo.off;
  const pkrOff = promoPkrOff(promo, tier);
  return pkrOff ? { type: 'amount', value: pkrOff, currency: 'PKR' } : undefined;
}

/** When an accepted code doesn't cover the chosen package, a note naming the
 *  packages it does cover (e.g. "…Standard and Standard Group tickets only."). */
export function promoPackagesNote(code: string, event: EventItem, tier: TicketTier): string {
  const promo = findPromo(code, event.id);
  if (!promo?.tiers || promo.tiers.includes(tier)) return '';
  const names = getAvailableTiers(event)
    .filter((t) => promo.tiers!.includes(t.tier))
    .map((t) => t.name);
  return names.length ? `This code works on ${names.join(' and ')} tickets only.` : '';
}

/** A timed sale on the listed events, from startsAt until (not including)
 *  endsAt. A package is charged the organiser's offer price when the post
 *  lists one (TicketOption.offerPrice), otherwise `rate` comes off. */
export interface Sale {
  rate: number;
  eventIds: string[];
  startsAt: string;
  endsAt: string;
  /** When the sale ends, as buyers see it. */
  endsLabel: string;
}

/** Must stay identical to SALES in api/_lib/stripePayment.ts, which sets the
 *  price actually charged. */
export const SALES: Sale[] = [
  // Aa – Tenu Moaj Karawan Live, Lahore (wp-700): 25% off for 48 hours,
  // Sat 31 Oct 00:00 to Sun 1 Nov 2026 11:59 PM Pakistan time. The post's
  // offer prices apply (Student Group is PKR 8,500 → 7,200).
  {
    rate: 0.25,
    eventIds: ['wp-700'],
    startsAt: '2026-10-31T00:00:00+05:00',
    endsAt: '2026-11-02T00:00:00+05:00',
    endsLabel: 'Sunday 1 November, 11:59 PM (PKT)',
  },
];

/** The sale running on an event right now, if any. */
export function activeSale(eventId: string, now = Date.now()): Sale | undefined {
  return SALES.find(
    (s) => s.eventIds.includes(eventId) && Date.parse(s.startsAt) <= now && now < Date.parse(s.endsAt),
  );
}

/** A package's regular price and, when listed, its offer price (USD). */
interface PricedTier {
  price: number;
  offerPrice?: number;
}

/** The share the event's running sale takes off a package (0 when none).
 *  Same as saleRate() in api/_lib/stripePayment.ts. */
export function saleRate(eventId: string, tier?: PricedTier, now = Date.now()): number {
  const sale = activeSale(eventId, now);
  if (!sale) return 0;
  const offer = tier?.offerPrice;
  if (tier && offer && offer > 0 && offer < tier.price) return 1 - offer / tier.price;
  return sale.rate;
}

/** A package's price as buyers pay it right now. */
export function salePrice(eventId: string, tier: PricedTier): number {
  return tier.price * (1 - saleRate(eventId, tier));
}

/** An organiser's listed price ("PKR 2,200 each") during the event's sale
 *  ("PKR 1,650 each"), or '' when there's no sale on. */
export function salePriceLabel(eventId: string, line: PriceLine): string {
  const sale = activeSale(eventId);
  if (!sale) return '';
  return (
    line.offer ||
    line.price.replace(/\d[\d,]*(?:\.\d+)?/, (n) =>
      Math.round(Number(n.replace(/,/g, '')) * (1 - sale.rate)).toLocaleString('en-US'),
    )
  );
}

/** An event's "from" price as buyers pay it right now. */
export function eventFromPrice(event: EventItem): number {
  if (!activeSale(event.id)) return event.price;
  const from = event.ticketOptions?.find((o) => o.price === event.price);
  return salePrice(event.id, from || { price: event.price });
}

/** What comes off an order: the event's sale or the promo code, whichever is
 *  bigger. They never add up. Same rule as orderDiscountRate() in
 *  api/_lib/stripePayment.ts. */
export function orderDiscount(code: string, eventId: string, tier?: AvailableTier) {
  const sale = activeSale(eventId);
  const saleOff = saleRate(eventId, tier);
  const codeRate = promoRate(code, eventId, tier?.tier ?? '', tier?.price ?? 0);
  const usesCode = codeRate > saleOff;
  const promo = usesCode ? findPromo(code, eventId) : undefined;
  const off = promo ? promoOffFor(promo, tier?.tier ?? '') : undefined;
  const amountOff = off?.type === 'amount' ? offLabel(off) : '';
  const percent = `${Math.round(codeRate * 100)}%`;
  return {
    rate: usesCode ? codeRate : saleOff,
    sale,
    /** True when the promo code sets the price (it beats the sale). */
    usesCode,
    /** The code's discount as buyers read it: "18% discount" or "PKR 500 off each package". */
    codeLabel: amountOff ? `${amountOff} off each package` : `${percent} discount`,
    /** Short form for the totals line: "18%" or "PKR 500 each". */
    codeShort: amountOff ? `${amountOff} each` : percent,
    /** Shown under the promo box when a sale is running and a code was entered. */
    note: !sale || codeRate === 0
      ? ''
      : usesCode
        ? "Used instead of the sale price. Offers can't be combined."
        : 'The sale price is already lower than this code.',
  };
}

/** Order maths, in USD. Must stay identical to computeTotalUsd() in
 *  api/_lib/stripePayment.ts so the total shown is the amount charged. */
export function computeOrderTotals(unitPrice: number, quantity: number, discountRate: number) {
  const subtotal = unitPrice * quantity;
  const discount = subtotal * discountRate;
  return { subtotal, discount, total: subtotal - discount };
}

/** A category chip on the home and events pages (src/data.ts). */
export interface CategoryItem {
  id: string;
  name: string;
  iconType: 'music' | 'theater' | 'sports' | 'festivals' | 'conferences' | 'exhibitions';
}

/** A question on the help pages (src/data.ts). */
export interface FAQItem {
  id: string;
  question: string;
  answer: string;
}

export interface EventItem {
  id: string;
  title: string;
  /** Buyers choose their seats on a plan. Set by the server with the layout
   *  (api/_lib/seating.ts); the plan itself comes from /api/seats. */
  seating?: boolean;
  image: string;
  category: string;
  date: string; // e.g. "18 Feb"
  year?: string; // e.g. "2025" or "2026"
  fullDate?: string; // e.g. "18 February 2025"
  location: string;
  time: string;
  price: number;
  featured?: boolean;
  type: 'top' | 'for-you' | 'near-by' | 'upcoming';
  badgeColor?: 'yellow' | 'blue' | 'teal' | 'orange';
  remainingHours?: number;
  remainingMinutes?: number;
  remainingSeconds?: number;

  // ---- Optional admin-managed content for the single event page.
  // A section only renders when its content has been added in the admin.
  description?: string;
  subtitle?: string;
  highlights?: string[];
  agenda?: AgendaEntry[];
  lineup?: LineupEntry[];
  venueInfo?: VenueInfo;
  gallery?: string[];
  /** Stage / venue layout image, shown in full on the event page. */
  layoutImage?: string;
  faqs?: EventFaq[];
  reviews?: EventReview[];
  rating?: number; // aggregate, e.g. 4.8
  reviewCount?: number;
  tierPrices?: TierPrices;
  organizerName?: string;
  organizerBio?: string;
  organizerImage?: string;
  /** Others presenting the event alongside the organiser, e.g. Jazba Entertainment. */
  coPresenters?: { name: string; bio?: string; imageUrl?: string }[];

  // ---- Set on events from jazbaentertainment.com (api/_lib/wordpressEvents.ts)
  /** The whole post body, in order. When present it replaces description/highlights. */
  content?: ContentSection[];
  ticketOptions?: TicketOption[];
  /** Tickets are sold on a partner's site, not through this checkout. */
  externalTicketUrl?: string;
  /** Per-city dates and prices for tours and partner-sold events. */
  shows?: EventShow[];
  /** Packages listed by the organiser but booked by enquiry (e.g. student batches). */
  enquiryPackages?: PriceLine[];
  /** ISO date (yyyy-mm-dd) of the event's last day. */
  endsOn?: string;
  /** Readable URL segment: /events/<slug>. See withEventSlugs(). */
  slug?: string;
  /** Site events: tickets for sale in total (0 / missing = no limit). */
  capacity?: number;
  /** Site events made by an organiser: their account id. */
  organizerId?: string;
  /** Site events: draft, pending (in review), published, cancelled or completed. */
  status?: string;
  /** 'link': on sale, but not listed anywhere on the site — only people
   *  with the link find it (rehearsals, private sales). Missing = public. */
  visibility?: 'public' | 'link';
  /** The currency the event was priced in (prices are stored in USD). An
   *  event priced in GBP is shown and charged in GBP to every buyer. */
  priceCurrency?: string;
}

/** Listed on the site (home, search, organiser and artist pages)? A
 *  link-only event is still on sale to anyone who has its link. */
export function isListed(event: EventItem): boolean {
  return event.visibility !== 'link';
}

// ---- Readable event URLs ---------------------------------------------------

/** The event page URL, e.g. /events/aa-tenu-moaj-karawan-live-lahore. */
export function eventPath(event: EventItem): string {
  return `/events/${encodeURIComponent(event.slug || event.id)}`;
}

function slugifyTitle(title: string): string {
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

/** Give every event a unique, readable URL slug. Events that bring their own
 *  (jazbaentertainment.com events keep their WordPress slug, so both sites
 *  share the same URL) come first in the list and keep it; the rest get one
 *  from their title, with a short id suffix when two events share a title.
 *  The event id is untouched — checkout and bookings still use it. */
export function withEventSlugs(events: EventItem[]): EventItem[] {
  const taken = new Set<string>();
  return events.map((event) => {
    const base = event.slug || slugifyTitle(event.title) || event.id.toLowerCase();
    let slug = base;
    if (taken.has(slug)) slug = `${base}-${event.id.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6)}`;
    if (taken.has(slug)) slug = `${base}-${event.id}`;
    taken.add(slug);
    return slug === event.slug ? event : { ...event, slug };
  });
}

// ---- Past / upcoming detection ------------------------------------------
const MONTH_INDEX: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

/** Timestamp for the end of the event's day, or null when the date can't be parsed. */
export function getEventTimestamp(event: EventItem): number | null {
  // Multi-date tours stay upcoming until their last show.
  const ends = (event.endsOn || event.shows?.[event.shows.length - 1]?.when || '').trim();
  if (ends) {
    const iso = ends.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 23, 59, 59).getTime();
  }

  const dateText = `${event.fullDate || ''} ${event.date || ''} ${event.year || ''}`;
  const monthMatch = dateText.match(/\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\b/i);
  const dayMatch = dateText.match(/\b(\d{1,2})\b/);
  const yearMatch = dateText.match(/\b(20\d{2})\b/);
  if (!monthMatch || !dayMatch) return null;

  const monthNames = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
  const month = monthNames.findIndex((name) => monthMatch[1].toLowerCase().startsWith(name));
  if (month < 0) return null;
  const day = Number(dayMatch[1]);
  const year = yearMatch ? Number(yearMatch[1]) : event.year ? Number(event.year) : new Date().getFullYear();
  if (!Number.isFinite(day) || !Number.isFinite(year)) return null;
  return new Date(year, month, day, 23, 59, 59).getTime();
}

/** Past or still upcoming? An event with no date is always upcoming. */
export function isEventUpcoming(event: EventItem): boolean {
  return !event.date || getEventTimestamp(event) > Date.now();
}

/** True once the event's date has passed. */
export function isPastEvent(event: EventItem): boolean {
  const ts = getEventTimestamp(event);
  return ts !== null && ts < Date.now();
}

/** An event's remaining time until it starts, in hours, minutes and seconds. */
export function eventCountdown(event: EventItem): { hours: number; minutes: number; seconds: number } {
  const diff = Math.max(0, getEventTimestamp(event) - Date.now());
  return {
    hours: Math.floor(diff / (1000 * 60 * 60)),
    minutes: Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60)),
    seconds: Math.floor((diff % (1000 * 60)) / 1000),
  };
}

/** An event's remaining time until it starts, as a string like "3 days 4 hours". */
export function eventCountdownString(event: EventItem): string {
  const { hours, minutes, seconds } = eventCountdown(event);
  const parts: string[] = [];
  if (hours) parts.push(`${hours} ${plural(hours, 'hour')}`);
  if (minutes || !hours) parts.push(`${minutes} ${plural(minutes, 'minute')}`);
  if (seconds || !minutes) parts.push(`${seconds} ${plural(seconds, 'second')}`);
  return parts.join(' ');
}

/** A number followed by its unit, plural or singular. */
function plural(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}