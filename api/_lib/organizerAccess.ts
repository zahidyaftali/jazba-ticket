// What an organiser may change themselves, and what goes to the Jazba team
// for approval first.
//
// An admin sets this per organiser (organizerPrivate/<id>.access — no
// browser can write it, see firestore.rules). Each area is either
//   'request' — the organiser asks, an admin approves or declines in
//               Admin → Requests, and only then is it done; or
//   'direct'  — done at once.
// Unless an admin chose otherwise, organisers change the tickets of their own
// events directly, and ask for guest tickets and refunds.
// Door sales are on or off. Every change and every request is written to
// the activity log and emailed, so nothing happens unseen.
import { createHash } from 'node:crypto';
import { HttpError, type Account } from './adminAuth.js';
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { createDocuments, getDocument, patchDocument, queryDocuments, type DocData } from './firestoreAdmin.js';
import { countsAsSold, tierOfBooking } from './availability.js';
import { USD_RATES } from './currencyRates.js';
import { logActivity, type ActivityActor } from './activityLog.js';
import { ADMIN_INBOX, SITE, layout, organizerRecipients, para, row } from './organizerEmails.js';
import { resolveOrganizer } from './payoutDetails.js';
import { escapeHtml, sendEmail, type MailConfig } from './sendEmail.js';

// ── Permissions ───────────────────────────────────────────────────────────

export type AccessMode = 'request' | 'direct';

export interface OrganizerAccess {
  /** Ticket types, prices and capacity of events already on sale. */
  tickets: AccessMode;
  /** Guest list / complimentary tickets. */
  comps: AccessMode;
  /** Refunds of card orders. */
  refunds: AccessMode;
  /** Selling tickets at the door (the organiser and their door staff). */
  doorSales: boolean;
}

export const DEFAULT_ACCESS: OrganizerAccess = { tickets: 'direct', comps: 'request', refunds: 'request', doorSales: false };
/** When the saved permissions can't be read: nothing without asking. */
const ASK_FIRST: OrganizerAccess = { ...DEFAULT_ACCESS, tickets: 'request' };

export const ACCESS_LABELS: Record<keyof OrganizerAccess, string> = {
  tickets: 'Ticket types, prices and capacity',
  comps: 'Guest list and complimentary tickets',
  refunds: 'Refunds',
  doorSales: 'Door sales',
};

const modeOf = (v: unknown): AccessMode => (v === 'direct' ? 'direct' : 'request');

export function cleanAccess(v: unknown): OrganizerAccess {
  const a: any = v && typeof v === 'object' ? v : {};
  return { tickets: a.tickets === 'request' ? 'request' : 'direct', comps: modeOf(a.comps), refunds: modeOf(a.refunds), doorSales: a.doorSales === true };
}

export function describeAccessValue(key: keyof OrganizerAccess, a: OrganizerAccess): string {
  if (key === 'doorSales') return a.doorSales ? 'On' : 'Off';
  return a[key] === 'direct' ? 'Can do it directly' : 'Asks Jazba first';
}

/** An organiser's permissions (by their login uid). */
export async function accessFor(sa: ServiceAccount, organizerUid: string): Promise<OrganizerAccess> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(organizerUid)) return { ...ASK_FIRST };
  const { privId } = await resolveOrganizer(sa, organizerUid);
  const priv = await getDocument(sa, `organizerPrivate/${privId}`).catch(() => undefined);
  return priv === undefined ? { ...ASK_FIRST } : cleanAccess(priv?.access);
}

const actorOf = (account: Account): ActivityActor => (account.isAdmin ? 'admin' : account.role === 'manager' ? 'manager' : 'organizer');

/** An admin changes an organiser's permissions. */
export async function setAccess(
  sa: ServiceAccount,
  mail: MailConfig | null,
  account: Account,
  organizerUid: string,
  raw: unknown,
): Promise<{ access: OrganizerAccess; changed: boolean }> {
  if (!account.isAdmin) throw new HttpError('Only the Jazba team can change what an organiser may do.', 403);
  const { privId, org } = await resolveOrganizer(sa, organizerUid);
  if (!org) throw new HttpError('Organiser not found.', 404);
  const priv = await getDocument(sa, `organizerPrivate/${privId}`).catch(() => null);
  const before = cleanAccess(priv?.access);
  const next = cleanAccess(raw);
  const keys = Object.keys(ACCESS_LABELS) as (keyof OrganizerAccess)[];
  const changes = keys.filter((k) => before[k] !== next[k]);
  if (!changes.length) return { access: next, changed: false };

  const now = new Date().toISOString();
  await patchDocument(sa, `organizerPrivate/${privId}`, { access: { ...next, updatedAt: now, updatedBy: account.email } });
  const orgName = String(org.companyName || 'Organiser');
  const lines = changes.map((k) => `${ACCESS_LABELS[k]}: ${describeAccessValue(k, before)} → ${describeAccessValue(k, next)}`);
  await logActivity(sa, {
    by: account.email,
    byUid: account.uid,
    actor: 'admin',
    action: 'access.change',
    summary: `Changed what ${orgName} can do: ${lines.join('; ')}`,
    organizerId: String(org.userId || organizerUid),
  });
  if (mail) {
    const to = await organizerRecipients(sa, org).catch(() => '');
    if (to) {
      await sendEmail(mail, {
        to,
        subject: 'What you can do in your Jazba organiser portal has changed',
        html: layout(
          'Your organiser permissions changed',
          para(`Hi ${orgName},`) +
            para('The Jazba team has changed what you can do yourself in your organiser portal:') +
            `<table style="border-collapse:collapse;width:100%">${keys.map((k) => row(ACCESS_LABELS[k], describeAccessValue(k, next))).join('')}</table>` +
            para('“Asks Jazba first” means you send a request from the portal and we approve it, usually within a day. Everything you do is recorded in your Activity page.'),
          { label: 'Open your portal', href: `${SITE}/organizer` },
        ),
        replyTo: ADMIN_INBOX,
      }).catch((err: any) => console.error('Access change email failed:', err?.message || err));
    }
  }
  return { access: next, changed: true };
}

// ── Ticket types, prices and capacity ─────────────────────────────────────

/** The lowest ticket price we can charge (src/seedLiveEvents.ts MIN_TICKET_USD). */
export const MIN_TICKET_USD = 0.5;
const OPTION_ID = /^[A-Za-z0-9_-]{1,64}$/;
const CURRENCIES = ['GBP', 'USD', 'PKR'];

export interface TicketSetup {
  ticketOptions: Record<string, unknown>[];
  /** Total capacity of the event, 0 = no overall limit. */
  capacity: number;
  priceCurrency: string;
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const whole = (v: unknown, max: number) => Math.min(max, Math.max(0, Math.round(Number(v) || 0)));

function slugId(name: string, taken: Set<string>): string {
  const base =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'ticket';
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

/** The ticket setup an organiser sent, checked and tidied. A saved ticket
 *  type keeps its id (orders and discount codes point at it) and any
 *  setting the editor doesn't show (e.g. an offer price). */
export function cleanTicketSetup(ev: DocData, raw: any): TicketSetup {
  const list: any[] = Array.isArray(raw?.ticketOptions) ? raw.ticketOptions : [];
  if (!list.length) throw new HttpError('Add at least one ticket type.');
  if (list.length > 20) throw new HttpError('An event can have up to 20 ticket types.');
  const priceCurrency = CURRENCIES.includes(raw?.priceCurrency) ? String(raw.priceCurrency) : '';
  if (!priceCurrency) throw new HttpError('Choose the currency your prices are in.');
  const saved: any[] = Array.isArray(ev.ticketOptions) ? ev.ticketOptions : [];
  const taken = new Set<string>();
  const ticketOptions = list.map((o) => {
    const name = text(o?.name, 80);
    if (!name) throw new HttpError('Give every ticket type a name.');
    const price = Number(o?.price);
    if (!Number.isFinite(price) || price < MIN_TICKET_USD) {
      throw new HttpError(`${name}: the price is below the lowest we can charge. Check the price and the “Prices in” currency.`);
    }
    if (price > 25000) throw new HttpError(`${name}: that price looks too high. Check the price and the “Prices in” currency.`);
    let id = typeof o?.id === 'string' && OPTION_ID.test(o.id) ? o.id : '';
    if (!id || taken.has(id)) id = slugId(name, new Set([...taken, ...saved.map((s) => String(s?.id || ''))]));
    taken.add(id);
    const before = saved.find((s) => s?.id === id) || {};
    const { note: _n, capacity: _c, salesEnd: _s, groupSize: _g, name: _name, price: _p, id: _id, ...kept } = before;
    // A price shown the same as before is the same price: keep the saved
    // figure exactly (the editor converts what's typed back to USD).
    const savedPrice = Number(before.price);
    const samePrice = savedPrice > 0 && shownPrice(savedPrice, priceCurrency) === shownPrice(price, priceCurrency);
    const note = text(o?.note, 200);
    const capacity = whole(o?.capacity, 100000);
    const groupSize = whole(o?.groupSize, 20);
    let salesEnd = '';
    if (o?.salesEnd) {
      const t = Date.parse(String(o.salesEnd));
      if (!Number.isFinite(t)) throw new HttpError(`${name}: the end of sales isn’t a valid date.`);
      salesEnd = new Date(t).toISOString();
    }
    return {
      ...kept,
      id,
      name,
      price: samePrice ? savedPrice : price,
      ...(note ? { note } : {}),
      ...(capacity ? { capacity } : {}),
      ...(salesEnd ? { salesEnd } : {}),
      ...(groupSize > 1 ? { groupSize } : {}),
    };
  });
  return { ticketOptions, capacity: whole(raw?.capacity, 1000000), priceCurrency };
}

/** Tickets sold so far: in total and by ticket type. */
export function soldCounts(bookings: DocData[]): { total: number; byType: Record<string, number> } {
  const byType: Record<string, number> = {};
  let total = 0;
  for (const b of bookings.filter(countsAsSold)) {
    const q = Math.max(1, Number(b.quantity) || 1);
    total += q;
    byType[tierOfBooking(b)] = (byType[tierOfBooking(b)] || 0) + q;
  }
  return { total, byType };
}

/** Why a setup can't be used given what's sold ('' when it can). */
export function ticketSetupProblem(setup: TicketSetup, sold: { total: number; byType: Record<string, number> }): string {
  for (const o of setup.ticketOptions as any[]) {
    const s = sold.byType[o.id] || 0;
    if (o.capacity && o.capacity < s) return `${o.name}: ${s} are sold already, so the quantity can’t be lower than that.`;
  }
  if (setup.capacity && setup.capacity < sold.total) return `${sold.total} tickets are sold already, so the total capacity can’t be lower than that.`;
  return '';
}

/** A USD price as buyers see it in `currency` (whole rupees, else pennies). */
export function shownPrice(usd: number, currency: string): number {
  const v = usd * (USD_RATES[currency] || 1);
  return currency === 'PKR' ? Math.round(v) : Math.round(v * 100) / 100;
}

export function fmtPrice(usd: number, currency: string): string {
  const cur = CURRENCIES.includes(currency) ? currency : 'USD';
  const v = usd * (USD_RATES[cur] || 1);
  if (cur === 'PKR') return `Rs ${Math.round(v).toLocaleString('en-US')}`;
  return `${cur === 'GBP' ? '£' : '$'}${(Math.round(v * 100) / 100).toFixed(2)}`;
}

const limitText = (n: number) => (n > 0 ? n.toLocaleString('en-US') : 'no limit');
const endText = (iso: string) => (iso ? `${iso.slice(0, 16).replace('T', ' ')} UTC` : 'none');

/** The changes, one readable line each. */
export function describeTicketChanges(ev: DocData, setup: TicketSetup): string[] {
  const before: any[] = Array.isArray(ev.ticketOptions) ? ev.ticketOptions : [];
  const after = setup.ticketOptions as any[];
  const cur = setup.priceCurrency;
  const out: string[] = [];
  if ((ev.priceCurrency || '') && ev.priceCurrency !== cur) out.push(`Prices now in ${cur} (were ${ev.priceCurrency})`);
  for (const o of after) {
    const b = before.find((x) => x?.id === o.id);
    if (!b) {
      out.push(`Added ${o.name} at ${fmtPrice(o.price, cur)}${o.capacity ? `, ${limitText(o.capacity)} available` : ''}`);
      continue;
    }
    if (b.name !== o.name) out.push(`Renamed ${b.name} to ${o.name}`);
    if (shownPrice(Number(b.price) || 0, cur) !== shownPrice(o.price, cur)) out.push(`${o.name}: price ${fmtPrice(Number(b.price) || 0, cur)} → ${fmtPrice(o.price, cur)}`);
    if ((Number(b.capacity) || 0) !== (o.capacity || 0)) out.push(`${o.name}: quantity ${limitText(Number(b.capacity) || 0)} → ${limitText(o.capacity || 0)}`);
    if (String(b.salesEnd || '') !== String(o.salesEnd || '')) out.push(`${o.name}: sales end ${endText(String(b.salesEnd || ''))} → ${endText(String(o.salesEnd || ''))}`);
    if ((Number(b.groupSize) || 1) !== (o.groupSize || 1)) out.push(`${o.name}: people per ticket ${Number(b.groupSize) || 1} → ${o.groupSize || 1}`);
    if (String(b.note || '') !== String(o.note || '')) out.push(`${o.name}: description changed`);
  }
  for (const b of before) if (b?.id && !after.some((o) => o.id === b.id)) out.push(`Removed ${b.name || b.id} (tickets already sold stay valid)`);
  if ((Number(ev.capacity) || 0) !== setup.capacity) out.push(`Total capacity ${limitText(Number(ev.capacity) || 0)} → ${limitText(setup.capacity)}`);
  if (!out.length && before.map((b) => b?.id).join() !== after.map((o) => o.id).join()) out.push('Changed the order of the ticket types');
  return out;
}

/** A short fingerprint of an event's ticket setup, to tell whether it
 *  changed between a request and its approval. */
export function ticketFingerprint(ev: DocData): string {
  const basis = JSON.stringify({ o: ev.ticketOptions || [], c: Number(ev.capacity) || 0, p: ev.priceCurrency || '' });
  return createHash('sha256').update(basis).digest('hex').slice(0, 16);
}

export async function applyTicketSetup(sa: ServiceAccount, ev: DocData, setup: TicketSetup, by: string): Promise<void> {
  const prices = (setup.ticketOptions as any[]).map((o) => Number(o.price)).filter((p) => p > 0);
  const fromPrice = prices.length ? Math.min(...prices) : 0;
  const now = new Date().toISOString();
  await patchDocument(
    sa,
    `events/${ev.id}`,
    {
      ticketOptions: setup.ticketOptions,
      capacity: setup.capacity,
      priceCurrency: setup.priceCurrency,
      // Older screens read these; the ticket types are what's sold.
      price: fromPrice,
      tierPrices: { general: fromPrice },
      ticketsChangedAt: now,
      ticketsChangedBy: by,
      updatedAt: now,
    },
    { mustExist: true },
  );
}

// ── Requests ──────────────────────────────────────────────────────────────

export type RequestType = 'tickets' | 'comps' | 'refund';
export type RequestStatus = 'open' | 'processing' | 'approved' | 'declined' | 'withdrawn';

export const REQUEST_LABELS: Record<RequestType, string> = {
  tickets: 'Ticket change',
  comps: 'Guest tickets',
  refund: 'Refund',
};

/** A request stuck in 'processing' this long (the server stopped half way)
 *  can be decided again. */
export const PROCESSING_TIMEOUT_MS = 10 * 60 * 1000;

export interface NewRequest {
  type: RequestType;
  organizerId: string;
  ev: DocData;
  orderId?: string;
  summary: string;
  lines: string[];
  payload: Record<string, unknown>;
  fingerprint?: string;
}

function requestId(now: Date): string {
  return `REQ-${now.toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
}

export async function listRequests(sa: ServiceAccount, organizerId: string): Promise<DocData[]> {
  const docs = await queryDocuments(sa, 'requests', [{ field: 'organizerId', op: 'EQUAL', value: organizerId }]);
  return docs.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, 200);
}

export async function createRequest(sa: ServiceAccount, mail: MailConfig | null, account: Account, input: NewRequest): Promise<DocData> {
  const existing = await listRequests(sa, input.organizerId);
  const open = existing.filter((r) => r.status === 'open' || r.status === 'processing');
  if (open.length >= 50) throw new HttpError('You have 50 requests waiting already. Please wait for the Jazba team to deal with them.', 429);
  if (input.type === 'refund' && open.some((r) => r.type === 'refund' && r.orderId === input.orderId)) {
    throw new HttpError('There is already a refund request for this order. You can withdraw it from Requests and send a new one.', 409);
  }
  const now = new Date();
  const orgDoc = (await resolveOrganizer(sa, input.organizerId).catch(() => ({ org: null }))).org;
  const req = {
    id: requestId(now),
    type: input.type,
    status: 'open' as RequestStatus,
    organizerId: input.organizerId,
    organizerName: String(orgDoc?.companyName || ''),
    eventId: String(input.ev.id || ''),
    eventTitle: String(input.ev.title || ''),
    orderId: input.orderId || '',
    summary: input.summary.slice(0, 300),
    lines: input.lines.slice(0, 40).map((l) => l.slice(0, 300)),
    payload: input.payload,
    fingerprint: input.fingerprint || '',
    by: account.email || account.uid,
    byUid: account.uid,
    createdAt: now.toISOString(),
  };
  // A newer ticket change for the same event replaces one still waiting.
  const replaced = input.type === 'tickets' ? open.filter((r) => r.type === 'tickets' && r.eventId === req.eventId && r.status === 'open') : [];
  const result = await createDocuments(sa, [{ path: `requests/${req.id}`, data: req }]);
  if (result === 'exists') throw new HttpError('Please try again.', 409);
  for (const r of replaced) {
    await patchDocument(sa, `requests/${r.id}`, { status: 'withdrawn', decidedAt: req.createdAt, decidedBy: req.by, decisionNote: `Replaced by ${req.id}` }).catch(() => undefined);
  }

  await logActivity(sa, {
    by: req.by,
    byUid: account.uid,
    actor: actorOf(account),
    action: `request.${input.type}`,
    summary: `Asked Jazba: ${req.summary}`,
    orderId: req.orderId,
    eventId: req.eventId,
    organizerId: input.organizerId,
    details: { request: req.id },
  });
  if (mail) {
    await sendEmail(mail, {
      to: ADMIN_INBOX,
      subject: `Request from ${req.organizerName || 'an organiser'}: ${REQUEST_LABELS[input.type]} — ${req.eventTitle}`,
      html: layout(
        `${REQUEST_LABELS[input.type]} request`,
        para(`${req.organizerName || 'An organiser'} (${req.by}) asks:`) +
          para(req.summary) +
          (req.lines.length ? `<ul style="font-size:14px;line-height:1.6;padding-left:18px">${req.lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>` : '') +
          `<table style="border-collapse:collapse;width:100%">${[row('Event', req.eventTitle), row('Order', req.orderId), row('Request', req.id)].join('')}</table>`,
        { label: 'Approve or decline', href: `${SITE}/admin/requests` },
      ),
    }).catch((err: any) => console.error('Request notice failed:', err?.message || err));
  }
  return req as unknown as DocData;
}

/** Tell the organiser what was decided. */
export async function emailDecision(sa: ServiceAccount, mail: MailConfig | null, r: DocData, approved: boolean, note: string, result: string): Promise<void> {
  if (!mail) return;
  const { org } = await resolveOrganizer(sa, String(r.organizerId || '')).catch(() => ({ org: null as DocData | null }));
  const to = org ? await organizerRecipients(sa, org).catch(() => '') : '';
  if (!to) return;
  const label = REQUEST_LABELS[r.type as RequestType] || 'Request';
  await sendEmail(mail, {
    to,
    subject: `${label} ${approved ? 'approved' : 'declined'} — ${r.eventTitle || 'your event'}`,
    html: layout(
      `Your request was ${approved ? 'approved' : 'declined'}`,
      para(`Your request: ${r.summary}`) +
        (approved ? para(result ? `Done: ${result}.` : 'It has been done.') : '') +
        (note ? para(`Note from the Jazba team: ${note}`) : '') +
        (!approved ? para(`Questions? Reply to this email or write to ${ADMIN_INBOX}.`) : ''),
      { label: 'See your requests', href: `${SITE}/organizer/requests` },
    ),
    replyTo: ADMIN_INBOX,
  }).catch((err: any) => console.error('Request decision email failed:', err?.message || err));
}
