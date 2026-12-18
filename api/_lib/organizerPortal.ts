// Sales for one organiser's events, read on the server with the service
// account. Organisers never read orders from the database directly (the
// security rules keep orders to their buyer and admins); this report gives
// them exactly their own events' sales and attendee list, nothing else.
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { getDocument, queryDocuments, type DocData } from './firestoreAdmin.js';
import { buildAvailability, type EventAvailability } from './availability.js';
import { USD_RATES } from './currencyRates.js';

/** A booking's refunds so far in its own currency (`currency`). */
export function refundedLocalOf(b: DocData): number {
  const minor = Number(b.refundedMinor) || 0;
  if (minor <= 0) return 0;
  const from = String(b.refundCurrency || b.currency || 'USD').toUpperCase();
  const to = String(b.currency || 'USD').toUpperCase();
  const major = minor / 100;
  if (from === to) return major;
  return Math.round(((major / (USD_RATES[from] || 1)) * (USD_RATES[to] || 1)) * 100) / 100;
}

/** A booking's refunds so far, in USD (refunds are kept in the charge
 *  currency's minor unit; see api/_lib/refunds.ts). */
export function refundedUsdOf(b: DocData): number {
  const minor = Number(b.refundedMinor) || 0;
  if (minor <= 0) return 0;
  const rate = USD_RATES[String(b.refundCurrency || b.currency || 'USD').toUpperCase()] || 1;
  return Math.round((minor / 100 / rate) * 100) / 100;
}

export interface OrganizerTierStats {
  name: string;
  sold: number;
  revenueUsd: number;
}

export interface OrganizerEventStats {
  id: string;
  title: string;
  status: string;
  date: string;
  image: string;
  venue: string;
  capacity: number;
  ticketsSold: number;
  /** Paid through Jazba (online and Jazba's own sales), less refunds —
   *  what payouts are worked out from. Door sales are left out. */
  revenueUsd: number;
  orders: number;
  passes: number;
  checkedIn: number;
  /** Free tickets (guest list / complimentary) among ticketsSold. */
  complimentary: number;
  /** Tickets sold at the door by the organiser's team (among ticketsSold),
   *  and what was taken for them (USD) — money the organiser already has. */
  doorSold: number;
  doorRevenueUsd: number;
  tiers: OrganizerTierStats[];
  /** Tickets left per ticket type, sales-end status — same as the checkout. */
  availability: EventAvailability;
  waitlist: number;
}

export interface OrganizerWaitlistEntry {
  id: string;
  eventId: string;
  eventTitle: string;
  name: string;
  email: string;
  tier: string;
  createdAt: string;
  status: string;
  notifiedAt: string;
}

/** One admission pass of an order, for the organiser's guest list. */
export interface OrganizerPass {
  id: string;
  status: 'active' | 'scanned' | 'cancelled';
  /** People this pass admits once known (set at its first check-in; 0 before). */
  people: number;
  /** People let in on it so far. */
  peopleIn: number;
  /** Last check-in time ('' when nobody has come in). */
  checkedInAt: string;
}

/** Marketing consent the buyer gave this organiser at checkout. */
export interface OrganizerConsent {
  email: boolean;
  whatsapp: boolean;
  /** WhatsApp number ('' unless whatsapp). */
  phone: string;
  at: string;
  version: string;
  wording: string;
}

export interface OrganizerOrder {
  id: string;
  eventId: string;
  eventTitle: string;
  buyerName: string;
  buyerEmail: string;
  tierName: string;
  quantity: number;
  amountUsd: number;
  /** Refunded so far (USD). Sales figures count amountUsd − refundedUsd. */
  refundedUsd: number;
  /** Refunded so far in the order's own currency (like amountLocal). */
  refundedLocal: number;
  /** Whether money was taken, whatever happened to the order since. */
  paymentStatus: 'paid' | 'pending' | 'failed';
  currency: string;
  amountLocal: number;
  createdAt: string;
  status: 'paid' | 'pending' | 'failed' | 'cancelled';
  source: 'online' | 'admin' | 'organizer' | 'door';
  /** Door sales: 'cash' or 'card' ('' for every other order). */
  doorPayment: '' | 'cash' | 'card';
  /** Who holds the money: Jazba, or the organiser (their door sales). */
  collectedBy: 'jazba' | 'organizer';
  /** A paid card order with money left to refund. */
  canRefund: boolean;
  complimentary: boolean;
  phone: string;
  promoCode: string;
  /** The tracking link the buyer came through (?ref=…), '' if none. */
  ref: string;
  emailedTo: string;
  tier: string;
  passes: OrganizerPass[];
  refundStatus: string;
  /** When the buyer accepted the terms at checkout ('' for older orders). */
  termsAcceptedAt: string;
  /** Opt-in for this organiser's marketing; null when not given. */
  marketing: OrganizerConsent | null;
}

export interface OrganizerReport {
  organizerId: string;
  events: OrganizerEventStats[];
  orders: OrganizerOrder[];
  waitlist: OrganizerWaitlistEntry[];
  totals: { revenueUsd: number; ticketsSold: number; orders: number; checkedIn: number; followers: number; liveEvents: number };
  generatedAt: string;
}

function orderStatus(b: DocData): OrganizerOrder['status'] {
  if (b.bookingStatus === 'cancelled') return 'cancelled';
  if (b.paymentStatus === 'paid') return 'paid';
  return b.paymentStatus === 'failed' ? 'failed' : 'pending';
}

function eventDate(e: DocData): string {
  if (e.fullDate) return String(e.fullDate);
  return [e.date, e.year].filter(Boolean).join(' ') || 'Date TBA';
}

export async function organizerReport(sa: ServiceAccount | null, organizerUid: string): Promise<OrganizerReport> {
  const events = await queryDocuments(sa, 'events', [{ field: 'organizerId', op: 'EQUAL', value: organizerUid }]);
  const ids = events.map((e) => e.id);
  const [bookings, tickets, follows, waitlistDocs] = await Promise.all([
    queryDocuments(sa, 'bookings', [{ field: 'eventId', op: 'IN', value: ids }]),
    queryDocuments(sa, 'tickets', [{ field: 'eventId', op: 'IN', value: ids }]),
    queryDocuments(sa, 'follows', [
      { field: 'targetType', op: 'EQUAL', value: 'organizer' },
      { field: 'targetId', op: 'EQUAL', value: organizerUid },
    ]),
    queryDocuments(sa, 'waitlist', [{ field: 'eventId', op: 'IN', value: ids }]).catch(() => [] as DocData[]),
  ]);

  // Orders saved without a billing name/email (older or admin-issued ones):
  // fall back to the buyer's account.
  const missing = [...new Set(bookings.filter((b) => !b.billingEmail && b.userId).map((b) => String(b.userId)))].slice(0, 200);
  const accounts = new Map<string, DocData>();
  await Promise.all(
    missing.map(async (uid) => {
      const u = await getDocument(sa, `users/${uid}`).catch(() => null);
      if (u) accounts.set(uid, u);
    }),
  );

  const titleOf = new Map(events.map((e) => [e.id, String(e.title || 'Untitled event')]));
  const passesOf = new Map<string, OrganizerPass[]>();
  for (const t of tickets) {
    const list = passesOf.get(String(t.bookingId || '')) || [];
    const checkIns: any[] = Array.isArray(t.checkIns) ? t.checkIns : [];
    const peopleIn = Math.max(0, Number(t.peopleIn) || 0);
    const status = t.status === 'scanned' || t.status === 'cancelled' ? t.status : 'active';
    list.push({
      id: t.id,
      status,
      people: Math.max(0, Number(t.people) || 0),
      // Older passes were checked in without a head count: one person.
      peopleIn: status === 'scanned' && peopleIn === 0 ? 1 : peopleIn,
      checkedInAt: String(checkIns[checkIns.length - 1]?.at || t.scannedAt || ''),
    });
    passesOf.set(String(t.bookingId || ''), list);
  }
  const consentFor = (b: DocData): OrganizerConsent | null => {
    const mc = b.marketingConsent;
    if (!mc || typeof mc !== 'object' || mc.organizerId !== organizerUid || (!mc.email && !mc.whatsapp)) return null;
    return {
      email: mc.email === true,
      whatsapp: mc.whatsapp === true,
      phone: mc.whatsapp === true ? String(mc.phone || '') : '',
      at: String(mc.at || ''),
      version: String(mc.version || ''),
      wording: String(mc.wording || ''),
    };
  };
  const orders: OrganizerOrder[] = bookings
    .map((b) => {
      const account = accounts.get(String(b.userId || ''));
      return {
        id: b.id,
        eventId: String(b.eventId || ''),
        eventTitle: titleOf.get(String(b.eventId)) || String(b.eventTitle || ''),
        buyerName: String(b.billingName || account?.name || ''),
        buyerEmail: String(b.billingEmail || account?.email || ''),
        tierName: String(b.tierName || b.ticketType || 'General admission'),
        quantity: Math.max(1, Number(b.quantity) || 1),
        amountUsd: Number(b.amount ?? b.pricePaid) || 0,
        refundedUsd: refundedUsdOf(b),
        refundedLocal: refundedLocalOf(b),
        paymentStatus: b.paymentStatus === 'paid' ? ('paid' as const) : b.paymentStatus === 'failed' ? ('failed' as const) : ('pending' as const),
        currency: String(b.currency || 'USD'),
        amountLocal: Number(b.amountLocal) || 0,
        createdAt: String(b.createdAt || b.bookingDate || ''),
        status: orderStatus(b),
        source:
          b.source === 'admin'
            ? ('admin' as const)
            : b.source === 'organizer'
              ? ('organizer' as const)
              : b.source === 'door'
                ? ('door' as const)
                : ('online' as const),
        doorPayment: b.source !== 'door' ? ('' as const) : b.paymentMethod === 'card-in-person' ? ('card' as const) : ('cash' as const),
        collectedBy: b.source === 'door' && b.collectedBy !== 'jazba' ? ('organizer' as const) : ('jazba' as const),
        canRefund: b.paymentMethod === 'stripe' && b.paymentStatus === 'paid' && b.refundStatus !== 'refunded',
        // No money taken: guest list passes and orders a 100% code covered.
        complimentary: b.paymentMethod === 'complimentary' || b.paymentMethod === 'free',
        phone: String(b.billingPhone || ''),
        promoCode: b.promoApplied ? String(b.promoCode || 'Yes') : '',
        ref: typeof b.ref === 'string' ? b.ref : '',
        emailedTo: String(b.emailedTo || ''),
        tier: String(b.tier || b.ticketType || 'general'),
        passes: (passesOf.get(b.id) || []).sort((x, y) => x.id.localeCompare(y.id, 'en', { numeric: true })),
        refundStatus: String(b.refundStatus || ''),
        termsAcceptedAt: String(b.termsAcceptedAt || ''),
        marketing: consentFor(b),
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const stats: OrganizerEventStats[] = events.map((e) => {
    const sold = orders.filter((o) => o.eventId === e.id && o.status === 'paid');
    const viaJazba = sold.filter((o) => o.collectedBy === 'jazba');
    const atDoor = sold.filter((o) => o.collectedBy === 'organizer');
    const tiers = new Map<string, OrganizerTierStats>();
    for (const o of sold) {
      const t = tiers.get(o.tierName) || { name: o.tierName, sold: 0, revenueUsd: 0 };
      t.sold += o.quantity;
      t.revenueUsd += Math.max(0, o.amountUsd - o.refundedUsd);
      tiers.set(o.tierName, t);
    }
    const passes = tickets.filter((t) => t.eventId === e.id && t.status !== 'cancelled');
    const eventBookings = bookings.filter((b) => b.eventId === e.id);
    return {
      id: e.id,
      title: String(e.title || 'Untitled event'),
      status: String(e.status || 'draft'),
      date: eventDate(e),
      image: String(e.image || e.bannerImage || ''),
      venue: [e.venue, e.city].filter(Boolean).join(', '),
      capacity: Number(e.capacity) || 0,
      ticketsSold: sold.reduce((s, o) => s + o.quantity, 0),
      revenueUsd: viaJazba.reduce((s, o) => s + Math.max(0, o.amountUsd - o.refundedUsd), 0),
      orders: sold.length,
      passes: passes.length,
      checkedIn: passes.filter((t) => t.status === 'scanned').length,
      complimentary: sold.filter((o) => o.complimentary).reduce((s, o) => s + o.quantity, 0),
      doorSold: atDoor.reduce((s, o) => s + o.quantity, 0),
      doorRevenueUsd: atDoor.reduce((s, o) => s + o.amountUsd, 0),
      tiers: [...tiers.values()],
      availability: buildAvailability(e, eventBookings),
      waitlist: waitlistDocs.filter((w) => w.eventId === e.id && w.status !== 'notified').length,
    };
  });

  return {
    organizerId: organizerUid,
    events: stats,
    orders: orders.slice(0, 2000),
    waitlist: waitlistDocs
      .map((w) => ({
        id: w.id,
        eventId: String(w.eventId || ''),
        eventTitle: titleOf.get(String(w.eventId)) || '',
        name: String(w.name || ''),
        email: String(w.email || ''),
        tier: String(w.tier || ''),
        createdAt: String(w.createdAt || ''),
        status: String(w.status || 'waiting'),
        notifiedAt: String(w.notifiedAt || ''),
      }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    totals: {
      revenueUsd: stats.reduce((s, e) => s + e.revenueUsd, 0),
      ticketsSold: stats.reduce((s, e) => s + e.ticketsSold, 0),
      orders: stats.reduce((s, e) => s + e.orders, 0),
      checkedIn: stats.reduce((s, e) => s + e.checkedIn, 0),
      followers: follows.length,
      liveEvents: stats.filter((e) => e.status === 'published').length,
    },
    generatedAt: new Date().toISOString(),
  };
}
