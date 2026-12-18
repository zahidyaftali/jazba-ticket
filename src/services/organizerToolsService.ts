// The organiser portal's newer tools, and the public pieces that go with them.
//
// Server actions (POST /api/organizer-tools — see api/_lib/organizerTools.ts):
// door staff logins, issuing / resending / cancelling tickets, waitlist emails.
// Direct database (firestore.rules keep each organiser to their own):
// discount codes (promoCodes) and private details (organizerPrivate).
// Public: tickets left (GET /api/availability), joining a waitlist, checking
// a discount code (POST /api/promo-check), a buyer's own ticket PDF.

import { collection, doc, getDoc, getDocs, query, setDoc, where } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { PROMO_CODES, registerPromo } from '../types';

async function post(url: string, body: Record<string, unknown>, needAuth = true): Promise<any> {
  const idToken = needAuth ? await auth.currentUser?.getIdToken() : undefined;
  if (needAuth && !idToken) throw new Error('Please sign in again.');
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, ...(idToken ? { idToken } : {}) }),
    });
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
}

/** One organiser-portal server action. `organizerId` only when an admin acts for an organiser. */
export function organizerTool<T = any>(action: string, body: Record<string, unknown> = {}, organizerId = ''): Promise<T> {
  return post('/api/organizer-tools', { action, ...body, ...(organizerId ? { organizerId } : {}) });
}

// ── Door staff ────────────────────────────────────────────────────────────

export interface StaffLogin {
  uid: string;
  name: string;
  email: string;
  status: string;
  events: string[];
  createdAt?: string;
}

export const listStaffLogins = (organizerId = '') =>
  organizerTool<{ staff: StaffLogin[] }>('staff-list', {}, organizerId).then((r) => r.staff || []);
export const createStaffLogin = (input: { name: string; email: string; password: string; events: string[] }, organizerId = '') =>
  organizerTool<StaffLogin>('staff-create', input, organizerId);
export const setStaffEvents = (uid: string, events: string[], organizerId = '') => organizerTool('staff-events', { uid, events }, organizerId);
export const setStaffPassword = (uid: string, password: string, organizerId = '') => organizerTool('staff-password', { uid, password }, organizerId);
export const setStaffStatus = (uid: string, status: 'active' | 'suspended', organizerId = '') => organizerTool('staff-status', { uid, status }, organizerId);
export const deleteStaffLogin = (uid: string, organizerId = '') => organizerTool('staff-delete', { uid }, organizerId);

// ── Tickets the organiser issues ──────────────────────────────────────────

/** Issued at once (orderId) or, without the permission, sent to the Jazba
 *  team as a request (requested). */
export interface IssueResult {
  orderId?: string;
  emailed?: boolean;
  requested?: boolean;
  requestId?: string;
}
export const issueOrganizerTicket = (
  input: { eventId: string; tier: string; quantity: number; name: string; email: string; phone?: string; note?: string; send: boolean },
  organizerId = '',
) => organizerTool<IssueResult>('issue-ticket', input, organizerId);
export const resendOrganizerTicket = (orderId: string, to = '', organizerId = '') =>
  organizerTool<{ sentTo: string }>('resend-ticket', { orderId, to }, organizerId);
export const cancelOrganizerTicket = (orderId: string, organizerId = '') => organizerTool('cancel-ticket', { orderId }, organizerId);

// ── Waitlist ──────────────────────────────────────────────────────────────

export const notifyWaitlist = (eventId: string, message = '', organizerId = '') =>
  organizerTool<{ notified: number }>('waitlist-notify', { eventId, message }, organizerId);
export const removeWaitlistEntry = (id: string, organizerId = '') => organizerTool('waitlist-remove', { id }, organizerId);

/** Public: put your name down for a sold-out event. 'joined' or 'already'. */
export async function joinWaitlist(eventId: string, input: { name: string; email: string; tier?: string }): Promise<'joined' | 'already'> {
  const email = input.email.trim().toLowerCase();
  const key = email.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);
  const id = `${eventId}__${key.length >= 3 ? key : `${key}---`}`;
  try {
    await setDoc(doc(db, 'waitlist', id), {
      eventId,
      name: input.name.trim().slice(0, 100),
      email,
      tier: (input.tier || '').slice(0, 64),
      userId: auth.currentUser?.uid || '',
      createdAt: new Date().toISOString(),
      status: 'waiting',
    });
    return 'joined';
  } catch (err: any) {
    // An entry for this email already exists (the rules allow creating it once).
    if (err?.code === 'permission-denied') return 'already';
    throw err;
  }
}

// ── Tickets left ──────────────────────────────────────────────────────────

export interface TierAvailability {
  capacity: number;
  sold: number;
  left: number | null;
  salesEnd: string;
  salesEnded: boolean;
}
export interface EventAvailability {
  eventId: string;
  capacity: number;
  sold: number;
  left: number | null;
  tiers: Record<string, TierAvailability>;
  soldOut: boolean;
  checkedAt: string;
}

export async function fetchAvailability(eventId: string): Promise<EventAvailability | null> {
  if (!eventId || eventId.startsWith('wp-')) return null;
  try {
    const res = await fetch(`/api/availability?eventId=${encodeURIComponent(eventId)}`);
    if (!res.ok) return null;
    return (await res.json()) as EventAvailability;
  } catch {
    return null;
  }
}

// ── Discount codes ────────────────────────────────────────────────────────

export interface PromoCodeDoc {
  code: string;
  organizerId: string;
  eventIds: string[];
  tiers: string[];
  /** Whole percentage off; 0 when the code takes an amount off instead. */
  percentOff: number;
  /** An amount off each ticket (instead of percentOff). */
  off?: { type: 'amount'; value: number; currency: 'PKR' | 'GBP' | 'USD' };
  /** Orders that may use it (0 = no limit). */
  maxUses: number;
  uses: number;
  /** Discounted tickets in total (0 = no limit); counted by the server. */
  maxTickets?: number;
  ticketsUsed?: number;
  /** Tickets per order (0 = no limit). */
  maxPerOrder?: number;
  startsAt: string;
  endsAt: string;
  active: boolean;
  label: string;
  createdAt: string;
  updatedAt: string;
}

export const PROMO_RE = /^[A-Z0-9]{3,24}$/;

export async function listPromoCodes(organizerId: string): Promise<PromoCodeDoc[]> {
  const snap = await getDocs(query(collection(db, 'promoCodes'), where('organizerId', '==', organizerId)));
  return snap.docs.map((d) => d.data() as PromoCodeDoc).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

/** The settings of a code an organiser chooses (the server checks them). */
export type PromoCodeInput = Pick<
  PromoCodeDoc,
  'percentOff' | 'eventIds' | 'tiers' | 'maxUses' | 'maxTickets' | 'maxPerOrder' | 'startsAt' | 'endsAt' | 'label'
> & { off?: PromoCodeDoc['off'] | null };

// Codes are saved by the server (api/_lib/organizerPromos.ts), which checks
// them, keeps the counts of uses as counted and makes sure no two codes clash.

/** Create a code. Fails with 'taken' when the code already exists anywhere. */
export async function createPromoCode(code: string, input: PromoCodeInput, organizerId = ''): Promise<void> {
  const clean = code.trim().toUpperCase();
  if (!PROMO_RE.test(clean)) throw new Error('Codes are 3–24 letters and numbers, no spaces.');
  if (PROMO_CODES.has(clean)) throw new Error('taken');
  await organizerTool('promo-create', { promo: { ...input, off: input.off || null, code: clean, active: true } }, organizerId);
}

/** Change a code's settings. `off: null` turns an amount code back into a percentage. */
export async function updatePromoCode(code: string, input: PromoCodeInput, organizerId = ''): Promise<void> {
  await organizerTool('promo-update', { promo: { ...input, off: input.off || null, code } }, organizerId);
}

export async function setPromoCodeActive(code: string, active: boolean, organizerId = ''): Promise<void> {
  await organizerTool('promo-active', { code, active }, organizerId);
}

export async function deletePromoCode(code: string, organizerId = ''): Promise<void> {
  await organizerTool('promo-delete', { code }, organizerId);
}

/** Public: does this code work on the event? Organisers' codes are checked
 *  by the server and then work like the built-in ones on this page. */
export async function checkPromoCode(code: string, eventId: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  const clean = code.trim().toUpperCase();
  try {
    const data = await post('/api/promo-check', { code: clean, eventId }, false);
    if (!data.ok) return { ok: false, reason: data.reason || 'That code isn’t valid.' };
    registerPromo(clean, eventId, {
      rate: Number(data.rate) || 0,
      ...(data.off ? { off: data.off } : {}),
      ...(data.offByTier ? { offByTier: data.offByTier } : {}),
      ...(data.tiers?.length ? { tiers: data.tiers } : {}),
      maxPerOrder: Number(data.maxPerOrder) || 0,
      ticketsLeft: typeof data.ticketsLeft === 'number' ? data.ticketsLeft : null,
    });
    return { ok: true };
  } catch (err: any) {
    return { ok: false, reason: err?.message || 'That code isn’t valid.' };
  }
}

// ── Private organiser details ─────────────────────────────────────────────

export interface PayoutDetails {
  method: 'uk' | 'iban' | 'pk' | 'other';
  accountName: string;
  bankName?: string;
  sortCode?: string;
  accountNumber?: string;
  iban?: string;
  bic?: string;
  notes?: string;
}

export interface OrganizerPrivate {
  payout?: PayoutDetails;
  /** When and by whom the bank details last changed (set by the server). */
  payoutChangedAt?: string;
  payoutChangedBy?: string;
  /** Confirmed by the Jazba team (by phone) since the last change. */
  payoutVerified?: boolean;
  payoutVerifiedAt?: string;
  payoutVerifiedBy?: string;
  notifyOnSale?: boolean;
  applicationNote?: string;
  feePercent?: number;
  reviewNote?: string;
  updatedAt?: string;
  /** What the organiser may do themselves (set by the Jazba team, on the server). */
  access?: Partial<OrganizerAccess> & { updatedAt?: string; updatedBy?: string };
}

// ── Permissions and requests (api/_lib/organizerAccess.ts) ────────────────

export type AccessMode = 'request' | 'direct';

export interface OrganizerAccess {
  tickets: AccessMode;
  comps: AccessMode;
  refunds: AccessMode;
  doorSales: boolean;
}

export const DEFAULT_ACCESS: OrganizerAccess = { tickets: 'request', comps: 'request', refunds: 'request', doorSales: false };

/** The same reading of the saved value as the server's cleanAccess(). */
export function accessOf(saved: OrganizerPrivate['access'] | null | undefined): OrganizerAccess {
  const a: any = saved || {};
  const mode = (v: unknown): AccessMode => (v === 'direct' ? 'direct' : 'request');
  return { tickets: mode(a.tickets), comps: mode(a.comps), refunds: mode(a.refunds), doorSales: a.doorSales === true };
}

export const ACCESS_AREAS: { key: Exclude<keyof OrganizerAccess, 'doorSales'>; label: string; note: string }[] = [
  { key: 'tickets', label: 'Ticket types, prices and capacity', note: 'On events already on sale. Before an event first goes on sale, the organiser sets these freely — Jazba reviews the whole event anyway.' },
  { key: 'comps', label: 'Guest list and complimentary tickets', note: 'Issuing free tickets, and cancelling ones they issued.' },
  { key: 'refunds', label: 'Refunds', note: 'Full, less the 10% admin fee, or a set amount, on card orders. The money comes back out of the organiser’s takings.' },
];

export const setOrganizerAccess = (organizerId: string, access: OrganizerAccess) =>
  organizerTool<{ access: OrganizerAccess; changed: boolean }>('access-set', { access }, organizerId);

export interface TicketSetupInput {
  eventId: string;
  ticketOptions: Record<string, unknown>[];
  capacity: number;
  priceCurrency: string;
}

/** Applied at once, or sent to the Jazba team for approval (requestId). */
export const saveEventTickets = (input: TicketSetupInput, organizerId = '') =>
  organizerTool<{ changed: boolean; applied: boolean; requestId?: string; lines: string[] }>('tickets-save', { ...input }, organizerId);

export interface OrgRefundInput {
  orderId: string;
  mode: 'full' | 'less-fee' | 'custom';
  /** custom: in the order's own currency. */
  amount?: number;
  cancel: boolean;
  reason: string;
}

export const refundOrganizerOrder = (input: OrgRefundInput, organizerId = '') =>
  organizerTool<{ done?: boolean; result?: { refunded: number; currency: string; cancelled: boolean }; requested?: boolean; requestId?: string }>(
    'refund',
    { ...input },
    organizerId,
  );

export type RequestType = 'tickets' | 'comps' | 'refund';
export type RequestStatus = 'open' | 'processing' | 'approved' | 'declined' | 'withdrawn';

export interface OrgRequest {
  id: string;
  type: RequestType;
  status: RequestStatus;
  organizerId: string;
  organizerName?: string;
  eventId: string;
  eventTitle: string;
  orderId?: string;
  summary: string;
  lines?: string[];
  by: string;
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
  decisionNote?: string;
  result?: string;
  processingAt?: string;
}

export const REQUEST_TYPE_LABELS: Record<RequestType, string> = { tickets: 'Ticket change', comps: 'Guest tickets', refund: 'Refund' };

export const listOrgRequests = (organizerId = '') =>
  organizerTool<{ requests: OrgRequest[] }>('requests-list', {}, organizerId).then((r) => r.requests || []);
export const withdrawOrgRequest = (requestId: string, organizerId = '') => organizerTool('request-withdraw', { requestId }, organizerId);
/** Admin: approve (and carry out) or decline. */
export const decideOrgRequest = (requestId: string, approve: boolean, note: string) =>
  organizerTool<{ status: RequestStatus; result: string }>('request-decide', { requestId, approve, note });

export async function getOrganizerPrivate(organizerId: string): Promise<OrganizerPrivate | null> {
  try {
    const snap = await getDoc(doc(db, 'organizerPrivate', organizerId));
    return snap.exists() ? (snap.data() as OrganizerPrivate) : null;
  } catch {
    return null;
  }
}

/** Save the organiser's own settings (never bank details — see
 *  savePayoutDetails — nor the fee or review note). */
export async function saveOrganizerPrivate(patch: Pick<OrganizerPrivate, 'notifyOnSale' | 'applicationNote'>, organizerId = ''): Promise<void> {
  const clean: Record<string, unknown> = {};
  if (typeof patch.notifyOnSale === 'boolean') clean.notifyOnSale = patch.notifyOnSale;
  if (typeof patch.applicationNote === 'string') clean.applicationNote = patch.applicationNote.slice(0, 3000);
  await organizerTool('private-save', clean, organizerId);
}

/** Bank details go through the server, which checks them, logs the change
 *  and emails the organiser and the Jazba team (api/_lib/payoutDetails.ts). */
export const savePayoutDetails = (payout: PayoutDetails, organizerId = '') =>
  organizerTool<{ changed: boolean; payoutChangedAt: string; verified: boolean }>('payout-save', { payout }, organizerId);

/** Admin: the details were confirmed with the organiser (by phone). */
export const verifyPayoutDetails = (organizerId: string) => organizerTool<{ verifiedAt: string }>('payout-verify', {}, organizerId);

// ── Activity log (written by the server; see api/_lib/activityLog.ts) ──────

export type ActivityActor = 'admin' | 'manager' | 'organizer' | 'door' | 'buyer' | 'stripe' | 'system';

export interface ActivityEntry {
  id: string;
  at: string;
  /** Email of whoever did it ("Jazba team" in an organiser's own view). */
  by: string;
  byUid?: string;
  actor: ActivityActor;
  action: string;
  summary: string;
  orderId?: string;
  eventId?: string;
  organizerId?: string;
  details?: Record<string, string | number | boolean>;
}

/** The newest activity for one organiser's events and account. */
export const listActivity = (organizerId = '') =>
  organizerTool<{ entries: ActivityEntry[] }>('activity-list', {}, organizerId).then((r) => r.entries || []);

// ── Buyer: download your own ticket ───────────────────────────────────────

export async function downloadMyTicket(orderId: string): Promise<void> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error('Please sign in again.');
  const res = await fetch('/api/my-ticket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken, orderId }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'The ticket could not be downloaded.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Jazba-Ticket-${orderId}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
