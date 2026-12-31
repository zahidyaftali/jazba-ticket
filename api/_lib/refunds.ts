// Refunds for card orders, in one step: the money goes back through
// Stripe, then the order and its admission passes are cancelled (so the
// tickets stop working at the door and the places go back on sale), the
// buyer is emailed and the activity log records who did it.
//
// A refund made in the Stripe dashboard instead reaches us as Stripe's
// `charge.refunded` notification (api/stripe-webhook.ts → syncStripeRefund):
// the refund is recorded on the order, and a full refund cancels it too. A
// part refund made there leaves the tickets alone — only a person knows
// whether it was a goodwill gesture or a cancellation less the admin fee —
// and info@ is told so they can decide.
import Stripe from 'stripe';
import { syncOrderSeats } from './seating.js';
import { HttpError } from './adminAuth.js';
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { commitWrites, getDocument, queryDocuments, type DocData } from './firestoreAdmin.js';
import { isValidEmail, sendEmail, type MailConfig } from './sendEmail.js';
import { ADMIN_INBOX, SITE, layout, para, row } from './organizerEmails.js';
import { logActivity, type ActivityActor } from './activityLog.js';
import { refundState, spreadRefund } from './orderLines.js';

const VALID_ID = /^[A-Za-z0-9_-]{1,100}$/;
/** The admin fee kept on a cancellation more than 24 hours after booking
 *  (the refund policy, src/components/RefundPoliciesPage.tsx). */
export const ADMIN_FEE_RATE = 0.1;
/** A refund this recent was started from the admin portal, which handles
 *  its own records and emails; Stripe's notice of it changes nothing. */
const OWN_REFUND_WINDOW_MS = 10 * 60 * 1000;

export type RefundMode = 'full' | 'less-fee' | 'custom' | 'none';

export interface RefundRequest {
  orderId: string;
  /** full: everything still refundable. less-fee: the price less the 10%
   *  admin fee. custom: `amount` (major units, charge currency). none: no
   *  money back (only when the payment is already fully refunded). */
  mode: RefundMode;
  amount?: number;
  /** Cancel the order and its passes (default true). */
  cancel?: boolean;
  /** Email the buyer (default true). */
  notify?: boolean;
  reason?: string;
}

export interface RefundResult {
  orderId: string;
  /** This refund, in the charge currency's major unit (0 when none). */
  refunded: number;
  /** Everything refunded on the payment so far. */
  refundedTotal: number;
  currency: string;
  fullyRefunded: boolean;
  cancelled: boolean;
  passesCancelled: number;
  emailedTo: string;
}

export function formatMinor(minor: number, currency: string): string {
  const cur = currency.toUpperCase();
  const major = minor / 100;
  if (cur === 'PKR') return `Rs ${Math.round(major).toLocaleString('en-US')}`;
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency: cur }).format(major);
  } catch {
    return `${cur} ${major.toFixed(2)}`;
  }
}

/** How much of a payment to refund for a request, in minor units. Pure, so
 *  it can be checked on its own. */
export function refundAmountMinor(
  mode: RefundMode,
  chargeMinor: number,
  alreadyRefundedMinor: number,
  customMajor?: number,
): number {
  const left = Math.max(0, chargeMinor - alreadyRefundedMinor);
  if (mode === 'none') return 0;
  if (mode === 'full') return left;
  if (mode === 'less-fee') {
    const keep = Math.round(chargeMinor * ADMIN_FEE_RATE);
    return Math.max(0, Math.min(left, chargeMinor - keep - alreadyRefundedMinor));
  }
  const want = Math.round(Number(customMajor) * 100);
  if (!Number.isFinite(want) || want <= 0) throw new HttpError('Enter the amount to refund.');
  if (want > left) throw new HttpError(`That's more than is left to refund (${left / 100}).`);
  return want;
}

/** The order's Stripe payment (pi_…), from the booking or its checkout. */
async function paymentIntentOf(stripe: Stripe, booking: DocData): Promise<string> {
  const pi = String(booking.stripeTransactionId || '');
  if (pi.startsWith('pi_')) return pi;
  const sessionId = String(booking.stripeSessionId || '');
  if (sessionId.startsWith('cs_')) {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const found = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id || '';
    if (found) return found;
  }
  throw new HttpError('This order has no card payment on record, so there is nothing to refund through Stripe.');
}

/** Cancel an order and its passes together. Returns how many passes were
 *  cancelled. */
async function cancelOrderRecords(
  sa: ServiceAccount,
  booking: DocData,
  fields: Record<string, unknown>,
): Promise<number> {
  const passes = (await queryDocuments(sa, 'tickets', [{ field: 'bookingId', op: 'EQUAL', value: booking.id }])).filter(
    (p) => p.status !== 'cancelled',
  );
  await commitWrites(sa, [
    { patch: { path: `bookings/${booking.id}`, data: { ...fields, bookingStatus: 'cancelled' } } },
    ...passes.map((p) => ({ patch: { path: `tickets/${p.id}`, data: { status: 'cancelled', cancelledAt: fields.cancelledAt } } })),
  ]);
  // Its seats go back on sale.
  if (booking.seats) await syncOrderSeats(sa, String(booking.eventId || ''), booking.id);
  return passes.length;
}

async function organizerOf(sa: ServiceAccount, eventId: string): Promise<string> {
  if (!VALID_ID.test(eventId)) return '';
  const ev = await getDocument(sa, `events/${eventId}`).catch(() => null);
  return String(ev?.organizerId || '');
}

/** Refund a card order: from the admin portal (full admins only), or by an
 *  organiser allowed to refund directly — both checked by the caller. */
export async function refundOrder(
  sa: ServiceAccount,
  mail: MailConfig | null,
  secretKey: string,
  admin: { uid: string; email: string; actor?: ActivityActor },
  req: RefundRequest,
): Promise<RefundResult> {
  const orderId = String(req.orderId || '');
  if (!VALID_ID.test(orderId)) throw new HttpError('Unknown order.');
  const mode: RefundMode = (['full', 'less-fee', 'custom', 'none'] as const).includes(req.mode) ? req.mode : 'full';
  const cancel = req.cancel !== false;
  const notify = req.notify !== false;
  const reason = String(req.reason || '').trim().slice(0, 300);

  const booking = await getDocument(sa, `bookings/${orderId}`);
  if (!booking) throw new HttpError('That order no longer exists.', 404);
  if (booking.paymentMethod !== 'stripe') {
    throw new HttpError('Only card orders are refunded here. For other payments, repay the buyer yourself, then set the order to Cancelled.');
  }

  const stripe = new Stripe(secretKey);
  const pi = await paymentIntentOf(stripe, booking);
  const intent = await stripe.paymentIntents.retrieve(pi, { expand: ['latest_charge'] });
  const charge = intent.latest_charge && typeof intent.latest_charge === 'object' ? intent.latest_charge : null;
  if (!charge || intent.status !== 'succeeded') throw new HttpError('This card payment didn’t go through, so there is nothing to refund.');
  const currency = charge.currency.toUpperCase();
  // Ticket types bought together share one payment: only this one's part.
  const { paid, refunded: before } = refundState(booking, charge.amount, charge.amount_refunded);
  const amount = refundAmountMinor(mode, paid, before, req.amount);
  if (amount === 0 && mode !== 'none' && before < paid) throw new HttpError('There is nothing to refund with that choice.');
  if (amount === 0 && !cancel) throw new HttpError('Choose an amount to refund, or tick “Cancel the tickets”.');
  if (mode === 'none' && before < paid && !reason) {
    throw new HttpError('Say why the order is being cancelled without a refund.');
  }

  const startedAt = new Date().toISOString();
  // Marks the refund as ours before Stripe tells the webhook about it.
  if (amount > 0) {
    await commitWrites(sa, [{ patch: { path: `bookings/${orderId}`, data: { refundStartedAt: startedAt } } }]);
    try {
      await stripe.refunds.create(
        {
          payment_intent: pi,
          amount,
          reason: 'requested_by_customer',
          metadata: { order_id: orderId, by: admin.email.slice(0, 200), note: reason.slice(0, 450) },
        },
        // Two clicks on the button make one refund.
        { idempotencyKey: `refund-${orderId}-${before}-${amount}` },
      );
    } catch (err: any) {
      console.error(`Refund for ${orderId} failed:`, err?.message || err);
      // No refund was made: a later one made in Stripe must not be ignored.
      await commitWrites(sa, [{ patch: { path: `bookings/${orderId}`, data: { refundStartedAt: '' } } }]).catch(() => undefined);
      throw new HttpError(`Stripe didn’t make the refund: ${err?.message || 'unknown error'}`, 502);
    }
  }

  const refundedTotal = before + amount;
  const fullyRefunded = refundedTotal >= paid;
  const now = new Date().toISOString();
  const refundFields: Record<string, unknown> = {
    refundStatus: refundedTotal === 0 ? undefined : fullyRefunded ? 'refunded' : 'partially-refunded',
    refundedMinor: refundedTotal,
    refundCurrency: currency,
    refundedAt: amount > 0 ? now : undefined,
    refundedBy: amount > 0 ? admin.email : undefined,
    refundReason: reason || undefined,
  };
  let passesCancelled = 0;
  const wasCancelled = booking.bookingStatus === 'cancelled';
  if (cancel && !wasCancelled) {
    passesCancelled = await cancelOrderRecords(sa, booking, {
      ...refundFields,
      cancelledAt: now,
      cancelledBy: admin.email,
      cancelReason: reason || (amount > 0 ? 'Refunded' : 'Cancelled'),
    });
  } else {
    await commitWrites(sa, [{ patch: { path: `bookings/${orderId}`, data: refundFields } }]);
  }
  const cancelled = cancel || wasCancelled;

  // Email the buyer.
  let emailedTo = '';
  const to = String(booking.billingEmail || '').trim();
  if (notify && mail && isValidEmail(to)) {
    const title = String(booking.eventTitle || 'your event');
    const lines = [
      amount > 0
        ? `We’ve refunded ${formatMinor(amount, currency)} to the card you paid with. It usually shows on your statement within 5–10 working days.`
        : '',
      cancel && !wasCancelled ? `Your ${Number(booking.quantity) === 1 ? 'ticket' : 'tickets'} for this order ${Number(booking.quantity) === 1 ? 'has' : 'have'} been cancelled and can no longer be used.` : '',
      reason ? `Note from our team: ${reason}` : '',
    ].filter(Boolean);
    try {
      await sendEmail(mail, {
        to,
        subject: `${amount > 0 ? 'Your refund' : 'Your order'} — ${title} — order ${orderId}`,
        html: layout(
          amount > 0 ? 'Your refund is on its way' : 'Your order has been cancelled',
          para(`Hi ${String(booking.billingName || '').trim() || 'there'},`) +
            lines.map(para).join('') +
            `<table style="border-collapse:collapse;width:100%;margin-top:8px">${[
              row('Order', orderId),
              row('Event', title),
              row('Tickets', `${booking.quantity || 1} × ${booking.tierName || booking.ticketType || 'Ticket'}`),
              row('Refunded', amount > 0 ? formatMinor(amount, currency) : ''),
              row('Refunded in total', refundedTotal > amount && refundedTotal > 0 ? formatMinor(refundedTotal, currency) : ''),
            ].join('')}</table>` +
            para('Questions? Just reply to this email.'),
          { label: 'Refund policy', href: `${SITE}/refund-policies` },
        ),
        replyTo: ADMIN_INBOX,
      });
      emailedTo = to;
    } catch (err: any) {
      console.error(`Refund email for ${orderId} failed:`, err?.message || err);
    }
  }

  const eventId = String(booking.eventId || '');
  await logActivity(sa, {
    by: admin.email,
    byUid: admin.uid,
    actor: admin.actor || 'admin',
    action: amount > 0 ? 'order.refund' : 'order.cancel',
    summary: [
      amount > 0 ? `Refunded ${formatMinor(amount, currency)}${fullyRefunded ? ' (in full)' : ''}` : '',
      cancel && !wasCancelled ? `cancelled ${passesCancelled} ${passesCancelled === 1 ? 'ticket' : 'tickets'}` : '',
    ]
      .filter(Boolean)
      .join(' and ')
      .replace(/^./, (c) => c.toUpperCase()),
    orderId,
    eventId,
    organizerId: await organizerOf(sa, eventId),
    details: { mode, amountMinor: amount, currency, refundedTotalMinor: refundedTotal, reason, emailedTo },
  });

  return {
    orderId,
    refunded: amount / 100,
    refundedTotal: refundedTotal / 100,
    currency,
    fullyRefunded,
    cancelled,
    passesCancelled,
    emailedTo,
  };
}

/** The same, for a payment that bought several ticket types. */
async function syncGroupRefund(
  sa: ServiceAccount,
  mail: MailConfig | null,
  bookings: DocData[],
  charge: Stripe.Charge,
): Promise<'unchanged' | 'recorded' | 'cancelled'> {
  const ours = bookings.some((b) => Date.now() - Date.parse(String(b.refundStartedAt || '')) < OWN_REFUND_WINDOW_MS);
  if (ours) return 'unchanged';
  bookings.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  const changes = spreadRefund(bookings, charge.amount, charge.amount_refunded);
  if (!changes.length) return 'unchanged';
  const currency = charge.currency.toUpperCase();
  const all = charge.refunded || charge.amount_refunded >= charge.amount;
  const now = new Date().toISOString();
  let cancelled = false;
  for (const c of changes) {
    const booking = bookings.find((b) => b.id === c.id)!;
    const fields = {
      refundStatus: c.full ? 'refunded' : 'partially-refunded',
      refundedMinor: c.refundedMinor,
      refundCurrency: currency,
      refundedAt: now,
      refundedBy: 'Stripe dashboard',
    };
    if (all && booking.bookingStatus !== 'cancelled') {
      await cancelOrderRecords(sa, booking, { ...fields, cancelledAt: now, cancelledBy: 'Stripe refund', cancelReason: 'Refunded in Stripe' });
      cancelled = true;
    } else await commitWrites(sa, [{ patch: { path: `bookings/${c.id}`, data: fields } }]);
  }
  const main = bookings[0];
  const eventId = String(main.eventId || '');
  await logActivity(sa, {
    by: 'Stripe',
    actor: 'stripe',
    action: 'order.refund',
    summary: `Refund recorded from Stripe: ${formatMinor(charge.amount_refunded, currency)} in total${cancelled ? '; cancelled the tickets' : ''}`,
    orderId: main.id,
    eventId,
    organizerId: await organizerOf(sa, eventId),
    details: { refundedTotalMinor: charge.amount_refunded, currency, full: all },
  });
  if (mail) {
    await sendEmail(mail, {
      to: ADMIN_INBOX,
      subject: `Refund recorded — order ${main.id}${all ? '' : ' (part refund — check the tickets)'}`,
      html: layout(
        all ? 'A refund made in Stripe cancelled an order' : 'A part refund was made in Stripe',
        para(
          all
            ? `Order ${main.id} was refunded in full in Stripe, so all its ticket types have been cancelled here too.`
            : `Order ${main.id} has ${bookings.length} ticket types on one payment and was partly refunded in Stripe. Its tickets are still valid. Please open each one and cancel what was refunded.`,
        ) +
          `<table style="border-collapse:collapse;width:100%">${[
            row('Event', main.eventTitle),
            row('Orders', bookings.map((b) => `${b.id}: ${b.quantity} × ${b.tierName}`).join('\n')),
            row('Refunded in total', formatMinor(charge.amount_refunded, currency)),
            row('Paid', formatMinor(charge.amount, currency)),
          ].join('')}</table>`,
        { label: 'Open the order', href: `${SITE}/admin/orders?order=${encodeURIComponent(main.id)}` },
      ),
    }).catch((err: any) => console.error('Refund notice failed:', err?.message || err));
  }
  return cancelled ? 'cancelled' : 'recorded';
}

/** Stripe's `charge.refunded` notification. Nothing in the message is
 *  trusted: the charge is read again from Stripe. Returns what happened. */
export async function syncStripeRefund(
  secretKey: string,
  sa: ServiceAccount | null,
  mail: MailConfig | null,
  chargeId: string,
): Promise<'no-order' | 'unchanged' | 'recorded' | 'cancelled'> {
  if (!sa) throw new Error('No database access.');
  const stripe = new Stripe(secretKey);
  const charge = await stripe.charges.retrieve(chargeId);
  const pi = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id || '';
  if (!pi) return 'no-order';
  const found = await queryDocuments(sa, 'bookings', [{ field: 'stripeTransactionId', op: 'EQUAL', value: pi }]);
  if (!found.length) return 'no-order';
  if (found.length > 1) return syncGroupRefund(sa, mail, found, charge);
  const [booking] = found;

  const refundedTotal = charge.amount_refunded;
  const full = charge.refunded || refundedTotal >= charge.amount;
  const started = Date.parse(String(booking.refundStartedAt || ''));
  const ours = Number.isFinite(started) && Date.now() - started < OWN_REFUND_WINDOW_MS;
  if (ours || (Number(booking.refundedMinor) || 0) >= refundedTotal) return 'unchanged';

  const currency = charge.currency.toUpperCase();
  const now = new Date().toISOString();
  const fields: Record<string, unknown> = {
    refundStatus: full ? 'refunded' : 'partially-refunded',
    refundedMinor: refundedTotal,
    refundCurrency: currency,
    refundedAt: now,
    refundedBy: 'Stripe dashboard',
  };
  let passes = 0;
  const cancelNow = full && booking.bookingStatus !== 'cancelled';
  if (cancelNow) {
    passes = await cancelOrderRecords(sa, booking, { ...fields, cancelledAt: now, cancelledBy: 'Stripe refund', cancelReason: 'Refunded in Stripe' });
  } else {
    await commitWrites(sa, [{ patch: { path: `bookings/${booking.id}`, data: fields } }]);
  }

  const eventId = String(booking.eventId || '');
  await logActivity(sa, {
    by: 'Stripe',
    actor: 'stripe',
    action: 'order.refund',
    summary: `Refund recorded from Stripe: ${formatMinor(refundedTotal, currency)} in total${cancelNow ? `; cancelled ${passes} ${passes === 1 ? 'ticket' : 'tickets'}` : ''}`,
    orderId: booking.id,
    eventId,
    organizerId: await organizerOf(sa, eventId),
    details: { refundedTotalMinor: refundedTotal, currency, full },
  });

  if (mail) {
    const adminUrl = `${SITE}/admin/orders?order=${encodeURIComponent(booking.id)}`;
    await sendEmail(mail, {
      to: ADMIN_INBOX,
      subject: `Refund recorded — order ${booking.id}${full ? '' : ' (part refund — check the tickets)'}`,
      html: layout(
        full ? 'A refund made in Stripe cancelled an order' : 'A part refund was made in Stripe',
        para(
          full
            ? `Order ${booking.id} was refunded in full in Stripe, so the order and its tickets have been cancelled here too.`
            : `Order ${booking.id} was partly refunded in Stripe. Its tickets are still valid — if this was a cancellation, open the order and cancel it.`,
        ) +
          `<table style="border-collapse:collapse;width:100%">${[
            row('Event', booking.eventTitle),
            row('Buyer', `${booking.billingName || ''} ${booking.billingEmail ? `<${booking.billingEmail}>` : ''}`.trim()),
            row('Refunded in total', formatMinor(refundedTotal, currency)),
            row('Paid', formatMinor(charge.amount, currency)),
          ].join('')}</table>`,
        { label: 'Open the order', href: adminUrl },
      ),
    }).catch((err: any) => console.error('Refund notice failed:', err?.message || err));
  }
  return cancelNow ? 'cancelled' : 'recorded';
}

