// One order or ticket, opened from its private link (ticketLink.ts) or from
// the buyer's account: see it, download it, send a ticket to a friend, move
// a guest order into an account, and review the event afterwards.
//
// Sending a ticket on retires the old one: its pass is cancelled and a new
// pass with its own QR code is made for the friend, in one step. So the old
// ticket can't be used as well, and the door scanner needs no new rules.
import { randomBytes } from 'node:crypto';
import { HttpError, type Account } from './adminAuth.js';
import { logActivity } from './activityLog.js';
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { commitWrites, createDocuments, getDocument, getDocumentVersion, queryDocuments, type DocData } from './firestoreAdmin.js';
import { daysUntil, eventLastDay, parseDay, placeTimeZone } from './eventDay.js';
import { isGuestUid } from './guest.js';
import { ADMIN_INBOX, SITE, layout, para, row } from './organizerEmails.js';
import { isValidEmail, sendEmail, type MailConfig } from './sendEmail.js';
import { ticketKeyMatches, ticketUrl } from './ticketLink.js';
import { buildTicketEmail, buildTicketPdf, parseTicket, ticketAttachments, type TicketFields } from './ticketEmail.js';
import { WP_EVENT_PREFIX } from './wordpressEvents.js';

const ID_RE = /^[A-Za-z0-9_-]{1,60}$/;
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export interface Opened {
  booking: DocData;
  passes: DocData[];
  /** Set when one sent ticket was opened, not the whole order. */
  pass: DocData | null;
  /** May send tickets, claim or review: the buyer (or their link). */
  owner: boolean;
}

const byNumber = (a: DocData, b: DocData) => a.id.localeCompare(b.id, undefined, { numeric: true });

/** The order or ticket, if this caller may see it. The same answer whether
 *  it doesn't exist or isn't theirs. */
export async function openTicket(sa: ServiceAccount, id: unknown, key: unknown, account: Account | null): Promise<Opened> {
  const no = new HttpError('This ticket link doesn’t work. Open the link in your email again, or sign in to see your tickets.', 404);
  if (typeof id !== 'string' || !ID_RE.test(id)) throw no;
  const withKey = ticketKeyMatches(sa, id, key);
  if (!withKey && !account) throw no;
  const booking = await getDocument(sa, `bookings/${id}`);
  if (booking) {
    const mine = !!account && (account.isAdmin || (!!booking.userId && booking.userId === account.uid));
    if (!withKey && !mine) throw no;
    const passes = await queryDocuments(sa, 'tickets', [{ field: 'bookingId', op: 'EQUAL', value: id }]);
    return { booking: { ...booking, id }, passes: passes.sort(byNumber), pass: null, owner: true };
  }
  const pass = await getDocument(sa, `tickets/${id}`);
  if (!pass || !withKey) throw no;
  const order = await getDocument(sa, `bookings/${pass.bookingId}`);
  if (!order) throw no;
  return { booking: { ...order, id: String(pass.bookingId) }, passes: [pass], pass, owner: false };
}

async function eventOf(sa: ServiceAccount, b: DocData): Promise<DocData | null> {
  const id = String(b.eventId || '');
  if (!id || id.startsWith(WP_EVENT_PREFIX) || !ID_RE.test(id.slice(0, 60))) return null;
  return getDocument(sa, `events/${id}`).catch(() => null);
}

export function factsOf(b: DocData, ev: DocData | null) {
  return {
    title: String(b.eventTitle || ev?.title || 'Jazba Tickets event'),
    date: String(b.eventDate || ev?.fullDate || [ev?.date, ev?.year].filter(Boolean).join(' ') || ''),
    time: String(b.eventTime || ev?.time || ev?.startTime || ''),
    venue: String(b.eventVenue || ev?.location || [ev?.venue, ev?.city].filter(Boolean).join(', ') || ''),
    image: String(b.eventImage || ev?.image || ''),
    category: String(ev?.category || ''),
  };
}

/** Days until the event's last day at the venue (NaN when not known). */
function daysLeft(b: DocData, ev: DocData | null, now = new Date()): number {
  const f = factsOf(b, ev);
  const day = (ev && eventLastDay(ev)) || parseDay(f.date);
  return daysUntil(day, placeTimeZone(f.venue), now);
}

export const wasSent = (p: DocData) => !!p.transferredTo;
/** Still the buyer's: not cancelled, not moved on. */
const isOwn = (p: DocData) => p.status !== 'cancelled' && !wasSent(p);
const isUsed = (p: DocData) => p.status === 'scanned' || (Number(p.peopleIn) || 0) > 0;
const isValidOrder = (b: DocData) => b.bookingStatus !== 'cancelled' && (b.paymentStatus === 'paid' || b.paymentMethod === 'complimentary');

/** Why a ticket can't be sent on, '' when it can. */
export function transferProblem(b: DocData, pass: DocData, days: number): string {
  if (b.bookingStatus === 'cancelled' || pass.status === 'cancelled') return 'This ticket is cancelled.';
  if (!isValidOrder(b)) return 'Tickets can be sent once the payment is confirmed.';
  if (isUsed(pass)) return 'This ticket has already been used at the door.';
  if (days < 0) return 'The event is over.';
  return '';
}

export async function ticketView(sa: ServiceAccount, o: Opened) {
  const { booking: b, pass } = o;
  const ev = await eventOf(sa, b);
  const f = factsOf(b, ev);
  const days = daysLeft(b, ev);
  const active = o.passes.filter((p) => p.status !== 'cancelled');
  const cancelled = b.bookingStatus === 'cancelled' || (pass ? pass.status === 'cancelled' : o.passes.length > 0 && active.length === 0);
  // The order's other ticket types, each a ticket of its own.
  const siblings = o.owner && b.orderGroup ? (await queryDocuments(sa, 'bookings', [{ field: 'orderGroup', op: 'EQUAL', value: b.orderGroup }]).catch(() => [])).filter((x) => x.id !== b.id && x.userId === b.userId) : [];
  const review = o.owner && days < 0 ? await getDocument(sa, `reviews/${b.id}`).catch(() => null) : null;
  return {
    id: pass ? pass.id : b.id,
    orderId: b.id,
    kind: pass ? 'ticket' : 'order',
    eventId: String(b.eventId || ''),
    event: f,
    tierName: String(b.tierName || b.ticketType || 'Ticket'),
    holderName: String((pass ? pass.holderName : b.billingName) || 'Guest'),
    quantity: pass ? 1 : o.passes.length ? active.filter(isOwn).length : Math.max(1, Number(b.quantity) || 1),
    seat: String((pass ? pass.seat : b.seat) || ''),
    cancelled,
    paid: isValidOrder(b) || cancelled,
    past: days < 0,
    guest: o.owner && isGuestUid(b.userId),
    passes: o.owner
      ? active.map((p) => ({
          id: p.id,
          seat: String(p.seat || ''),
          used: isUsed(p),
          sentTo: wasSent(p) ? { name: String(p.holderName || ''), email: String(p.holderEmail || '') } : null,
          problem: transferProblem(b, p, days),
        }))
      : [],
    others: siblings.sort(byNumber).map((x) => ({ id: x.id, label: `${x.quantity} × ${x.tierName || x.ticketType || 'Ticket'}`, url: ticketUrl(sa, x.id) })),
    canReview: o.owner && isValidOrder(b) && days < 0 && !review,
    reviewed: !!review,
  };
}

function fields(b: DocData, ev: DocData | null, over: Partial<Record<keyof TicketFields, unknown>>): TicketFields {
  const f = factsOf(b, ev);
  return parseTicket(
    {
      to: '', holderName: b.billingName, eventTitle: f.title, category: f.category, date: f.date, time: f.time, venue: f.venue, image: f.image,
      tierName: b.tierName || b.ticketType || 'General admission', quantity: b.quantity, orderId: b.id, code: b.id, seat: b.seat || '', amount: '', message: '',
      ...over,
    },
    false,
  );
}

/** What the PDF of an order or a sent ticket shows. */
export async function pdfFields(sa: ServiceAccount, o: Opened): Promise<TicketFields> {
  const { booking: b, pass } = o;
  if (b.bookingStatus === 'cancelled' || pass?.status === 'cancelled') throw new HttpError('This ticket was cancelled.', 410);
  const ev = await eventOf(sa, b);
  if (pass) return fields(b, ev, { holderName: pass.holderName, quantity: 1, orderId: pass.id, code: pass.id, seat: pass.seat || '' });
  const own = o.passes.filter(isOwn);
  if (o.passes.length && !own.length) throw new HttpError('You’ve sent all the tickets in this order to other people.', 410);
  const moved = o.passes.some(wasSent);
  return fields(b, ev, {
    quantity: own.length || b.quantity,
    // Some seats went to a friend: name only the ones still here.
    seat: moved ? own.map((p) => p.seat).filter(Boolean).join(', ') : b.seat || '',
  });
}

export async function ticketPdf(sa: ServiceAccount, o: Opened): Promise<Uint8Array> {
  return buildTicketPdf(await pdfFields(sa, o));
}

/** Send one ticket to someone, or take a sent one back (`to` null). */
export async function movePass(
  sa: ServiceAccount,
  mail: MailConfig | null,
  o: Opened,
  passId: unknown,
  to: { name: unknown; email: unknown } | null,
): Promise<{ id: string; emailed: boolean }> {
  if (!o.owner) throw new HttpError('Only the person who booked can send this ticket on.', 403);
  const b = o.booking;
  if (!o.passes.some((p) => p.id === passId)) throw new HttpError('That ticket isn’t in this order.', 404);
  const found = await getDocumentVersion(sa, `tickets/${passId}`);
  if (!found || found.doc.bookingId !== b.id) throw new HttpError('That ticket isn’t in this order.', 404);
  const old = found.doc;
  const ev = await eventOf(sa, b);
  const problem = transferProblem(b, old, daysLeft(b, ev));
  if (problem) throw new HttpError(problem, 409);
  const name = to ? str(to.name, 80) : '';
  const email = to ? str(to.email, 200).toLowerCase() : '';
  if (to && !name) throw new HttpError('Enter your friend’s name.');
  if (to && !isValidEmail(email)) throw new HttpError('That email address doesn’t look right.');
  if (!to && !wasSent(old)) throw new HttpError('That ticket is already yours.', 409);
  if (to && !mail) throw new HttpError('Tickets can’t be emailed right now. Please try again later.', 503);
  if (Number(old.moves || 0) >= 5) throw new HttpError('This ticket has been moved too many times. Please email info@jazbatickets.com.', 409);

  const now = new Date().toISOString();
  const base = String(old.basePass || old.id);
  const id = `${base}-${randomBytes(4).toString('hex').toUpperCase()}`;
  const { transferredTo: _a, transferredAt: _b, transferredBy: _c, holderName: _d, holderEmail: _e, cancelledAt: _f, movedTo: _g, ...keep } = old;
  await commitWrites(sa, [
    { patch: { path: `tickets/${old.id}`, data: { status: 'cancelled', cancelledAt: now, movedTo: id }, ifUpdateTime: found.updateTime } },
    {
      create: {
        path: `tickets/${id}`,
        data: {
          ...keep,
          id, ticketNumber: id, qrCode: id, basePass: base, status: 'active', moves: (Number(old.moves) || 0) + 1,
          ...(to ? { transferredTo: email, transferredAt: now, transferredBy: String(b.billingEmail || ''), holderName: name, holderEmail: email } : {}),
        },
      },
    },
  ]).catch((err: any) => {
    if (err?.message === 'changed' || err?.message === 'exists') throw new HttpError('This ticket changed a moment ago. Please refresh and try again.', 409);
    throw err;
  });
  await logActivity(sa, {
    by: String(b.billingEmail || 'Buyer'),
    byUid: String(b.userId || ''),
    actor: 'buyer',
    action: to ? 'ticket.transfer' : 'ticket.return',
    summary: to ? `Sent ticket ${old.id} to ${name}` : `Took back ticket ${old.id}`,
    orderId: b.id,
    eventId: String(b.eventId || ''),
    organizerId: String(ev?.organizerId || ''),
    details: { newTicket: id },
  });
  if (!to || !mail) return { id, emailed: false };

  let emailed = false;
  try {
    const from = String(b.billingName || 'A friend');
    const f = fields(b, ev, {
      to: email, holderName: name, quantity: 1, orderId: id, code: id, seat: old.seat || '',
      message: `${from} has sent you this ticket. It is yours to use: show the QR code at the door. If ${from} cancels the order or takes the ticket back, it stops working.\n\nSee it any time from your private link: ${ticketUrl(sa, id)}`,
    });
    const { pdf, inline } = await ticketAttachments(f);
    const { html } = buildTicketEmail(f);
    await sendEmail(mail, { to: email, subject: `${from} sent you a ticket — ${f.eventTitle}`, html, attachments: [pdf, ...inline], replyTo: ADMIN_INBOX });
    emailed = true;
  } catch (err: any) {
    console.error(`Ticket ${id}: transfer email failed:`, err?.message || err);
  }
  const buyer = String(b.billingEmail || '');
  if (isValidEmail(buyer)) {
    const title = factsOf(b, ev).title;
    await sendEmail(mail, {
      to: buyer,
      subject: `You sent a ticket to ${name} — ${title}`,
      html: layout(
        `Your ticket went to ${name}`,
        para(`We’ve sent one of your tickets for ${title} to ${name} (${email}). That ticket now has a new QR code, so your old one for it no longer works.`) +
          para('Any other tickets in your order still work as before. Didn’t do this? Reply to this email straight away.') +
          `<table style="border-collapse:collapse;width:100%">${row('Order', b.id)}</table>`,
        { label: 'See your order', href: ticketUrl(sa, b.id) },
      ),
      replyTo: ADMIN_INBOX,
    }).catch((err: any) => console.error(`Ticket ${id}: notice to the buyer failed:`, err?.message || err));
  }
  return { id, emailed };
}

/** Move an order bought as a guest into the signed-in account. */
export async function claimOrder(sa: ServiceAccount, o: Opened, account: Account): Promise<void> {
  if (!o.owner) throw new HttpError('Only the person who booked can do that.', 403);
  if (isGuestUid(account.uid)) throw new HttpError('Please sign in first.', 401);
  if (o.booking.userId === account.uid) return;
  if (!isGuestUid(o.booking.userId)) throw new HttpError('This order is already in an account.', 409);
  const guest = o.booking.userId;
  const group = o.booking.orderGroup
    ? await queryDocuments(sa, 'bookings', [{ field: 'orderGroup', op: 'EQUAL', value: o.booking.orderGroup }])
    : [o.booking];
  const orders = group.filter((b) => b.userId === guest);
  const passes = orders.length
    ? await queryDocuments(sa, 'tickets', [{ field: 'bookingId', op: 'IN', value: orders.map((b) => b.id) }])
    : [];
  await commitWrites(sa, [
    ...orders.map((b) => ({ patch: { path: `bookings/${b.id}`, data: { userId: account.uid, claimedAt: new Date().toISOString() } } })),
    ...passes.filter((p) => p.userId === guest).map((p) => ({ patch: { path: `tickets/${p.id}`, data: { userId: account.uid } } })),
  ]);
}

/** "Ayesha Khan" → "Ayesha K." */
export function publicName(name: string): string {
  const [first, ...rest] = name.split(/\s+/).filter(Boolean);
  return first ? `${first.slice(0, 30)}${rest.length ? ` ${rest[rest.length - 1][0].toUpperCase()}.` : ''}` : 'Guest';
}

/** One review per order, after the event, by the person who bought it. */
export async function addReview(sa: ServiceAccount, mail: MailConfig | null, o: Opened, body: any): Promise<void> {
  if (!o.owner) throw new HttpError('Only the person who booked can review this event.', 403);
  const b = o.booking;
  const ev = await eventOf(sa, b);
  if (!isValidOrder(b)) throw new HttpError('Only people with a valid ticket can review this event.', 403);
  if (!(daysLeft(b, ev) < 0)) throw new HttpError('You can review the event once it has happened.', 409);
  const rating = Number(body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError('Choose between 1 and 5 stars.');
  const words = typeof body.text === 'string' ? body.text.trim().slice(0, 1500) : '';
  const title = factsOf(b, ev).title;
  const made = await createDocuments(sa, [
    {
      path: `reviews/${b.id}`,
      data: {
        id: b.id, orderId: b.id, eventId: String(b.eventId || ''), eventTitle: title, organizerId: String(ev?.organizerId || ''),
        rating, text: words, name: publicName(String(b.billingName || '')), status: 'pending', createdAt: new Date().toISOString(),
      },
    },
  ]);
  if (made === 'exists') throw new HttpError('You’ve already reviewed this event. Thank you!', 409);
  if (mail) {
    await sendEmail(mail, {
      to: ADMIN_INBOX,
      subject: `New review to check — ${title}`,
      html: layout('A new review is waiting', `<table style="border-collapse:collapse;width:100%">${[row('Event', title), row('Stars', `${rating} of 5`), row('Review', words), row('Order', b.id)].join('')}</table>`, { label: 'Check reviews', href: `${SITE}/admin/reviews` }),
    }).catch((err: any) => console.error('Review notice failed:', err?.message || err));
  }
}
