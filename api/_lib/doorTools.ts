// Jazba Scan's server actions (POST /api/door): undo a check-in made by
// mistake, and sell tickets at the door. Both are checked here — who may do
// them, for which event — and written to the activity log, so a check-in
// can't be quietly undone and a door sale is always on record.
//
// Who may use them: Jazba admins (and managers with ticket access) for any
// event; an organiser for their own events; a door staff login for the
// events it was given. Door sales also need the organiser's "door sales"
// permission (api/_lib/organizerAccess.ts), set by the Jazba team.
import { HttpError, hasPermission, type Account } from './adminAuth.js';
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { commitWrites, createDocuments, getDocument, getDocumentVersion, patchDocument, type DocData } from './firestoreAdmin.js';
import { eventAvailability, eventTiers } from './availability.js';
import { releaseSeats, takeSeats, type SeatAssignment } from './seating.js';
import { USD_RATES } from './currencyRates.js';
import { newOrderId } from './orderId.js';
import { EMAIL_RE, type MailConfig } from './sendEmail.js';
import { logActivity, type ActivityActor } from './activityLog.js';
import { accessFor } from './organizerAccess.js';
import { resolveOrganizer } from './payoutDetails.js';
import { emailTicket, eventDetails, tierName } from './organizerTools.js';

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const CURRENCIES = ['GBP', 'USD', 'PKR'];
/** Door staff may undo a check-in this recent; older ones need the organiser. */
export const STAFF_UNDO_WINDOW_MS = 30 * 60 * 1000;

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

type DoorRole = 'admin' | 'organizer' | 'staff';

/** May this login work the door at this event, and as what? */
async function doorRole(sa: ServiceAccount, account: Account, eventId: string, ev: DocData | null): Promise<DoorRole> {
  if (hasPermission(account, 'tickets')) return 'admin';
  if (ev && account.isOrganizer && ev.organizerId === account.uid) return 'organizer';
  if (account.role === 'staff') {
    const [profile, access] = await Promise.all([getDocument(sa, `users/${account.uid}`), getDocument(sa, `doorStaff/${account.uid}`)]);
    const events: unknown[] = Array.isArray(access?.events) ? access!.events : [];
    if (profile?.role === 'staff' && profile.status !== 'suspended' && events.includes(eventId)) return 'staff';
  }
  throw new HttpError('This login can’t work the door for this event.', 403);
}

const actorFor = (role: DoorRole): ActivityActor => (role === 'staff' ? 'door' : role === 'organizer' ? 'organizer' : 'admin');

// Same as peoplePerPass() / passPeople() in src/types.ts — keep in step.
function peoplePerPass(b: DocData | null, ev: DocData | null): number {
  const tier = String(b?.tier || b?.ticketType || '');
  const options: any[] = Array.isArray(ev?.ticketOptions) ? ev!.ticketOptions : [];
  const size = tier ? Number(options.find((o) => o?.id === tier)?.groupSize) : 0;
  if (size > 1) return Math.min(100, Math.floor(size));
  const named = Number(String(b?.tierName || '').match(/\bgroups?\s+of\s+(\d{1,3})\b/i)?.[1]);
  return named > 1 ? named : 1;
}

export function passPeople(pass: Record<string, any>, perPass: number) {
  const total = Math.max(1, Math.floor(Number(pass.people) || perPass || 1));
  if (pass.status === 'cancelled') return { total, inside: 0, left: 0 };
  if (pass.status === 'scanned') return { total, inside: total, left: 0 };
  const inside = Math.min(total, Math.max(0, Math.floor(Number(pass.peopleIn) || 0)));
  return { total, inside, left: total - inside };
}

/** What undoing a pass's latest check-in changes (pure, so it can be tested). */
export function undoPlan(pass: DocData, perPass: number, now: string, by: string) {
  const { total, inside } = passPeople(pass, perPass);
  if (inside <= 0) throw new HttpError('Nobody has been checked in on this ticket yet.', 409);
  const checkIns: any[] = Array.isArray(pass.checkIns) ? pass.checkIns : [];
  // Older passes were checked in without a record of each entry.
  const last = checkIns.length ? checkIns[checkIns.length - 1] : { at: String(pass.scannedAt || ''), by: String(pass.scannedBy || ''), people: inside };
  const people = Math.max(1, Math.min(inside, Math.floor(Number(last?.people) || inside)));
  const rest = checkIns.slice(0, -1);
  const prev = rest[rest.length - 1];
  const undone: any[] = Array.isArray(pass.undoneCheckIns) ? pass.undoneCheckIns : [];
  return {
    last: { at: String(last?.at || ''), by: String(last?.by || ''), people },
    fields: {
      people: total,
      peopleIn: inside - people,
      status: 'active',
      checkIns: rest,
      scannedAt: String(prev?.at || ''),
      scannedBy: String(prev?.by || ''),
      undoneCheckIns: [...undone.slice(-19), { at: String(last?.at || ''), by: String(last?.by || ''), people, undoneAt: now, undoneBy: by }],
    },
  };
}

export async function undoCheckIn(sa: ServiceAccount, account: Account, body: any) {
  const passId = str(body.passId, 128);
  if (!ID_RE.test(passId)) throw new HttpError('Unknown ticket.');
  const found = await getDocumentVersion(sa, `tickets/${passId}`);
  if (!found) throw new HttpError('That ticket no longer exists.', 404);
  const pass = found.doc;
  if (pass.status === 'cancelled') throw new HttpError('This ticket is cancelled.', 409);
  const eventId = String(pass.eventId || '');
  const [ev, booking] = await Promise.all([
    ID_RE.test(eventId) ? getDocument(sa, `events/${eventId}`) : Promise.resolve(null),
    ID_RE.test(String(pass.bookingId || '')) ? getDocument(sa, `bookings/${pass.bookingId}`) : Promise.resolve(null),
  ]);
  const role = await doorRole(sa, account, eventId, ev);
  const by = account.email || account.uid;
  const now = new Date().toISOString();
  const plan = undoPlan(pass, peoplePerPass(booking, ev), now, by);
  if (role === 'staff') {
    const t = Date.parse(plan.last.at);
    if (!Number.isFinite(t) || Date.now() - t > STAFF_UNDO_WINDOW_MS) {
      throw new HttpError('Door staff can undo a check-in only within 30 minutes of it. Ask the organiser.', 403);
    }
  }
  try {
    await commitWrites(sa, [{ patch: { path: `tickets/${passId}`, data: plan.fields, ifUpdateTime: found.updateTime } }]);
  } catch (err) {
    if (err instanceof HttpError && err.message === 'changed') {
      throw new HttpError('This ticket was just changed on another phone. Scan it again to see it as it is now.', 409);
    }
    throw err;
  }
  const n = plan.last.people;
  await logActivity(sa, {
    by,
    byUid: account.uid,
    actor: actorFor(role),
    action: 'checkin.undo',
    summary: `Undid the check-in of ${n} ${n === 1 ? 'person' : 'people'} on ticket ${String(pass.ticketNumber || passId)}${
      plan.last.by && plan.last.by !== by ? ` (checked in by ${plan.last.by})` : ''
    }`,
    orderId: String(pass.bookingId || ''),
    eventId,
    organizerId: String(ev?.organizerId || ''),
    details: { reason: str(body.reason, 200) },
  });
  return { passId, peopleIn: plan.fields.peopleIn, undone: n };
}

// ── Door sales ────────────────────────────────────────────────────────────

/** A price in the event's own currency, rounded as it would be charged. */
export function localPrice(usd: number, currency: string): number {
  const v = usd * (USD_RATES[currency] || 1);
  return currency === 'PKR' ? Math.round(v) : Math.round(v * 100) / 100;
}

export function moneyText(amount: number, currency: string): string {
  if (currency === 'PKR') return `Rs ${Math.round(amount).toLocaleString('en-US')}`;
  return `${currency === 'GBP' ? '£' : '$'}${amount.toFixed(2)}`;
}

const currencyOf = (ev: DocData) => (CURRENCIES.includes(String(ev.priceCurrency)) ? String(ev.priceCurrency) : 'USD');

async function saleContext(sa: ServiceAccount, account: Account, eventId: unknown) {
  const id = typeof eventId === 'string' ? eventId : '';
  if (!ID_RE.test(id)) throw new HttpError('Choose the event first.');
  const ev = await getDocument(sa, `events/${id}`);
  const role = await doorRole(sa, account, id, ev);
  if (!ev) return { ev: null, role, canSell: false, reason: 'Door sales work for events set up on Jazba Tickets only.' };
  const withId: DocData = { ...ev, id };
  if (ev.status !== 'published') return { ev: withId, role, canSell: false, reason: 'This event isn’t on sale.' };
  const allowed = role === 'admin' || (await accessFor(sa, String(ev.organizerId || ''))).doorSales;
  return {
    ev: withId,
    role,
    canSell: allowed,
    reason: allowed ? '' : 'Door sales aren’t turned on for this event. The organiser can ask the Jazba team to turn them on.',
  };
}

/** What the door can sell for an event (and whether this login may). */
export async function doorSetup(sa: ServiceAccount, account: Account, body: any) {
  const ctx = await saleContext(sa, account, body.eventId);
  if (!ctx.ev || !ctx.canSell) return { canSell: false, reason: ctx.reason, currency: '', tiers: [] };
  const ev = ctx.ev;
  const currency = currencyOf(ev);
  const avail = await eventAvailability(sa, ev.id, ev);
  const options: any[] = Array.isArray(ev.ticketOptions) ? ev.ticketOptions : [];
  const tiers = eventTiers(ev).map((t) => {
    const opt = options.find((o) => o?.id === t.id);
    const usd = Number(opt?.price) || Number(ev.tierPrices?.[t.id]) || Number(ev.price) || 0;
    return {
      id: t.id,
      name: tierName(ev, t.id),
      price: localPrice(usd, currency),
      groupSize: Math.max(1, Math.floor(Number(opt?.groupSize) || 1)),
      left: avail ? (avail.tiers[t.id]?.left ?? avail.left) : null,
    };
  });
  return { canSell: true, reason: '', currency, tiers };
}

/** The phone's own id for one sale, so a retry after a dropped connection
 *  returns the sale already made instead of selling the tickets twice. */
const SALE_KEY_RE = /^[A-Za-z0-9]{16,40}$/;

export async function doorSale(sa: ServiceAccount, mail: MailConfig | null, account: Account, body: any) {
  const saleKey = typeof body.saleKey === 'string' && SALE_KEY_RE.test(body.saleKey) ? body.saleKey : '';
  const keyPath = saleKey ? `doorSaleKeys/${account.uid}-${saleKey}` : '';
  const earlier = async () => {
    const done = keyPath ? await getDocument(sa, keyPath) : null;
    return done?.result && typeof done.result === 'object' ? done.result : null;
  };
  const repeat = await earlier();
  if (repeat) return repeat;

  const ctx = await saleContext(sa, account, body.eventId);
  if (!ctx.ev || !ctx.canSell) throw new HttpError(ctx.reason || 'Door sales aren’t available for this event.', 403);
  const ev = ctx.ev;
  const tier = str(body.tier, 64);
  if (!eventTiers(ev).some((t) => t.id === tier)) throw new HttpError('Choose a ticket type.');
  const quantity = Math.floor(Number(body.quantity));
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) throw new HttpError('Sell between 1 and 20 tickets at a time.');
  const method = body.method === 'card' ? 'card' : body.method === 'cash' ? 'cash' : '';
  if (!method) throw new HttpError('Say how they paid: cash or card.');
  const name = str(body.name, 120);
  const email = str(body.email, 200).toLowerCase();
  const phone = str(body.phone, 40);
  if (email && !EMAIL_RE.test(email)) throw new HttpError('That email address doesn’t look right.');
  const admitNow = body.admitNow !== false;

  const avail = await eventAvailability(sa, ev.id, ev);
  const left = avail ? (avail.tiers[tier]?.left ?? avail.left) : null;
  if (left !== null && quantity > left) throw new HttpError(left <= 0 ? 'That ticket type is sold out.' : `Only ${left} left of that ticket type.`, 409);

  const options: any[] = Array.isArray(ev.ticketOptions) ? ev.ticketOptions : [];
  const opt = options.find((o) => o?.id === tier);
  const unitUsd = Number(opt?.price) || Number(ev.tierPrices?.[tier]) || Number(ev.price) || 0;
  if (!(unitUsd > 0)) throw new HttpError('That ticket type has no price set.');
  const currency = currencyOf(ev);
  const unitLocal = localPrice(unitUsd, currency);
  const amountLocal = currency === 'PKR' ? unitLocal * quantity : Math.round(unitLocal * quantity * 100) / 100;
  const perPass = Math.max(1, Math.min(20, Math.floor(Number(opt?.groupSize) || 1)));
  const by = account.email || account.uid;
  const d = eventDetails(ev);
  const now = new Date();
  const at = now.toISOString();
  // An organiser's event: their team takes the money at the door. An event
  // Jazba runs itself (no organiser profile): Jazba does.
  const ownerId = String(ev.organizerId || '');
  const hasOrganizer = ID_RE.test(ownerId) && !!(await resolveOrganizer(sa, ownerId).catch(() => ({ org: null }))).org;

  let orderId = newOrderId('JZ');
  for (let i = 0; i < 4 && (await getDocument(sa, `bookings/${orderId}`)); i++) orderId = newOrderId('JZ');
  const amountText = moneyText(amountLocal, currency);
  // With a seating layout, the best free seats together.
  const assigned: SeatAssignment | null = ev.seating === true
    ? await takeSeats(sa, ev.id, { id: orderId, status: 'sold', tier, quantity, groupSize: Number(opt?.groupSize) || 1, name })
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
    amount: unitUsd * quantity,
    pricePaid: unitUsd * quantity,
    currency,
    amountLocal,
    amountText,
    paymentStatus: 'paid',
    bookingStatus: 'active',
    paymentMethod: method === 'card' ? 'card-in-person' : 'cash',
    // The money is taken at the door by the organiser's team, not by Jazba:
    // settlement statements list it apart from what Jazba pays out.
    source: 'door',
    collectedBy: hasOrganizer ? 'organizer' : 'jazba',
    soldBy: by,
    qrCode: orderId,
    barCode: orderId,
    seat: assigned?.label || '',
    ...(assigned ? { seats: assigned.seats } : {}),
    createdAt: at,
    bookingDate: now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
    billingName: name || 'Door sale',
    billingEmail: email,
    billingPhone: phone,
    promoApplied: false,
  };
  const passes = Array.from({ length: quantity }, (_, i) => {
    const ticketNumber = `${orderId}-T${i + 1}`;
    return {
      path: `tickets/${ticketNumber}`,
      data: {
        id: ticketNumber,
        ticketNumber,
        bookingId: orderId,
        userId: '',
        eventId: ev.id,
        qrCode: ticketNumber,
        ...(assigned ? { seat: assigned.passLabels[i] } : {}),
        people: perPass,
        ...(admitNow
          ? { status: 'scanned', peopleIn: perPass, scannedAt: at, scannedBy: by, checkIns: [{ at, by, people: perPass }] }
          : { status: 'active', peopleIn: 0 }),
      },
    };
  });
  const people = perPass * quantity;
  const sale = {
    orderId,
    tierName: String(booking.tierName),
    quantity,
    method,
    amountLocal,
    currency,
    amountText,
    ...(assigned ? { seat: assigned.label } : {}),
    admitted: admitNow ? people : 0,
    emailed: false,
  };
  const keyDoc = keyPath ? [{ path: keyPath, data: { createdAt: at, by, eventId: ev.id, result: sale } }] : [];
  const giveBack = async () => {
    if (assigned) await releaseSeats(sa, ev.id, orderId).catch(() => undefined);
  };
  const result = await createDocuments(sa, [{ path: `bookings/${orderId}`, data: booking }, ...passes, ...keyDoc]).catch(async (err) => {
    await giveBack();
    throw err;
  });
  if (result === 'exists') {
    await giveBack();
    // The same sale sent twice at once: the other request made it.
    const made = await earlier();
    if (made) return made;
    throw new HttpError('Please try again.', 409);
  }

  let emailed = false;
  if (email && mail) {
    try {
      await emailTicket(mail, booking, ev, email, `${name || 'Hi'}, thanks for buying at the door. Here is your ticket for ${d.title}.`);
      emailed = true;
      await patchDocument(sa, `bookings/${orderId}`, { emailedAt: new Date().toISOString(), emailedTo: email }).catch(() => undefined);
      if (keyPath) await patchDocument(sa, keyPath, { result: { ...sale, emailed: true } }).catch(() => undefined);
    } catch (err: any) {
      console.error(`Door sale ${orderId}: email failed:`, err?.message || err);
    }
  }
  await logActivity(sa, {
    by,
    byUid: account.uid,
    actor: actorFor(ctx.role),
    action: 'order.door-sale',
    summary: `Sold ${quantity} × ${booking.tierName} at the door for ${amountText} (${method})${admitNow ? `, ${people} ${people === 1 ? 'person' : 'people'} let in` : ''}`,
    orderId,
    eventId: ev.id,
    organizerId: String(ev.organizerId || ''),
  });
  return { ...sale, emailed };
}
