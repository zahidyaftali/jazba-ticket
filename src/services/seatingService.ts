// Seat selection: buyers use /api/seats, the team /api/admin-seating
// (api/_lib/seating.ts decides who gets which seat).
import { auth } from '../firebase';
import { buyerToken, existingBuyerToken } from '../buyer';
import type { SeatMap } from '../../api/_lib/seatMap';
import type { PublicSeats, SeatAssignment, SeatOrder } from '../../api/_lib/seating';

export type { PublicSeats, SeatAssignment };

async function send(url: string, init: RequestInit | undefined): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}

async function post(url: string, body: Record<string, unknown>): Promise<any> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error('Please sign in again.');
  return postAs(idToken, url, body);
}

function postAs(idToken: string, url: string, body: Record<string, unknown>): Promise<any> {
  return send(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, idToken }) });
}

// ── Buyers ────────────────────────────────────────────────────────────────

/** The seating plan and which places are gone. `preview`: an event that
 *  isn't published, for its team. */
export function fetchSeats(eventId: string, preview = false, fresh = false): Promise<PublicSeats> {
  if (preview) return post('/api/seats', { action: 'preview', eventId });
  return send(`/api/seats?eventId=${encodeURIComponent(eventId)}${fresh ? `&t=${Date.now()}` : ''}`, undefined);
}

export interface SeatHoldResult {
  seats: { id: string; label: string }[];
  label: string;
  /** '' when the package has no numbered places. */
  expiresAt: string;
  /** How long they're kept: counted from the answer, as a phone's own clock can be wrong. */
  minutes?: number;
}

// This tab is holding seats: going back to the event page frees them.
const HOLD_KEY = 'jazba-seat-hold';

export async function holdSeats(eventId: string, tier: string, quantity: number, seats: string[]): Promise<SeatHoldResult> {
  const held: SeatHoldResult = await postAs(await buyerToken(), '/api/seats', { action: 'hold', eventId, tier, quantity, seats });
  try {
    if (held.expiresAt) sessionStorage.setItem(HOLD_KEY, eventId);
  } catch { /* private browsing: the hold runs out by itself */ }
  return held;
}

/** Free the seats this tab was holding for the event, if any. */
export async function releaseOwnHold(eventId: string): Promise<void> {
  try {
    if (sessionStorage.getItem(HOLD_KEY) !== eventId) return;
    sessionStorage.removeItem(HOLD_KEY);
    const idToken = await existingBuyerToken();
    if (idToken) await postAs(idToken, '/api/seats', { action: 'release', eventId });
  } catch { /* they run out by themselves */ }
}

// ── The team ──────────────────────────────────────────────────────────────

export type SeatingOrder = Omit<SeatOrder, 'uid' | 'sid'>;

export interface AdminSeating {
  /** The event itself has been saved. */
  saved: boolean;
  enabled: boolean;
  map: SeatMap;
  revision: number;
  orders: SeatingOrder[];
}

const admin = (action: string, eventId: string, body: Record<string, unknown> = {}) => post('/api/admin-seating', { action, eventId, ...body });

export const fetchSeating = (eventId: string): Promise<AdminSeating> => admin('get', eventId);
export const saveSeating = (eventId: string, input: { map: SeatMap; enabled: boolean; revision: number }): Promise<AdminSeating> => admin('save', eventId, input);
export const releaseSeatHold = (eventId: string, orderId: string): Promise<AdminSeating> => admin('release', eventId, { orderId });
/** Seats for a ticket issued by hand. null: the package has no numbered places. */
export const assignSeats = (
  eventId: string,
  input: { orderId: string; tier: string; quantity: number; seats?: string[]; ref?: string; name?: string },
): Promise<SeatAssignment | null> => admin('assign', eventId, input).then((r) => r.assigned);

/** After an order with seats was cancelled, deleted or brought back. The
 *  seats also come right by themselves a little later. */
export const syncOrderSeats = (eventId: string, orderId: string): Promise<void> =>
  admin('sync', eventId, { orderId }).then(() => undefined, (err) => console.warn('Seats not updated yet:', err?.message || err));
