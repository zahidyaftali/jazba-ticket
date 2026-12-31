// An order with several ticket types: one card payment, saved as one booking
// per type. The first keeps the order number; the others add -2, -3, …
// Everything that works on a booking (door scanner, availability, reports,
// emails) then handles each type as it always has.
export interface OrderLine {
  tier: string;
  tierName: string;
  quantity: number;
  amountUsd: number;
  /** What this type cost, in the charge currency's smallest unit. */
  amountMinor: number;
  promo: boolean;
}

export const MAX_ORDER_TICKETS = 10;
export const MAX_ORDER_TYPES = 6;

/** The ticket types asked for, or null when the request isn't usable. */
export function readLines(v: unknown): { tier: string; quantity: number }[] | null {
  if (!Array.isArray(v) || !v.length || v.length > MAX_ORDER_TYPES) return null;
  const out: { tier: string; quantity: number }[] = [];
  for (const l of v) {
    const tier = typeof l?.tier === 'string' ? l.tier : '';
    const quantity = Number(l?.quantity);
    if (!/^[a-z0-9-]{1,64}$/.test(tier) || !Number.isInteger(quantity) || quantity < 1 || out.some((x) => x.tier === tier)) return null;
    out.push({ tier, quantity });
  }
  return out.reduce((n, l) => n + l.quantity, 0) <= MAX_ORDER_TICKETS ? out : null;
}

/** Stripe metadata for the types after the first (500 characters a value). */
export function linesToMetadata(extra: OrderLine[]): Record<string, string> {
  return Object.fromEntries(
    extra.map((l, i) => [`line_${i + 2}`, JSON.stringify([l.tier, l.quantity, Number(l.amountUsd.toFixed(4)), l.amountMinor, l.promo ? 1 : 0, l.tierName.slice(0, 80)])]),
  );
}

export function linesFromMetadata(m: Record<string, string>): OrderLine[] {
  const out: OrderLine[] = [];
  for (let i = 2; i <= MAX_ORDER_TYPES; i++) {
    if (!m[`line_${i}`]) break;
    const [tier, quantity, amountUsd, amountMinor, promo, tierName] = JSON.parse(m[`line_${i}`]);
    out.push({ tier, quantity, amountUsd, amountMinor, promo: promo === 1, tierName });
  }
  return out;
}

export const lineOrderId = (orderId: string, index: number) => (index === 0 ? orderId : `${orderId}-${index + 1}`);

/** How much of a shared payment is this booking's own (smallest unit). */
export function bookingShareMinor(booking: Record<string, any>, chargeMinor: number): number {
  if (!booking.orderGroup || typeof booking.amountLocal !== 'number') return chargeMinor;
  return Math.min(chargeMinor, Math.round(booking.amountLocal * 100));
}

/** What's still refundable on this booking, and what it has had back. A
 *  refund on one ticket type never uses up the money paid for another. */
export function refundState(booking: Record<string, any>, chargeMinor: number, chargeRefunded: number): { paid: number; refunded: number } {
  if (!booking.orderGroup) return { paid: chargeMinor, refunded: chargeRefunded };
  const paid = bookingShareMinor(booking, chargeMinor);
  const own = Math.min(paid, Number(booking.refundedMinor) || 0);
  // Never more than what is left on the card payment itself.
  return { paid, refunded: Math.max(own, paid - Math.max(0, chargeMinor - chargeRefunded)) };
}

/** A refund made in Stripe on a shared payment: which bookings it belongs
 *  to. Stripe only knows the total, so what isn't recorded yet is put on the
 *  bookings in order, each up to what it cost. */
export function spreadRefund(bookings: Record<string, any>[], chargeMinor: number, refundedTotal: number): { id: string; refundedMinor: number; full: boolean }[] {
  const had = bookings.map((b) => Number(b.refundedMinor) || 0);
  let left = refundedTotal - had.reduce((n, x) => n + x, 0);
  const all = refundedTotal >= chargeMinor;
  const out: { id: string; refundedMinor: number; full: boolean }[] = [];
  bookings.forEach((b, i) => {
    const paid = bookingShareMinor(b, chargeMinor);
    const add = all ? Math.max(0, paid - had[i]) : Math.max(0, Math.min(left, paid - had[i]));
    left -= add;
    // All the money is back: a type an earlier part refund covered is cancelled too.
    if (add > 0 || (all && b.bookingStatus !== 'cancelled')) out.push({ id: b.id, refundedMinor: had[i] + add, full: had[i] + add >= paid });
  });
  return out;
}
