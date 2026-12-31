// The ticket types in an order, with what each costs. The same maths as the
// payment server (priceLines in api/_lib/stripePayment.ts): each type is
// priced on its own, rounded once, then added up.
import { AvailableTier, EventItem, TicketTier, computeOrderTotals, orderDiscount, promoPackagesNote, promoQuantityNote } from './types';
import { USD_RATES } from '../api/_lib/currencyRates';

/** Tickets chosen, by type. */
export type Chosen = Record<TicketTier, number>;
export type OrderLineInput = { tier: TicketTier; quantity: number };

export const MAX_TICKETS = 10;
export const MAX_TYPES = 6;

export const chosenCount = (c: Chosen) => Object.values(c).reduce((n, q) => n + q, 0);

/** In the event's own order of ticket types. */
export function toLines(tiers: AvailableTier[], chosen: Chosen): OrderLineInput[] {
  return tiers.filter((t) => chosen[t.tier] > 0).map((t) => ({ tier: t.tier, quantity: chosen[t.tier] }));
}

export function priceChosen(event: EventItem, tiers: AvailableTier[], chosen: Chosen, code: string, currency: 'PKR' | 'GBP' | 'USD' = 'USD') {
  const minorOf = (usd: number) => (currency === 'PKR' ? Math.round(usd * USD_RATES.PKR) * 100 : Math.round(usd * USD_RATES[currency] * 100));
  const lines = tiers.filter((t) => chosen[t.tier] > 0).map((option) => {
    const quantity = chosen[option.tier];
    const discount = orderDiscount(code, event.id, option);
    return { option, quantity, ...computeOrderTotals(option.price, quantity, discount.rate), discount };
  });
  const subtotal = lines.reduce((n, l) => n + l.subtotal, 0);
  const totalMinor = lines.reduce((n, l) => n + minorOf(l.total), 0);
  // One type: exactly the total as before. Several: the rounded parts' sum.
  const total = lines.length === 1 ? lines[0].total : totalMinor / 100 / USD_RATES[currency];
  const withCode = lines.filter((l) => l.discount.usesCode);
  const codeQty = withCode.reduce((n, l) => n + l.quantity, 0);
  const missed = code ? lines.find((l) => !l.discount.usesCode) : undefined;
  return {
    lines,
    count: lines.reduce((n, l) => n + l.quantity, 0),
    subtotal,
    total,
    totalMinor,
    discount: subtotal - total,
    usesCode: withCode.length > 0,
    onSale: lines.some((l) => !!l.discount.sale && !l.discount.usesCode && l.discount.rate > 0),
    /** The first line the code works on, for its label. */
    codeLine: withCode[0]?.discount,
    note: missed ? promoPackagesNote(code, event, missed.option.tier) || missed.discount.note : code ? lines[0]?.discount.note || '' : '',
    limit: codeQty ? promoQuantityNote(code, event.id, codeQty) : '',
  };
}

/** Chosen tickets that can still be bought: closed types drop out, and none
 *  goes over what's left. Unchanged (the same object) when all is well. */
export function settle(tiers: AvailableTier[], stateOf: (t: AvailableTier) => { open: boolean; left: number | null }, eventLeft: number | null, chosen: Chosen): Chosen {
  const next: Chosen = {};
  let room = Math.min(MAX_TICKETS, eventLeft ?? MAX_TICKETS);
  for (const t of tiers) {
    const st = stateOf(t);
    const q = st.open ? Math.min(chosen[t.tier] || 0, st.left ?? MAX_TICKETS, room) : 0;
    if (q > 0) next[t.tier] = q;
    room -= Math.max(0, q);
  }
  const had = chosenCount(chosen);
  if (had === chosenCount(next)) return chosen;
  // The only choice closed: offer the first one that's open.
  if (had && !chosenCount(next)) {
    const open = tiers.find((t) => stateOf(t).open);
    if (open) next[open.tier] = 1;
  }
  return next;
}
