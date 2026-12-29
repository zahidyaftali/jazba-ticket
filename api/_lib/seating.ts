// Who has which seat, for events with a seating layout.
//
// One document per event, `seatMaps/{eventId}`, holds the layout and every
// taken place together. Browsers can't read or write it (firestore.rules
// lock collections they don't name). A change reads the document, works out
// the new version and writes it back only if nobody else has in the
// meantime, so two buyers can never be given the same seat: the slower one
// is worked out again and told the seat has gone.
//
//   held     a buyer is at the checkout (minutes)
//   pending  an Easypaisa transfer the team still has to check (days)
//   sold     an order has it
import { HttpError } from './adminAuth.js';
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { commitWrites, getDocument, getDocumentVersion, queryDocuments, type DocData } from './firestoreAdmin.js';
import {
  EMPTY_MAP, MAX_ORDER_PLACES, bestPlaces, cleanMap, heldPlaces, mapPlaces, placesLabel,
  type Place, type SeatMap,
} from './seatMap.js';

export const HOLD_MINUTES = 15;
/** Stripe's shortest payment page is 30 minutes; the seats outlast it. */
export const CARD_SESSION_MINUTES = 31;
export const CARD_HOLD_MINUTES = CARD_SESSION_MINUTES + 9;
export const PENDING_DAYS = 7;
/** A sold place whose order can't be found is put back after this. */
const LOST_ORDER_MS = 24 * 60 * 60 * 1000;

export interface SeatOrder {
  /** Order number, Easypaisa reference, or "hold-<uid>" before either. */
  id: string;
  s: 'held' | 'pending' | 'sold';
  seats: string[];
  at: number;
  /** When a held or pending place is free again. */
  exp?: number;
  uid?: string;
  tier?: string;
  /** The Stripe page a held order is being paid on. */
  sid?: string;
  /** Who it's for, shown to the team. */
  name?: string;
}

export interface Seating {
  map: SeatMap;
  orders: SeatOrder[];
  revision: number;
  updateTime: string;
}

/** The places given to an order, as saved on it and printed. */
export interface SeatAssignment {
  seats: Array<{ id: string; label: string }>;
  /** All of them, e.g. "Silver · Row B 4–7". */
  label: string;
  /** One per ticket (a group ticket has several places). */
  passLabels: string[];
}

export const seatDocPath = (eventId: string) => `seatMaps/${eventId}`;

function parse(json: unknown, fallback: any): any {
  try {
    return typeof json === 'string' && json ? JSON.parse(json) : fallback;
  } catch {
    throw new HttpError('This event’s seating couldn’t be read.', 502);
  }
}

function fromDoc(doc: DocData, updateTime = ''): Seating {
  return { map: parse(doc.map, EMPTY_MAP), orders: parse(doc.orders, []), revision: Number(doc.revision) || 0, updateTime };
}

export async function loadSeating(sa: ServiceAccount | null, eventId: string): Promise<Seating | null> {
  const found = await getDocumentVersion(sa, seatDocPath(eventId));
  return found ? fromDoc(found.doc, found.updateTime) : null;
}

const live = (o: SeatOrder, now: number) => o.s === 'sold' || !o.exp || o.exp > now;

/** Every place that can't be sold now: taken by an order, or kept back. */
export function takenPlaces(seating: Pick<Seating, 'map' | 'orders'>, now = Date.now()): Set<string> {
  const taken = heldPlaces(seating.map);
  for (const o of seating.orders) if (live(o, now)) for (const s of o.seats) taken.add(s);
  return taken;
}

/** Change who has what, all or nothing. `change` gets the live orders and
 *  returns the new list; it runs again when someone else got in first. */
async function changeOrders<T>(
  sa: ServiceAccount | null,
  eventId: string,
  change: (seating: Seating, now: number) => { orders: SeatOrder[]; result: T } | { result: T },
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const seating = await loadSeating(sa, eventId);
    if (!seating) throw new HttpError('This event has no seating layout.', 404);
    const now = Date.now();
    seating.orders = seating.orders.filter((o) => live(o, now));
    const out = change(seating, now);
    if (!('orders' in out)) return out.result;
    try {
      await commitWrites(sa, [{ patch: { path: seatDocPath(eventId), data: { orders: JSON.stringify(out.orders), updatedAt: new Date(now).toISOString() }, ifUpdateTime: seating.updateTime } }]);
      return out.result;
    } catch (err: any) {
      if (err?.message !== 'changed' || attempt >= 11) {
        if (err?.message === 'changed') throw new HttpError('Lots of people are booking right now. Please try again.', 503);
        throw err;
      }
      await new Promise((r) => setTimeout(r, 30 + Math.random() * 120 * (attempt + 1)));
    }
  }
}

function assignment(places: Place[], quantity: number): SeatAssignment {
  const perTicket = Math.max(1, Math.floor(places.length / Math.max(1, quantity)));
  return {
    seats: places.map((p) => ({ id: p.id, label: p.label })),
    label: placesLabel(places),
    passLabels: Array.from({ length: quantity }, (_, i) => placesLabel(places.slice(i * perTicket, (i + 1) * perTicket))),
  };
}

/** The places asked for, checked: they exist, belong to the package and are
 *  free. "a3.*" is any free place in standing area a3. */
function resolvePlaces(places: Place[], wanted: string[], tier: string, isFree: (p: Place) => boolean): Place[] {
  const byId = new Map(places.map((p) => [p.id, p]));
  const picked = new Set<Place>();
  const gone: Place[] = [];
  for (const id of wanted.filter((w) => !w.endsWith('.*'))) {
    const p = byId.get(id);
    if (!p || !p.tiers.includes(tier)) throw new HttpError('One of those seats isn’t sold with this ticket type. Please choose your seats again.', 409);
    if (picked.has(p)) throw new HttpError('Please choose your seats again.');
    // Standing places have no number of their own: another free one will do.
    if (!isFree(p)) {
      const other = p.kind === 'area' ? places.find((q) => q.itemId === p.itemId && isFree(q) && !picked.has(q) && !wanted.includes(q.id)) : undefined;
      if (other) picked.add(other);
      else gone.push(p);
    } else picked.add(p);
  }
  if (gone.length) {
    throw new HttpError(
      gone[0].kind === 'area'
        ? `There aren’t enough places left in ${gone[0].label}.`
        : `${placesLabel(gone)} ${gone.length === 1 ? 'has' : 'have'} just been taken. Please choose ${gone.length === 1 ? 'another seat' : 'other seats'}.`,
      409,
    );
  }
  for (const w of wanted.filter((x) => x.endsWith('.*'))) {
    const itemId = w.slice(0, -2);
    const next = places.find((p) => p.itemId === itemId && p.kind === 'area' && p.tiers.includes(tier) && isFree(p) && !picked.has(p));
    if (!next) throw new HttpError('There aren’t enough places left in that area.', 409);
    picked.add(next);
  }
  return places.filter((p) => picked.has(p));
}

export interface TakeInput {
  id: string;
  status: SeatOrder['s'];
  tier: string;
  /** Tickets, each for `groupSize` people. */
  quantity: number;
  groupSize?: number;
  /** The seats asked for; left out = the best free ones. */
  seats?: string[];
  uid?: string;
  name?: string;
  minutes?: number;
  /** Orders of this buyer that must stay (already paid for). */
  keep?: string[];
  /** Also give up these orders (an Easypaisa reference being issued). */
  replaces?: string[];
  /** May use places the team keeps back (issuing a ticket by hand). */
  allowTeamHolds?: boolean;
}

/** Take places for an order. The buyer's own earlier hold is given up in the
 *  same step. null when the package has no places on the layout (it's sold
 *  without a seat number). */
export async function takeSeats(sa: ServiceAccount | null, eventId: string, input: TakeInput): Promise<SeatAssignment | null> {
  const groupSize = Math.max(1, Math.floor(input.groupSize || 1));
  const count = input.quantity * groupSize;
  return changeOrders<SeatAssignment | null>(sa, eventId, (seating, now) => {
    const places = mapPlaces(seating.map);
    if (!places.some((p) => p.tiers.includes(input.tier))) return { result: null };
    const orders = seating.orders.filter(
      (o) =>
        o.id !== input.id &&
        !(input.replaces || []).includes(o.id) &&
        !(input.uid && o.uid === input.uid && o.s === 'held' && !(input.keep || []).includes(o.id)),
    );
    const taken = takenPlaces({ map: input.allowTeamHolds ? { ...seating.map, holds: [] } : seating.map, orders }, now);
    const isFree = (p: Place) => !taken.has(p.id);
    let mine: Place[] | null;
    if (input.seats) {
      if (count > MAX_ORDER_PLACES) throw new HttpError(`One order can have at most ${MAX_ORDER_PLACES} seats.`);
      if (input.seats.length !== count) throw new HttpError(`Please choose ${count} seat${count === 1 ? '' : 's'} on the seating plan.`, 409);
      mine = resolvePlaces(places, input.seats, input.tier, isFree);
    } else {
      mine = bestPlaces(seating.map, places, isFree, input.tier, count, groupSize);
      if (!mine) throw new HttpError('There aren’t enough seats left for that ticket type.', 409);
    }
    const order: SeatOrder = {
      id: input.id,
      s: input.status,
      seats: mine.map((p) => p.id),
      at: now,
      tier: input.tier,
      ...(input.status !== 'sold' ? { exp: now + (input.minutes || HOLD_MINUTES) * 60000 } : {}),
      ...(input.uid ? { uid: input.uid } : {}),
      ...(input.name ? { name: input.name.slice(0, 80) } : {}),
    };
    return { orders: [...orders, order], result: assignment(mine, input.quantity) };
  });
}

/** Give an order's places back. */
export async function releaseSeats(sa: ServiceAccount | null, eventId: string, orderId: string): Promise<void> {
  await changeOrders(sa, eventId, (seating) => {
    const orders = seating.orders.filter((o) => o.id !== orderId);
    return orders.length === seating.orders.length ? { result: undefined } : { orders, result: undefined };
  });
}

/** Remember the Stripe page a held order is being paid on, so it can be
 *  closed if the buyer goes back and picks other seats. */
export async function noteStripeSession(sa: ServiceAccount | null, eventId: string, orderId: string, sessionId: string): Promise<void> {
  await changeOrders(sa, eventId, (seating) => {
    if (!seating.orders.some((o) => o.id === orderId)) throw new HttpError('Your seats were released. Please choose them again.', 409);
    return { orders: seating.orders.map((o) => (o.id === orderId ? { ...o, sid: sessionId } : o)), result: undefined };
  });
}

/** Before a buyer picks again: close the Stripe pages their earlier holds
 *  were on, so an old tab can't pay for seats that have moved on. Returns
 *  the holds to leave alone because they have been paid. */
export async function closeOldCheckouts(
  sa: ServiceAccount | null,
  eventId: string,
  uid: string,
  expireSession: (sessionId: string) => Promise<'closed' | 'paid'>,
): Promise<string[]> {
  const seating = await loadSeating(sa, eventId);
  const mine = (seating?.orders || []).filter((o) => o.uid === uid && o.s === 'held' && o.sid);
  const keep: string[] = [];
  for (const o of mine) if ((await expireSession(o.sid!)) === 'paid') keep.push(o.id);
  return keep;
}

/** A buyer going back to the event page: their held seats are free again. */
export async function releaseHolds(sa: ServiceAccount | null, eventId: string, uid: string, keep: string[]): Promise<void> {
  await changeOrders(sa, eventId, (seating) => {
    const orders = seating.orders.filter((o) => !(o.uid === uid && o.s === 'held' && !keep.includes(o.id)));
    return orders.length === seating.orders.length ? { result: undefined } : { orders, result: undefined };
  });
}

/** A card payment went through: its held places become sold. Returns the
 *  places, and the label of any that had gone to someone else because the
 *  payment arrived after the hold ran out (the team then sorts it out). */
export async function confirmSeats(
  sa: ServiceAccount | null,
  eventId: string,
  order: { id: string; uid: string; tier: string; quantity: number; seats: string[] },
): Promise<SeatAssignment & { lost: string }> {
  return changeOrders(sa, eventId, (seating, now) => {
    const all = mapPlaces(seating.map);
    const mine = all.filter((p) => order.seats.includes(p.id));
    const existing = seating.orders.find((o) => o.id === order.id);
    const others = seating.orders.filter((o) => o.id !== order.id);
    const taken = new Set(others.flatMap((o) => o.seats));
    const lost = mine.filter((p) => taken.has(p.id));
    const result = { ...assignment(mine, order.quantity), lost: lost.length ? placesLabel(lost) : '' };
    if (existing?.s === 'sold') return { result: { ...result, lost: '' } };
    const kept = mine.filter((p) => !taken.has(p.id)).map((p) => p.id);
    return { orders: [...others, { id: order.id, s: 'sold', seats: kept, at: now, uid: order.uid, tier: order.tier }], result };
  });
}

const bookingSeats = (b: DocData): string[] => (Array.isArray(b.seats) ? b.seats.map((s: any) => s?.id).filter((s: any): s is string => typeof s === 'string') : []);

/** Line the sold places up with the event's orders: a cancelled or deleted
 *  order gives its places back, an order brought back takes them again if
 *  they're still free. null when nothing needs changing. */
export function reconcile(orders: SeatOrder[], bookings: DocData[], now = Date.now()): SeatOrder[] | null {
  const byId = new Map(bookings.map((b) => [b.id, b]));
  let changed = false;
  const next = orders.filter((o) => {
    if (o.s !== 'sold') return true;
    const b = byId.get(o.id);
    const keep = b ? b.bookingStatus !== 'cancelled' : now - o.at < LOST_ORDER_MS;
    if (!keep) changed = true;
    return keep;
  });
  const have = new Set(next.map((o) => o.id));
  const taken = new Set(next.filter((o) => live(o, now)).flatMap((o) => o.seats));
  for (const b of bookings) {
    const seats = bookingSeats(b);
    if (!seats.length || b.bookingStatus === 'cancelled' || have.has(b.id)) continue;
    const free = seats.filter((s) => !taken.has(s));
    if (!free.length) continue;
    free.forEach((s) => taken.add(s));
    next.push({ id: b.id, s: 'sold', seats: free, at: now, uid: b.userId || undefined, tier: b.tier });
    changed = true;
  }
  return changed ? next : null;
}

export async function reconcileSeats(sa: ServiceAccount | null, eventId: string, bookings?: DocData[]): Promise<void> {
  const list = bookings || (await queryDocuments(sa, 'bookings', [{ field: 'eventId', op: 'EQUAL', value: eventId }]));
  await changeOrders(sa, eventId, (seating, now) => {
    const orders = reconcile(seating.orders, list, now);
    return orders ? { orders, result: undefined } : { result: undefined };
  });
}

/** An order was cancelled, deleted or brought back: bring its seats in line
 *  now. Never fails the caller — the next availability check does it too. */
export async function syncOrderSeats(sa: ServiceAccount | null, eventId: string, orderId: string): Promise<void> {
  try {
    const seating = await loadSeating(sa, eventId);
    if (!seating) return;
    const booking = await getDocument(sa, `bookings/${orderId}`);
    if (!booking || booking.bookingStatus === 'cancelled') {
      if (seating.orders.some((o) => o.id === orderId && o.s === 'sold')) await releaseSeats(sa, eventId, orderId);
    } else if (bookingSeats(booking).length) await reconcileSeats(sa, eventId);
  } catch (err: any) {
    console.error(`Seats of ${orderId} not updated:`, err?.message || err);
  }
}

/** Free places per package (only packages on the layout). */
export function placesLeft(seating: Pick<Seating, 'map' | 'orders'>, now = Date.now()): Record<string, number> {
  const taken = takenPlaces(seating, now);
  const left: Record<string, number> = {};
  for (const p of mapPlaces(seating.map)) for (const t of p.tiers) left[t] = (left[t] || 0) + (taken.has(p.id) ? 0 : 1);
  return left;
}

/** Save the layout. Refused when someone else saved it first, or when it
 *  would remove or rename a place that's already taken: tickets carry it. */
export async function saveSeating(sa: ServiceAccount | null, eventId: string, raw: unknown, revision: number, enabled: boolean, by: string): Promise<void> {
  let map: SeatMap;
  try {
    map = cleanMap(raw);
  } catch (err: any) {
    throw new HttpError(err?.message || 'This layout can’t be used.');
  }
  const json = JSON.stringify(map);
  if (json.length > 400_000) throw new HttpError('This layout is too detailed to save. Use fewer single-seat changes.');
  const places = mapPlaces(map);
  if (enabled && !places.length) throw new HttpError('Add at least one section, table or standing area before turning seat selection on.');
  const event = await getDocument(sa, `events/${eventId}`);
  if (!event) throw new HttpError('Save the event first, then its seating.', 404);

  for (let attempt = 0; ; attempt++) {
    const now = new Date();
    const seating = await loadSeating(sa, eventId);
    if ((seating?.revision || 0) !== revision) {
      throw new HttpError('Someone else saved this layout while you were editing. Reload to see their version.', 409);
    }
    if (seating) {
      const next = new Map(places.map((p) => [p.id, p.label]));
      const old = new Map(mapPlaces(seating.map).map((p) => [p.id, p]));
      const broken = seating.orders
        .filter((o) => live(o, now.getTime()))
        .flatMap((o) => o.seats)
        .map((id) => old.get(id))
        .filter((p): p is Place => !!p && next.get(p.id) !== p.label);
      if (broken.length) {
        throw new HttpError(`${placesLabel(broken)} ${broken.length === 1 ? 'is' : 'are'} already sold or being bought, so ${broken.length === 1 ? 'it' : 'they'} can’t be removed or renamed.`, 409);
      }
    }
    const data = { map: json, revision: revision + 1, updatedAt: now.toISOString(), updatedBy: by };
    try {
      await commitWrites(sa, [
        seating
          ? { patch: { path: seatDocPath(eventId), data, ifUpdateTime: seating.updateTime } }
          : { create: { path: seatDocPath(eventId), data: { ...data, eventId, orders: '[]' } } },
        { patch: { path: `events/${eventId}`, data: { seating: enabled } } },
      ]);
      return;
    } catch (err: any) {
      // A buyer took a seat meanwhile: check again against the new list.
      if ((err?.message !== 'changed' && err?.message !== 'exists') || attempt >= 5) throw err;
    }
  }
}

export interface PublicSeats {
  map: SeatMap;
  taken: string[];
  areaLeft: Record<string, number>;
}

/** What buyers may see: the layout and which places are gone, not why. */
export function publicSeats(seating: Seating, now = Date.now()): PublicSeats {
  const taken = takenPlaces(seating, now);
  const areaLeft: Record<string, number> = {};
  const gone: string[] = [];
  for (const p of mapPlaces(seating.map)) {
    if (p.kind === 'area') areaLeft[p.itemId] = (areaLeft[p.itemId] || 0) + (taken.has(p.id) ? 0 : 1);
    else if (taken.has(p.id)) gone.push(p.id);
  }
  return { map: { ...seating.map, holds: [] }, taken: gone, areaLeft };
}
