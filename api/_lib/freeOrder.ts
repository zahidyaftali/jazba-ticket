// A free order: a discount code that takes the whole price off (e.g. 100%
// off for guests or sponsors). Stripe can't take a payment of nothing, so
// the server prices the order exactly as for a paid one (priceOrder: the
// ticket type is on sale, there are enough tickets left, the code really
// applies) and only when the total comes to zero writes the booking and its
// admission passes itself, then emails the ticket — the same records and
// emails a card order gets. Visitors can't write bookings themselves (the
// security rules), so a free ticket can't be made without a valid code.
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { createDocuments, getDocument } from './firestoreAdmin.js';
import { newOrderId } from './orderId.js';
import { countPromoUse } from './promoCodes.js';
import { emailOrganizerOfOrder } from './saleNotices.js';
import { EMAIL_RE, escapeHtml, sendEmail, type MailConfig } from './sendEmail.js';
import { buildTicketEmail, parseTicket, ticketAttachments } from './ticketEmail.js';
import { PaymentError, expireStripeSession, priceOrder, seatIds, ticketEmailFor, verifyFirebaseUser } from './stripePayment.js';
import { isGuestUid } from './guest.js';
import { ticketUrl } from './ticketLink.js';
import { closeOldCheckouts, releaseSeats, takeSeats, type SeatAssignment } from './seating.js';
import { readConsent, type MarketingConsent } from './consent.js';
import { cleanRef } from './refCode.js';

const NOTIFY_TO = 'info@jazbatickets.com';

export interface FreeOrderResult {
  orderId: string;
  /** Who the e-ticket went to ('' when the email couldn't be sent). */
  emailedTo: string;
  /** Without an account: the private page their ticket opens on. */
  ticketUrl?: string;
}

export async function createFreeOrder(
  sa: ServiceAccount | null,
  mail: MailConfig | null,
  body: any,
  origin: string,
): Promise<FreeOrderResult> {
  const eventId = typeof body.eventId === 'string' ? body.eventId : '';
  const tier = typeof body.tier === 'string' ? body.tier : '';
  const quantity = Number(body.quantity);
  const promoCode = typeof body.promoCode === 'string' ? body.promoCode.trim().toUpperCase() : '';
  const idToken = typeof body.idToken === 'string' ? body.idToken : '';
  const fullName = typeof body.fullName === 'string' ? body.fullName.trim().slice(0, 200) : '';
  const typedEmail = typeof body.email === 'string' ? body.email.trim().slice(0, 200) : '';

  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(eventId)) throw new PaymentError('Invalid event.');
  if (!/^[a-z0-9-]{1,64}$/.test(tier)) throw new PaymentError('Invalid ticket type.');
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) throw new PaymentError('Invalid ticket quantity.');
  if (!promoCode) throw new PaymentError('This order isn’t free — please pay by card.');
  if (!fullName) throw new PaymentError('Please enter your full name.');
  if (!idToken) throw new PaymentError('You must be signed in to get tickets. Please log in and try again.', 401);
  if (!sa) throw new PaymentError('Free tickets can’t be issued right now. Please try again shortly.', 503);
  if (body.acceptedTerms !== true) throw new PaymentError('Please confirm you accept the terms and refund policy.');

  const user = await verifyFirebaseUser(idToken);
  const { event, selected, discount, amountUsd } = await priceOrder({ eventId, tier, quantity, promoCode, idToken });
  // Only a code may make an order free, and only when it covers the whole price.
  if (!discount.code || amountUsd !== 0) throw new PaymentError('This order isn’t free — please pay by card.');

  const ticketEmail = ticketEmailFor(user, typedEmail);
  const consent: MarketingConsent | null = readConsent(body.marketing, event.organizerId || '', event.organizerName || '');
  const now = new Date();
  let orderId = newOrderId('TT');
  for (let i = 0; i < 4 && (await getDocument(sa, `bookings/${orderId}`)); i++) orderId = newOrderId('TT');

  let assigned: SeatAssignment | null = null;
  if (event.seating) {
    const secretKey = process.env.STRIPE_SECRET_KEY || '';
    const keep = await closeOldCheckouts(sa, eventId, user.uid, (id) => expireStripeSession(secretKey, id));
    assigned = await takeSeats(sa, eventId, {
      id: orderId, status: 'sold', tier, quantity, groupSize: selected.groupSize, seats: seatIds(body.seats), uid: user.uid, keep,
    });
  }

  const booking: Record<string, unknown> = {
    id: orderId,
    bookingNumber: orderId,
    orderId,
    eventId,
    eventTitle: event.title,
    eventDate: event.details.date,
    eventTime: event.details.time,
    eventVenue: event.details.venue,
    eventImage: event.details.image,
    userId: user.uid,
    ticketType: tier,
    tier,
    tierName: selected.name,
    quantity,
    seat: assigned?.label || '',
    ...(assigned ? { seats: assigned.seats } : {}),
    amount: 0,
    pricePaid: 0,
    currency: event.priceCurrency === 'GBP' ? 'GBP' : 'USD',
    amountLocal: 0,
    paymentStatus: 'paid',
    bookingStatus: 'active',
    paymentMethod: 'free',
    source: 'online',
    promoApplied: true,
    promoCode,
    billingName: fullName,
    billingEmail: ticketEmail,
    qrCode: orderId,
    barCode: orderId,
    termsAcceptedAt: now.toISOString(),
    ...(consent ? { marketingConsent: consent } : {}),
    ...(cleanRef(body.ref) ? { ref: cleanRef(body.ref) } : {}),
    createdAt: now.toISOString(),
    bookingDate: now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
  };
  const passes = Array.from({ length: quantity }, (_, i) => {
    const ticketNumber = `${orderId}-T${i + 1}`;
    return {
      path: `tickets/${ticketNumber}`,
      data: { id: ticketNumber, ticketNumber, bookingId: orderId, userId: user.uid, eventId, qrCode: ticketNumber, status: 'active', ...(assigned ? { seat: assigned.passLabels[i] } : {}) },
    };
  });
  const noticeId = `${orderId}-confirmed`;
  const saved = await createDocuments(sa, [
    { path: `bookings/${orderId}`, data: booking },
    ...passes,
    {
      path: `notifications/${noticeId}`,
      data: {
        id: noticeId,
        userId: user.uid,
        title: 'Booking Confirmed!',
        message: `Your booking ${orderId} is confirmed. Your tickets are under My tickets.`,
        read: false,
        createdAt: now.toISOString(),
      },
    },
  ]).catch(async (err) => {
    if (assigned) await releaseSeats(sa, eventId, orderId).catch(() => undefined);
    throw err;
  });
  if (saved === 'exists') {
    if (assigned) await releaseSeats(sa, eventId, orderId).catch(() => undefined);
    throw new PaymentError('Please try again.', 409);
  }
  console.log(`Free order ${orderId}: ${quantity} × ${selected.name} for ${eventId} with ${promoCode}.`);

  await countPromoUse(sa, promoCode, eventId, quantity).catch(() => undefined);
  const info = { orderId, eventId, quantity, tierName: selected.name, buyerName: fullName, ticketEmail };
  await emailOrganizerOfOrder(sa, mail, info, `Free (code ${promoCode})`, promoCode);

  const link = isGuestUid(user.uid) ? { ticketUrl: ticketUrl(sa, orderId) } : {};
  if (!mail) {
    console.error(`Free order ${orderId}: emails not sent — mail isn't set up.`);
    return { orderId, emailedTo: '', ...link };
  }
  const to = ticketEmail;
  const cc = EMAIL_RE.test(user.email) && user.email.toLowerCase() !== to.toLowerCase() ? user.email : '';
  let emailedTo = '';
  try {
    const ticket = parseTicket(
      {
        to,
        holderName: fullName,
        eventTitle: event.title,
        ...event.details,
        tierName: selected.name,
        quantity,
        orderId,
        seat: assigned?.label || '',
        code: orderId,
        amount: 'Free',
        message:
          `Thanks for booking with Jazba Tickets — your code ${promoCode} covered the full price, so there was nothing to pay. ` +
          (link.ticketUrl
            ? `Open, download or send your ticket to a friend any time from your private link (keep it to yourself): ${link.ticketUrl}`
            : 'You can also find this ticket any time under My tickets in your profile at jazbatickets.com.'),
      },
      true,
    );
    const { pdf, inline } = await ticketAttachments(ticket);
    const { subject, html } = buildTicketEmail(ticket);
    await sendEmail(mail, { to, cc, subject, html, attachments: [pdf, ...inline] });
    emailedTo = [to, cc].filter(Boolean).join(', ');
  } catch (err: any) {
    console.error(`Free order ${orderId}: ticket email failed:`, err?.message || err);
  }
  try {
    const adminUrl = `${origin}/admin/orders?order=${encodeURIComponent(orderId)}`;
    const line = (k: string, v: string) =>
      v ? `<tr><td style="padding:6px 12px 6px 0;color:#666;font-size:13px">${escapeHtml(k)}</td><td style="padding:6px 0;font-size:14px">${escapeHtml(v)}</td></tr>` : '';
    await sendEmail(mail, {
      to: NOTIFY_TO,
      subject: `New free order ${orderId} — ${promoCode} — ${event.title} — ${fullName}`,
      html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto">
        <h2 style="font-size:18px;margin:0 0 4px">New free order (code ${escapeHtml(promoCode)})</h2>
        <p style="font-size:13px;color:#666;margin:0 0 16px">The code covered the whole price, so nothing was charged.</p>
        <table style="border-collapse:collapse;width:100%">${[
          line('Order', orderId),
          line('Event', event.title),
          line('Package', selected.name),
          line('No. of tickets', String(quantity)),
          line('Seats', assigned?.label || ''),
          line('Buyer', fullName),
          line('Ticket emailed to', emailedTo || 'NOT SENT — please send this ticket manually'),
        ].join('')}</table>
        <p style="margin-top:20px"><a href="${escapeHtml(adminUrl)}" style="display:inline-block;background:#000;color:#ffed00;font-weight:700;font-size:13px;padding:10px 16px;text-decoration:none">Open in admin</a></p>
      </div>`,
      replyTo: to,
    });
  } catch (err: any) {
    console.error(`Free order ${orderId}: info@ notice failed:`, err?.message || err);
  }
  return { orderId, emailedTo, ...link };
}
