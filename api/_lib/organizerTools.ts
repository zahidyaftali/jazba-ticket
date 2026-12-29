// What an organiser can do from their portal that needs the server: door
// staff logins for their own events, tickets they issue themselves (guest
// list, complimentary), resending a buyer's ticket, cancelling a ticket they
// issued, and their events' waitlists. Every action checks the event belongs
// to the organiser. An admin can act for any organiser (organizerId).
import { HttpError, type Account } from './adminAuth.js';
import { createAuthUser, deleteAuthUser, setAuthPassword, type ServiceAccount } from './firebaseAuthUsers.js';
import {
  commitWrites, createDocuments, deleteDocument, getDocument, getDocumentVersion, latestDocuments, patchDocument, queryDocuments, type DocData,
} from './firestoreAdmin.js';
import { createOrganizerPromo, deleteOrganizerPromo, setOrganizerPromoActive, updateOrganizerPromo } from './organizerPromos.js';
import { eventAvailability, eventTiers } from './availability.js';
import { releaseSeats, syncOrderSeats, takeSeats, type SeatAssignment } from './seating.js';
import { newOrderId } from './orderId.js';
import { buildTicketEmail, parseTicket, ticketAttachments } from './ticketEmail.js';
import { EMAIL_RE, escapeHtml, sendEmail, type MailConfig } from './sendEmail.js';
import { ADMIN_INBOX, SITE, eventDateLine, layout, para, row } from './organizerEmails.js';
import { resolveOrganizer, savePayoutDetails, verifyPayoutDetails } from './payoutDetails.js';
import { activityForOrganizer, logActivity } from './activityLog.js';
import {
  PROCESSING_TIMEOUT_MS, accessFor, applyTicketSetup, cleanTicketSetup, createRequest, describeTicketChanges, emailDecision, listRequests,
  setAccess, soldCounts, ticketFingerprint, ticketSetupProblem, type RequestType,
} from './organizerAccess.js';
import { formatMinor, refundOrder, type RefundMode } from './refunds.js';

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const UID_RE = /^[A-Za-z0-9]{1,128}$/;
const DEFAULT_TIER_NAMES: Record<string, string> = { general: 'General admission', vip: 'VIP', elite: 'Elite' };

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Whose portal this is: the organiser's own, or (for an admin) the one named. */
export function targetOrganizer(account: Account, body: any): string {
  if (account.isAdmin && typeof body.organizerId === 'string' && ID_RE.test(body.organizerId)) return body.organizerId;
  if (account.isOrganizer) return account.uid;
  throw new HttpError('Your organiser account hasn’t been approved yet.', 403);
}

async function ownEvent(sa: ServiceAccount, organizerId: string, eventId: unknown): Promise<DocData> {
  const id = typeof eventId === 'string' ? eventId : '';
  if (!ID_RE.test(id)) throw new HttpError('Choose one of your events.');
  const ev = await getDocument(sa, `events/${id}`);
  if (!ev || ev.organizerId !== organizerId) throw new HttpError('That isn’t one of your events.', 403);
  return { ...ev, id };
}

async function ownEvents(sa: ServiceAccount, organizerId: string, ids: unknown): Promise<string[]> {
  if (!Array.isArray(ids)) return [];
  const clean = [...new Set(ids.filter((x): x is string => typeof x === 'string' && ID_RE.test(x)))];
  if (clean.length > 50) throw new HttpError('Choose at most 50 events.');
  for (const id of clean) await ownEvent(sa, organizerId, id);
  return clean;
}

export function tierName(ev: DocData, tier: string): string {
  const opt = Array.isArray(ev.ticketOptions) ? ev.ticketOptions.find((o: any) => o?.id === tier) : null;
  return String(opt?.name || DEFAULT_TIER_NAMES[tier] || tier);
}

export function eventDetails(ev: DocData) {
  return {
    title: String(ev.title || 'Event'),
    date: String(ev.fullDate || [ev.date, ev.year].filter(Boolean).join(' ') || ''),
    time: String(ev.time || ev.startTime || ''),
    venue: String(ev.location || [ev.venue, ev.city].filter(Boolean).join(', ') || ''),
    image: String(ev.image || ev.bannerImage || ''),
    category: String(ev.category || ''),
  };
}

// ── Door staff ────────────────────────────────────────────────────────────

async function ownedStaff(sa: ServiceAccount, organizerId: string, uid: unknown): Promise<{ uid: string; profile: DocData; access: DocData }> {
  const id = typeof uid === 'string' ? uid : '';
  if (!UID_RE.test(id)) throw new HttpError('Unknown login.');
  const [profile, access] = await Promise.all([getDocument(sa, `users/${id}`), getDocument(sa, `doorStaff/${id}`)]);
  if (!profile || profile.role !== 'staff' || !access || access.ownerId !== organizerId) {
    throw new HttpError('That door staff login isn’t one of yours.', 403);
  }
  return { uid: id, profile, access };
}

function passwordFrom(v: unknown): string {
  const p = typeof v === 'string' ? v : '';
  if (p.length < 8) throw new HttpError('The password needs at least 8 characters.');
  if (p.length > 128) throw new HttpError('That password is too long.');
  return p;
}

export async function listStaff(sa: ServiceAccount, organizerId: string) {
  const access = await queryDocuments(sa, 'doorStaff', [{ field: 'ownerId', op: 'EQUAL', value: organizerId }]);
  const rows = await Promise.all(
    access.map(async (a) => {
      const p = await getDocument(sa, `users/${a.id}`).catch(() => null);
      if (!p || p.role !== 'staff') return null;
      return {
        uid: a.id,
        name: String(p.name || ''),
        email: String(p.email || ''),
        status: String(p.status || 'active'),
        events: Array.isArray(a.events) ? a.events : [],
        createdAt: String(p.createdAt || ''),
      };
    }),
  );
  return rows.filter(Boolean);
}

// ── Issuing tickets ───────────────────────────────────────────────────────

export async function emailTicket(mail: MailConfig, booking: DocData, ev: DocData, to: string, message: string) {
  const d = eventDetails(ev);
  const t = parseTicket(
    {
      to,
      holderName: booking.billingName,
      eventTitle: d.title,
      category: d.category,
      date: d.date,
      time: d.time,
      venue: d.venue,
      tierName: booking.tierName,
      quantity: booking.quantity,
      orderId: booking.id,
      seat: booking.seat || '',
      code: booking.id,
      amount:
        booking.paymentMethod === 'complimentary'
          ? 'Complimentary'
          : booking.paymentMethod === 'free'
            ? 'Free'
            : booking.source === 'door' && typeof booking.amountText === 'string'
              ? `${booking.amountText}, paid at the door`
              : '',
      message,
      image: d.image,
    },
    true,
  );
  const { subject, html } = buildTicketEmail(t);
  const { pdf, inline } = await ticketAttachments(t);
  await sendEmail(mail, { to: t.to, subject, html, attachments: [pdf, ...inline], replyTo: ADMIN_INBOX });
}

/** A guest ticket as asked for, checked (also before a request is sent, so
 *  the Jazba team isn't asked for something that can't be done). */
async function checkIssueInput(sa: ServiceAccount, organizerId: string, body: any) {
  const ev = await ownEvent(sa, organizerId, body.eventId);
  if (ev.status === 'cancelled') throw new HttpError('This event is cancelled.');
  const tier = str(body.tier, 64);
  if (!eventTiers(ev).some((t) => t.id === tier)) throw new HttpError('Choose one of the event’s ticket types.');
  const quantity = Math.floor(Number(body.quantity));
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) throw new HttpError('Issue between 1 and 50 tickets at a time.');
  const name = str(body.name, 120);
  const email = str(body.email, 200).toLowerCase();
  const phone = str(body.phone, 40);
  const note = str(body.note, 500);
  if (!name) throw new HttpError('Enter the guest’s name.');
  if (email && !EMAIL_RE.test(email)) throw new HttpError('That email address doesn’t look right.');
  if (body.send && !email) throw new HttpError('Add an email address to send the ticket.');

  const avail = await eventAvailability(sa, ev.id, ev);
  const left = avail ? (avail.tiers[tier]?.left ?? avail.left) : null;
  if (left !== null && quantity > left) {
    throw new HttpError(left <= 0 ? 'That ticket type is sold out.' : `Only ${left} left of that ticket type.`, 409);
  }
  return { ev, tier, quantity, name, email, phone, note, send: !!body.send && !!email };
}

export async function issueTicket(sa: ServiceAccount, mail: MailConfig | null, organizerId: string, by: string, body: any) {
  const { ev, tier, quantity, name, email, phone, note } = await checkIssueInput(sa, organizerId, body);
  const d = eventDetails(ev);
  const now = new Date();
  let orderId = newOrderId('JZ');
  for (let i = 0; i < 4 && (await getDocument(sa, `bookings/${orderId}`)); i++) orderId = newOrderId('JZ');
  const options: any[] = Array.isArray(ev.ticketOptions) ? ev.ticketOptions : [];
  const assigned: SeatAssignment | null = ev.seating === true
    ? await takeSeats(sa, ev.id, { id: orderId, status: 'sold', tier, quantity, groupSize: Number(options.find((o) => o?.id === tier)?.groupSize) || 1, name })
    : null;
  const booking: DocData = {
    id: orderId,
    bookingNumber: orderId,
    orderId,
    eventId: ev.id,
    eventTitle: d.title,
    eventDate: d.date,
    eventTime: d.time,
    eventVenue: d.venue,
    eventImage: d.image,
    userId: '',
    ticketType: tier,
    tier,
    tierName: tierName(ev, tier),
    quantity,
    amount: 0,
    pricePaid: 0,
    currency: 'USD',
    amountLocal: 0,
    paymentStatus: 'paid',
    bookingStatus: 'active',
    paymentMethod: 'complimentary',
    qrCode: orderId,
    barCode: orderId,
    seat: assigned?.label || '',
    ...(assigned ? { seats: assigned.seats } : {}),
    createdAt: now.toISOString(),
    bookingDate: now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
    billingName: name,
    billingEmail: email,
    billingPhone: phone,
    promoApplied: false,
    source: 'organizer',
    issuedBy: by,
    note,
  };
  const passes = Array.from({ length: quantity }, (_, i) => {
    const ticketNumber = `${orderId}-T${i + 1}`;
    return { path: `tickets/${ticketNumber}`, data: { id: ticketNumber, ticketNumber, bookingId: orderId, userId: '', eventId: ev.id, qrCode: ticketNumber, status: 'active', ...(assigned ? { seat: assigned.passLabels[i] } : {}) } };
  });
  const result = await createDocuments(sa, [{ path: `bookings/${orderId}`, data: booking }, ...passes]).catch(async (err) => {
    if (assigned) await releaseSeats(sa, ev.id, orderId).catch(() => undefined);
    throw err;
  });
  if (result === 'exists') {
    if (assigned) await releaseSeats(sa, ev.id, orderId).catch(() => undefined);
    throw new HttpError('Please try again.', 409);
  }

  let emailed = false;
  if (body.send && email && mail) {
    try {
      await emailTicket(mail, booking, ev, email, `${name}, here is your ticket for ${d.title}. Show the QR code at the door — on your phone or printed.`);
      emailed = true;
      await patchDocument(sa, `bookings/${orderId}`, { emailedAt: new Date().toISOString(), emailedTo: email }).catch(() => undefined);
    } catch (err: any) {
      console.error(`Organiser ticket ${orderId}: email failed:`, err?.message || err);
    }
  }
  return { orderId, emailed };
}

async function ownOrder(sa: ServiceAccount, organizerId: string, orderId: unknown): Promise<{ booking: DocData; ev: DocData }> {
  const id = typeof orderId === 'string' ? orderId : '';
  if (!ID_RE.test(id)) throw new HttpError('Unknown order.');
  const booking = await getDocument(sa, `bookings/${id}`);
  if (!booking) throw new HttpError('Order not found.', 404);
  const ev = await ownEvent(sa, organizerId, booking.eventId);
  return { booking: { ...booking, id }, ev };
}

export async function resendTicket(sa: ServiceAccount, mail: MailConfig | null, organizerId: string, body: any) {
  if (!mail) throw new HttpError('Email isn’t set up on the server yet.', 503);
  const { booking, ev } = await ownOrder(sa, organizerId, body.orderId);
  if (booking.bookingStatus === 'cancelled') throw new HttpError('This order is cancelled.');
  const to = str(body.to, 200).toLowerCase() || String(booking.billingEmail || '').toLowerCase();
  if (!EMAIL_RE.test(to)) throw new HttpError('Add an email address to send the ticket to.');
  await emailTicket(mail, booking, ev, to, `Here is your ticket for ${eventDetails(ev).title} again. Show the QR code at the door — on your phone or printed.`);
  await patchDocument(sa, `bookings/${booking.id}`, { emailedAt: new Date().toISOString(), emailedTo: to }).catch(() => undefined);
  return { sentTo: to };
}

/** Cancel a ticket the organiser issued themselves (never a paid order —
 *  refunds go through the Jazba team). */
export async function cancelIssuedTicket(sa: ServiceAccount, organizerId: string, body: any) {
  const { booking } = await ownOrder(sa, organizerId, body.orderId);
  if (booking.source !== 'organizer' || booking.paymentMethod !== 'complimentary') {
    throw new HttpError('Only tickets you issued yourself can be cancelled here. For paid orders, email info@jazbatickets.com.', 403);
  }
  const passes = await queryDocuments(sa, 'tickets', [{ field: 'bookingId', op: 'EQUAL', value: booking.id }]);
  if (passes.some((p) => p.status === 'scanned' || (Number(p.peopleIn) || 0) > 0)) throw new HttpError('Someone has already been checked in on this ticket.', 409);
  await patchDocument(sa, `bookings/${booking.id}`, { bookingStatus: 'cancelled', cancelledAt: new Date().toISOString() });
  await Promise.all(passes.map((p) => patchDocument(sa, `tickets/${p.id}`, { status: 'cancelled' }).catch(() => undefined)));
  if (booking.seats) await syncOrderSeats(sa, booking.eventId, booking.id);
  return { cancelled: true };
}

// ── Organiser permissions and requests (api/_lib/organizerAccess.ts) ─────

/** An event is "live" once it has been on sale: changing what buyers pay
 *  then needs the organiser's 'direct' permission or Jazba's approval. */
const hasBeenOnSale = (ev: DocData) => ev.status === 'published' || ev.status === 'completed' || ev.everPublished === true;

async function saveTickets(sa: ServiceAccount, mail: MailConfig | null, account: Account, organizerId: string, body: any) {
  const ev = await ownEvent(sa, organizerId, body.eventId);
  if (ev.status === 'cancelled') throw new HttpError('This event is cancelled.');
  const setup = cleanTicketSetup(ev, body);
  const lines = describeTicketChanges(ev, setup);
  if (!lines.length) return { changed: false, applied: false, lines };
  const bookings = await queryDocuments(sa, 'bookings', [{ field: 'eventId', op: 'EQUAL', value: ev.id }]);
  const problem = ticketSetupProblem(setup, soldCounts(bookings));
  if (problem) throw new HttpError(problem, 409);
  const title = String(ev.title || 'Event');
  const by = account.email || account.uid;
  const live = hasBeenOnSale(ev);
  const direct = account.isAdmin || !live || (await accessFor(sa, organizerId)).tickets === 'direct';
  if (!direct) {
    const req = await createRequest(sa, mail, account, {
      type: 'tickets',
      organizerId,
      ev,
      summary: `Change the tickets for “${title}”`,
      lines,
      payload: { ticketOptions: setup.ticketOptions, capacity: setup.capacity, priceCurrency: setup.priceCurrency },
      fingerprint: ticketFingerprint(ev),
    });
    return { changed: true, applied: false, requestId: req.id, lines };
  }
  await applyTicketSetup(sa, ev, setup, by);
  await logActivity(sa, {
    by,
    byUid: account.uid,
    actor: account.isAdmin ? 'admin' : 'organizer',
    action: 'event.tickets',
    summary: `Changed the tickets for “${title}”: ${lines.join('; ')}`,
    eventId: ev.id,
    organizerId,
  });
  // On sale already: the Jazba team hears about every price change.
  if (live && !account.isAdmin && mail) {
    await sendEmail(mail, {
      to: ADMIN_INBOX,
      subject: `Tickets changed on a live event — ${title}`,
      html: layout(
        `Tickets changed: ${title}`,
        para(`${by} changed the tickets on this event, which is on sale (they’re allowed to without approval).`) +
          `<ul style="font-size:14px;line-height:1.6;padding-left:18px">${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>`,
        { label: 'Open the event', href: `${SITE}/admin/events` },
      ),
    }).catch((err: any) => console.error('Ticket change notice failed:', err?.message || err));
  }
  return { changed: true, applied: true, lines };
}

async function guestTickets(sa: ServiceAccount, mail: MailConfig | null, account: Account, organizerId: string, body: any) {
  const by = account.email || account.uid;
  if (account.isAdmin || (await accessFor(sa, organizerId)).comps === 'direct') return issueTicket(sa, mail, organizerId, by, body);
  const input = await checkIssueInput(sa, organizerId, body);
  const tierLabel = tierName(input.ev, input.tier);
  const req = await createRequest(sa, mail, account, {
    type: 'comps',
    organizerId,
    ev: input.ev,
    summary: `Issue ${input.quantity} × ${tierLabel} to ${input.name}${input.email ? ` (${input.email})` : ''} for “${String(input.ev.title || 'Event')}”`,
    lines: [input.note ? `Note: ${input.note}` : '', input.send ? 'Email the ticket to the guest' : 'Don’t email it — the organiser hands it out'].filter(Boolean),
    payload: {
      eventId: input.ev.id,
      tier: input.tier,
      quantity: input.quantity,
      name: input.name,
      email: input.email,
      phone: input.phone,
      note: input.note,
      send: input.send,
    },
  });
  return { requested: true, requestId: req.id };
}

function refundChoice(body: any, booking: DocData): { mode: RefundMode; amount?: number; reason: string; cancel: boolean; label: string } {
  const mode: RefundMode = body.mode === 'less-fee' || body.mode === 'custom' ? body.mode : 'full';
  const reason = str(body.reason, 300);
  if (!reason) throw new HttpError('Say why you’re refunding — the buyer sees it in their email.');
  const currency = String(booking.currency || 'USD').toUpperCase();
  let amount: number | undefined;
  if (mode === 'custom') {
    amount = Math.round(Number(body.amount) * 100) / 100;
    if (!(amount > 0)) throw new HttpError('Enter the amount to refund.');
    const paid = Number(booking.amountLocal) || 0;
    if (paid > 0 && amount > paid) throw new HttpError(`That’s more than the order paid (${formatMinor(Math.round(paid * 100), currency)}).`);
  }
  const label =
    mode === 'full' ? 'a full refund' : mode === 'less-fee' ? 'a refund less the 10% admin fee' : `a refund of ${formatMinor(Math.round(amount! * 100), currency)}`;
  return { mode, amount, reason, cancel: body.cancel !== false, label };
}

async function refundForOrganizer(sa: ServiceAccount, mail: MailConfig | null, account: Account, organizerId: string, body: any) {
  const { booking, ev } = await ownOrder(sa, organizerId, body.orderId);
  if (booking.paymentMethod !== 'stripe') {
    throw new HttpError(`Only card orders can be refunded from the portal. For order ${booking.id}, email ${ADMIN_INBOX}.`);
  }
  if (booking.paymentStatus !== 'paid') throw new HttpError('This order isn’t paid, so there’s nothing to refund.');
  if (booking.refundStatus === 'refunded') throw new HttpError('This order has been refunded in full already.');
  const choice = refundChoice(body, booking);
  const by = account.email || account.uid;
  if (account.isAdmin || (await accessFor(sa, organizerId)).refunds === 'direct') {
    const secretKey = process.env.STRIPE_SECRET_KEY;
    if (!secretKey) throw new HttpError('Card payments aren’t set up on the server.', 500);
    const result = await refundOrder(
      sa,
      mail,
      secretKey,
      { uid: account.uid, email: by, actor: account.isAdmin ? 'admin' : 'organizer' },
      { orderId: booking.id, mode: choice.mode, amount: choice.amount, cancel: choice.cancel, notify: true, reason: choice.reason },
    );
    if (!account.isAdmin && mail) {
      await sendEmail(mail, {
        to: ADMIN_INBOX,
        subject: `Organiser refund — ${formatMinor(Math.round(result.refunded * 100), result.currency)} — order ${booking.id}`,
        html: layout(
          'An organiser made a refund',
          para(`${by} refunded order ${booking.id} for “${String(ev.title || '')}” from their portal (they’re allowed to without approval).`) +
            `<table style="border-collapse:collapse;width:100%">${[
              row('Refunded', formatMinor(Math.round(result.refunded * 100), result.currency)),
              row('Tickets cancelled', result.cancelled ? 'Yes' : 'No'),
              row('Reason', choice.reason),
            ].join('')}</table>`,
        ),
      }).catch((err: any) => console.error('Organiser refund notice failed:', err?.message || err));
    }
    return { done: true, result };
  }
  const buyer = String(booking.billingName || booking.billingEmail || 'the buyer');
  const req = await createRequest(sa, mail, account, {
    type: 'refund',
    organizerId,
    ev,
    orderId: booking.id,
    summary: `Give order ${booking.id} (${buyer}) ${choice.label}${choice.cancel ? ' and cancel its tickets' : ''}`,
    lines: [
      `Reason (the buyer sees this): ${choice.reason}`,
      `Order: ${Number(booking.quantity) || 1} × ${String(booking.tierName || booking.ticketType || 'Ticket')}`,
      Number(booking.amountLocal) > 0 ? `Paid: ${formatMinor(Math.round(Number(booking.amountLocal) * 100), String(booking.currency || 'USD'))}` : '',
    ].filter(Boolean),
    payload: { orderId: booking.id, mode: choice.mode, amount: choice.amount ?? null, cancel: choice.cancel, reason: choice.reason },
  });
  return { requested: true, requestId: req.id };
}

async function withdrawRequest(sa: ServiceAccount, account: Account, organizerId: string, body: any) {
  const id = str(body.requestId, 80);
  const r = id && /^REQ-[A-Za-z0-9-]+$/.test(id) ? await getDocument(sa, `requests/${id}`) : null;
  if (!r || r.organizerId !== organizerId) throw new HttpError('Request not found.', 404);
  if (r.status !== 'open') throw new HttpError('This request has already been dealt with.', 409);
  const by = account.email || account.uid;
  await patchDocument(sa, `requests/${id}`, { status: 'withdrawn', decidedAt: new Date().toISOString(), decidedBy: by, decisionNote: 'Withdrawn' });
  await logActivity(sa, {
    by,
    byUid: account.uid,
    actor: account.isAdmin ? 'admin' : 'organizer',
    action: 'request.withdraw',
    summary: `Withdrew the request: ${String(r.summary || '')}`,
    orderId: String(r.orderId || ''),
    eventId: String(r.eventId || ''),
    organizerId,
  });
  return { withdrawn: true };
}

/** An admin approves (and so carries out) or declines a request. */
async function decideRequest(sa: ServiceAccount, mail: MailConfig | null, account: Account, body: any) {
  if (!account.isAdmin) throw new HttpError('Only the Jazba team can approve requests.', 403);
  const id = str(body.requestId, 80);
  const found = id && /^REQ-[A-Za-z0-9-]+$/.test(id) ? await getDocumentVersion(sa, `requests/${id}`) : null;
  if (!found) throw new HttpError('Request not found.', 404);
  const r = found.doc;
  const stuck = r.status === 'processing' && Date.now() - Date.parse(String(r.processingAt || '')) > PROCESSING_TIMEOUT_MS;
  if (r.status !== 'open' && !stuck) {
    throw new HttpError(r.status === 'processing' ? 'Someone is approving this request right now.' : 'This request has already been dealt with.', 409);
  }
  const approve = body.approve === true;
  const note = str(body.note, 500);
  const by = account.email || account.uid;
  const organizerId = String(r.organizerId || '');
  const type = r.type as RequestType;
  if (!approve && !note) throw new HttpError('Say why it’s declined — the organiser sees this.');

  // Claim it first, so a second click (or a second admin) can't carry it out twice.
  try {
    await commitWrites(sa, [{ patch: { path: `requests/${id}`, data: { status: 'processing', processingAt: new Date().toISOString(), processingBy: by }, ifUpdateTime: found.updateTime } }]);
  } catch (err: any) {
    if (err instanceof HttpError && err.message === 'changed') throw new HttpError('Someone else is dealing with this request. Refresh the list.', 409);
    throw err;
  }

  let result = '';
  if (approve) {
    try {
      const p: any = r.payload || {};
      if (type === 'tickets') {
        const ev = await getDocument(sa, `events/${String(r.eventId || '')}`);
        if (!ev) throw new HttpError('The event no longer exists.', 404);
        if (ticketFingerprint(ev) !== r.fingerprint) {
          throw new HttpError('The tickets on this event have changed since this request was sent. Decline it and ask the organiser to send it again.', 409);
        }
        const setup = cleanTicketSetup(ev, p);
        const bookings = await queryDocuments(sa, 'bookings', [{ field: 'eventId', op: 'EQUAL', value: ev.id }]);
        const problem = ticketSetupProblem(setup, soldCounts(bookings));
        if (problem) throw new HttpError(problem, 409);
        await applyTicketSetup(sa, ev, setup, `${by} (request ${id} from ${String(r.by || '')})`);
        result = 'the new tickets are live';
      } else if (type === 'comps') {
        const issued = await issueTicket(sa, mail, organizerId, `${by} (request ${id} from ${String(r.by || '')})`, p);
        result = `order ${issued.orderId}${issued.emailed ? `, emailed to ${String(p.email || '')}` : ''}`;
      } else if (type === 'refund') {
        const secretKey = process.env.STRIPE_SECRET_KEY;
        if (!secretKey) throw new HttpError('Stripe is not configured on the server.', 500);
        const done = await refundOrder(
          sa,
          mail,
          secretKey,
          { uid: account.uid, email: by, actor: 'admin' },
          { orderId: String(p.orderId || ''), mode: p.mode, amount: p.amount ?? undefined, cancel: p.cancel !== false, notify: true, reason: String(p.reason || '') },
        );
        result = `${formatMinor(Math.round(done.refunded * 100), done.currency)} refunded${done.cancelled ? ', tickets cancelled' : ''}`;
      } else {
        throw new HttpError('Unknown kind of request.');
      }
    } catch (err) {
      // Not done: back to waiting, so it can be tried again or declined.
      await patchDocument(sa, `requests/${id}`, { status: 'open', processingAt: '', processingBy: '' }).catch(() => undefined);
      throw err;
    }
  }

  const now = new Date().toISOString();
  await patchDocument(sa, `requests/${id}`, { status: approve ? 'approved' : 'declined', decidedAt: now, decidedBy: by, decisionNote: note, result });
  await logActivity(sa, {
    by,
    byUid: account.uid,
    actor: 'admin',
    action: approve ? 'request.approve' : 'request.decline',
    summary: `${approve ? 'Approved' : 'Declined'}: ${String(r.summary || '')}${result ? ` — ${result}` : ''}`,
    orderId: String(r.orderId || ''),
    eventId: String(r.eventId || ''),
    organizerId,
    details: note ? { note, request: id } : { request: id },
  });
  await emailDecision(sa, mail, r, approve, note, result);
  return { status: approve ? 'approved' : 'declined', result };
}

// ── Waitlist ──────────────────────────────────────────────────────────────

export async function notifyWaitlist(sa: ServiceAccount, mail: MailConfig | null, organizerId: string, body: any) {
  if (!mail) throw new HttpError('Email isn’t set up on the server yet.', 503);
  const ev = await ownEvent(sa, organizerId, body.eventId);
  const note = str(body.message, 800);
  const entries = (await queryDocuments(sa, 'waitlist', [{ field: 'eventId', op: 'EQUAL', value: ev.id }])).filter(
    (w) => w.status !== 'notified' && EMAIL_RE.test(String(w.email || '')),
  );
  if (!entries.length) return { notified: 0 };
  const d = eventDetails(ev);
  const link = `${SITE}/events/${encodeURIComponent(ev.id)}`;
  const html = layout(
    `Tickets are available — ${d.title}`,
    para(`Good news: you asked us to tell you when tickets for ${d.title} became available, and they just have.`) +
      (note ? para(note) : '') +
      para([d.date, d.time, d.venue].filter(Boolean).join(' · ')) +
      para('Tickets are first come, first served, so book soon if you’d like to go.'),
    { label: 'Get tickets', href: link },
    'You’re receiving this because you joined the waitlist for this event on Jazba Tickets. It’s a one-off email.',
  );
  // Everyone is blind-copied, so nobody sees anyone else's address.
  const emails = entries.map((w) => String(w.email).toLowerCase());
  for (let i = 0; i < emails.length; i += 45) {
    await sendEmail(mail, { to: ADMIN_INBOX, bcc: emails.slice(i, i + 45).join(', '), subject: `Tickets available — ${d.title}`, html, replyTo: ADMIN_INBOX });
  }
  const at = new Date().toISOString();
  await commitWrites(
    sa,
    entries.map((w) => ({ set: { path: `waitlist/${w.id}`, data: { ...withoutId(w), status: 'notified', notifiedAt: at } } })),
  );
  return { notified: entries.length };
}

function withoutId(d: DocData): Record<string, unknown> {
  const { id: _id, ...rest } = d;
  return rest;
}

export async function removeWaitlistEntry(sa: ServiceAccount, organizerId: string, body: any) {
  const id = typeof body.id === 'string' ? body.id : '';
  if (!ID_RE.test(id)) throw new HttpError('Unknown entry.');
  const entry = await getDocument(sa, `waitlist/${id}`);
  if (!entry) return { removed: true };
  await ownEvent(sa, organizerId, entry.eventId);
  await deleteDocument(sa, `waitlist/${id}`);
  return { removed: true };
}

// ── The route ─────────────────────────────────────────────────────────────

/** What the activity log says about a finished action (null = not logged). */
function activitySummary(action: string, body: any, result: any): string | null {
  const s = (v: unknown, max = 80) => str(v, max);
  switch (action) {
    case 'staff-create':
      return `Added door staff login ${s(result?.email || body.email)}`;
    case 'staff-events':
      return 'Changed which events a door staff login can scan';
    case 'staff-password':
      return 'Set a new password for a door staff login';
    case 'staff-status':
      return `${result?.status === 'suspended' ? 'Paused' : 'Turned on'} a door staff login`;
    case 'staff-delete':
      return 'Removed a door staff login';
    case 'issue-ticket':
      // A request logs itself (organizerAccess.createRequest).
      if (!result?.orderId) return null;
      return `Issued ${Number(body.quantity) || 1} ticket${Number(body.quantity) === 1 ? '' : 's'} to ${s(body.name) || s(body.email)} (order ${s(result?.orderId, 40)})`;
    case 'resend-ticket':
      return `Resent the ticket for order ${s(body.orderId, 40)} to ${s(result?.sentTo, 120)}`;
    case 'cancel-ticket':
      return `Cancelled order ${s(body.orderId, 40)}`;
    case 'waitlist-notify':
      return `Told ${Number(result?.notified) || 0} people on the waitlist that tickets are available`;
    case 'waitlist-remove':
      return 'Removed someone from a waitlist';
    case 'promo-create':
      return `Made discount code ${s(result?.code, 24)}`;
    case 'promo-update':
      return `Changed discount code ${s(result?.code, 24)}`;
    case 'promo-active':
      return `${result?.active ? 'Turned on' : 'Paused'} discount code ${s(result?.code, 24)}`;
    case 'promo-delete':
      return `Deleted discount code ${s(result?.code, 24)}`;
    default:
      return null;
  }
}

export async function runOrganizerTool(sa: ServiceAccount, mail: MailConfig | null, account: Account, body: any): Promise<unknown> {
  const result: any = await runAction(sa, mail, account, body);
  const summary = activitySummary(String(body.action || ''), body, result);
  if (summary) {
    await logActivity(sa, {
      by: account.email || account.uid,
      byUid: account.uid,
      actor: account.isAdmin ? 'admin' : 'organizer',
      action: `tools.${String(body.action)}`,
      summary,
      orderId: typeof result?.orderId === 'string' ? result.orderId : typeof body.orderId === 'string' ? str(body.orderId, 100) : '',
      eventId: typeof body.eventId === 'string' ? str(body.eventId, 128) : '',
      organizerId: targetOrganizer(account, body),
    });
  }
  return result;
}

async function runAction(sa: ServiceAccount, mail: MailConfig | null, account: Account, body: any): Promise<unknown> {
  // Admin → Requests: the request says whose it is.
  if (body.action === 'request-decide') return decideRequest(sa, mail, account, body);
  // Admin → Activity log and Requests, across every organiser (read here
  // so the pages work whatever the published database rules say).
  if (body.action === 'activity-all' || body.action === 'requests-all' || body.action === 'requests-open-count') {
    if (!account.isAdmin) throw new HttpError('Only full admins can see this.', 403);
    if (body.action === 'requests-open-count') {
      return { open: (await queryDocuments(sa, 'requests', [{ field: 'status', op: 'EQUAL', value: 'open' }])).length };
    }
    const max = Math.max(1, Math.min(1000, Math.floor(Number(body.max)) || 300));
    if (body.action === 'activity-all') return { entries: await latestDocuments(sa, 'activity', 'at', max) };
    return { requests: await latestDocuments(sa, 'requests', 'createdAt', max) };
  }
  const organizerId = targetOrganizer(account, body);
  const by = account.email || account.uid;
  switch (body.action) {
    case 'activity-list': {
      const entries = await activityForOrganizer(sa, organizerId);
      if (account.isAdmin) return { entries };
      // Organisers see what Jazba staff did, but not which staff login did it.
      return {
        entries: entries.map((e) => ({
          ...e,
          by: e.actor === 'admin' || e.actor === 'manager' ? 'Jazba team' : e.by,
          byUid: '',
        })),
      };
    }

    case 'staff-list':
      return { staff: await listStaff(sa, organizerId) };

    case 'staff-create': {
      const name = str(body.name, 80);
      const email = str(body.email, 128).toLowerCase();
      if (!name) throw new HttpError('Enter the staff member’s name.');
      if (!EMAIL_RE.test(email)) throw new HttpError('Enter a valid email address.');
      const events = await ownEvents(sa, organizerId, body.events);
      const uid = await createAuthUser(sa, email, passwordFrom(body.password), name);
      const now = new Date().toISOString();
      try {
        await createDocuments(sa, [
          { path: `users/${uid}`, data: { uid, email, name, role: 'staff', status: 'active', createdAt: now } },
          { path: `doorStaff/${uid}`, data: { uid, events, ownerId: organizerId, updatedAt: now, updatedBy: by } },
        ]);
      } catch (err) {
        await deleteAuthUser(sa, uid).catch(() => undefined);
        throw new HttpError('Could not save the new login. Try again.', 502);
      }
      return { uid, name, email, events, status: 'active' };
    }

    case 'staff-events': {
      const { uid } = await ownedStaff(sa, organizerId, body.uid);
      const events = await ownEvents(sa, organizerId, body.events);
      await patchDocument(sa, `doorStaff/${uid}`, { events, updatedAt: new Date().toISOString(), updatedBy: by });
      return { uid, events };
    }

    case 'staff-password': {
      const { uid } = await ownedStaff(sa, organizerId, body.uid);
      await setAuthPassword(sa, uid, passwordFrom(body.password));
      return { uid };
    }

    case 'staff-status': {
      const { uid } = await ownedStaff(sa, organizerId, body.uid);
      const status = body.status === 'suspended' ? 'suspended' : 'active';
      await patchDocument(sa, `users/${uid}`, { status, updatedAt: new Date().toISOString() });
      return { uid, status };
    }

    case 'staff-delete': {
      const { uid } = await ownedStaff(sa, organizerId, body.uid);
      await deleteAuthUser(sa, uid);
      await deleteDocument(sa, `users/${uid}`);
      await deleteDocument(sa, `doorStaff/${uid}`);
      return { uid, deleted: true };
    }

    case 'scanner-access': {
      // An organiser opening Jazba Scan: their own events become the ones
      // they may check tickets for (same rules as door staff).
      if (!account.isOrganizer || organizerId !== account.uid) throw new HttpError('Only the organiser can open their own scanner.', 403);
      const events = (await queryDocuments(sa, 'events', [{ field: 'organizerId', op: 'EQUAL', value: organizerId }]))
        .filter((e) => e.status === 'published' || e.status === 'completed')
        .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
        .slice(0, 50)
        .map((e) => e.id);
      await patchDocument(sa, `doorStaff/${organizerId}`, { uid: organizerId, events, ownerId: organizerId, updatedAt: new Date().toISOString(), updatedBy: by });
      return { events };
    }

    // Guest tickets: issued at once by the Jazba team or an organiser
    // allowed to; otherwise sent to the Jazba team as a request.
    case 'issue-ticket':
      return guestTickets(sa, mail, account, organizerId, body);
    case 'resend-ticket':
      return resendTicket(sa, mail, organizerId, body);
    case 'cancel-ticket':
      if (!account.isAdmin && (await accessFor(sa, organizerId)).comps !== 'direct') {
        throw new HttpError('Only the Jazba team can cancel a ticket. Email info@jazbatickets.com.', 403);
      }
      return cancelIssuedTicket(sa, organizerId, body);

    // Permissions, ticket changes, refunds and requests (organizerAccess.ts).
    case 'access-get':
      return { access: await accessFor(sa, organizerId) };
    case 'access-set':
      return setAccess(sa, mail, account, organizerId, body.access);
    case 'tickets-save':
      return saveTickets(sa, mail, account, organizerId, body);
    case 'refund':
      return refundForOrganizer(sa, mail, account, organizerId, body);
    case 'requests-list': {
      const requests = await listRequests(sa, organizerId);
      if (account.isAdmin) return { requests };
      return { requests: requests.map((r) => ({ ...r, byUid: '', decidedBy: r.decidedBy && r.decidedBy !== r.by ? 'Jazba team' : r.decidedBy || '', processingBy: '' })) };
    }
    case 'request-withdraw':
      return withdrawRequest(sa, account, organizerId, body);
    case 'waitlist-notify':
      return notifyWaitlist(sa, mail, organizerId, body);
    case 'waitlist-remove':
      return removeWaitlistEntry(sa, organizerId, body);

    // Bank details only change here, so every change is checked, logged
    // and emailed (api/_lib/payoutDetails.ts).
    case 'payout-save':
      return savePayoutDetails(sa, mail, account, organizerId, body.payout);
    case 'payout-verify':
      return verifyPayoutDetails(sa, account, organizerId);

    // The organiser's own settings (never bank details, the fee or the
    // review note), saved by the server: the private record also holds
    // fields only the server writes.
    case 'private-save': {
      const patch: Record<string, unknown> = {};
      if (typeof body.notifyOnSale === 'boolean') patch.notifyOnSale = body.notifyOnSale;
      if (typeof body.applicationNote === 'string') patch.applicationNote = body.applicationNote.slice(0, 3000);
      if (!Object.keys(patch).length) throw new HttpError('Nothing to save.');
      const { privId } = await resolveOrganizer(sa, organizerId);
      await patchDocument(sa, `organizerPrivate/${privId}`, { ...patch, updatedAt: new Date().toISOString() });
      return { saved: true };
    }

    // Discount codes (api/_lib/organizerPromos.ts).
    case 'promo-create':
      return createOrganizerPromo(sa, organizerId, body.promo);
    case 'promo-update':
      return updateOrganizerPromo(sa, organizerId, body.promo);
    case 'promo-active':
      return setOrganizerPromoActive(sa, organizerId, body);
    case 'promo-delete':
      return deleteOrganizerPromo(sa, organizerId, body);
  }
  throw new HttpError('Unknown action.');
}

export { escapeHtml, eventDateLine };
