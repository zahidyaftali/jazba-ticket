import { useMemo } from "react";
import type { Booking } from "../../../services/backendService";
import { peoplePerPass, tierDisplayName, type EventItem } from "../../../types";
import { SEED_LIVE_EVENTS } from "../../../seedLiveEvents";
import { useAdmin, tierKey, type AdminEvent, type EventInfo } from "../AdminContext";
import { convertMoney, money, type Tone } from "../ui";

// What each event has sold, split by package. Used by the events list, an
// event's own dashboard and the reports. Read-only: it only counts what's there.

export interface PackageStats {
  id: string;
  name: string;
  /** People one ticket admits (4 on a group-of-4 package). */
  groupSize: number;
  orders: number;
  /** Tickets on active orders (cancelled orders don't count). */
  tickets: number;
  /** People those tickets admit. */
  people: number;
  checkedIn: number;
  paid: number;
  complimentary: number;
  unpaid: number;
  online: number;
  /** Issued by the Jazba team or the organiser in their portal. */
  portal: number;
  /** Sold at the door in Jazba Scan (cash or card). */
  door: number;
  cancelled: number;
  /** Paid money by currency, e.g. { PKR: 120000, USD: 25 }. */
  revenue: Record<string, number>;
}

export interface EventStats {
  id: string;
  info: EventInfo;
  packages: PackageStats[];
  total: PackageStats;
}

export const emptyStats = (id: string, name: string, groupSize = 1): PackageStats => ({
  id,
  name,
  groupSize,
  orders: 0,
  tickets: 0,
  people: 0,
  checkedIn: 0,
  paid: 0,
  complimentary: 0,
  unpaid: 0,
  online: 0,
  portal: 0,
  door: 0,
  cancelled: 0,
  revenue: {},
});

/** What the order paid, in the currency it was agreed in. */
export function paidAmount(b: Booking): { currency: string; amount: number } {
  if (b.currency && b.currency !== "USD" && typeof b.amountLocal === "number") return { currency: b.currency, amount: b.amountLocal };
  return { currency: "USD", amount: Number(b.amount ?? b.pricePaid) || 0 };
}

export function addInto(into: PackageStats, from: PackageStats) {
  into.orders += from.orders;
  into.tickets += from.tickets;
  into.people += from.people;
  into.checkedIn += from.checkedIn;
  into.paid += from.paid;
  into.complimentary += from.complimentary;
  into.unpaid += from.unpaid;
  into.online += from.online;
  into.portal += from.portal;
  into.door += from.door;
  into.cancelled += from.cancelled;
  for (const [c, v] of Object.entries(from.revenue)) into.revenue[c] = (into.revenue[c] || 0) + v;
}

/** Money paid in several currencies, added up in one (the portal's choice). */
export function revenueIn(r: Record<string, number>, currency: string): number {
  return Object.entries(r).reduce((sum, [c, v]) => sum + convertMoney(v, c, currency), 0);
}

/** "£2,316.40", or "—" when nothing is paid yet. */
export function revenueLabel(r: Record<string, number>, currency: string): string {
  const total = revenueIn(r, currency);
  return total > 0 ? money(total, currency) : "—";
}

export const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

/** Tickets really sold: paid for, or given free (guest list, 100% codes). */
export const soldOf = (p: PackageStats) => p.paid + p.complimentary;

/** Every ticket an event has for sale; 0 when there's no limit. */
export function ticketLimit(event?: EventItem): number {
  if (!event) return 0;
  const own = Number(event.capacity) || 0;
  if (own > 0) return own;
  const each = (event.ticketOptions || []).map((o) => Number(o.capacity) || 0);
  return each.length && each.every((n) => n > 0) ? each.reduce((a, b) => a + b, 0) : 0;
}

export type EventPhase = "live" | "review" | "draft" | "past" | "cancelled";

/** Where an event stands, in the words used across the portal. */
export function eventPhase(e: AdminEvent, info: EventInfo): { id: EventPhase; label: string; tone: Tone } {
  // Events written in the site's own code are live without a saved status.
  const status = e.source === "wordpress" ? "published" : e.status || (SEED_LIVE_EVENTS.some((s) => s.id === e.id) ? "published" : "draft");
  if (status === "pending") return { id: "review", label: "In review", tone: "warning" };
  if (status === "cancelled") return { id: "cancelled", label: "Cancelled", tone: "negative" };
  if (status === "draft") return { id: "draft", label: "Draft", tone: "neutral" };
  if (status === "completed" || (info.timestamp !== null && !info.upcoming)) return { id: "past", label: "Ended", tone: "info" };
  return { id: "live", label: "Published", tone: "positive" };
}

/** Every event with tickets (and upcoming ones that sell here), soonest first. */
export function useEventStats(): { stats: EventStats[]; statsFor: (id: string) => EventStats } {
  const { data, allEvents, eventById, eventInfo, tierName, passesFor, peopleOnPass } = useAdmin();
  const stats = useMemo(() => {
    const byEvent = new Map<string, Map<string, PackageStats>>();
    const bookingFor = new Map<string, Booking>();

    const pkgFor = (b: Booking) => {
      const event = eventById(b.eventId);
      let pkgs = byEvent.get(b.eventId);
      if (!pkgs) byEvent.set(b.eventId, (pkgs = new Map()));
      const id = tierKey(b);
      let p = pkgs.get(id);
      if (!p) pkgs.set(id, (p = emptyStats(id, tierName(b), peoplePerPass(b, event))));
      return p;
    };

    for (const b of data.bookings) {
      if (!bookingFor.has(b.eventId)) bookingFor.set(b.eventId, b);
      const p = pkgFor(b);
      const qty = Math.max(1, Number(b.quantity) || 1);
      if (b.bookingStatus === "cancelled") {
        p.cancelled += qty;
        continue;
      }
      p.orders += 1;
      p.tickets += qty;
      // People from the passes at the door when the order has them,
      // else from the package (a group ticket admits several).
      const passes = passesFor(b.id || "").filter((t) => t.status !== "cancelled");
      if (passes.length) {
        for (const t of passes) {
          const c = peopleOnPass(t);
          p.people += c.total;
          p.checkedIn += c.inside;
        }
      } else {
        p.people += qty * p.groupSize;
      }
      // No money taken: guest list passes and orders a 100% code covered.
      if (b.paymentMethod === "complimentary" || (b.paymentMethod === "free" && b.paymentStatus === "paid")) p.complimentary += qty;
      else if (b.paymentStatus === "paid") {
        p.paid += qty;
        const { currency, amount } = paidAmount(b);
        p.revenue[currency] = (p.revenue[currency] || 0) + amount;
      } else p.unpaid += qty;
      if (b.source === "door") p.door += qty;
      else if (b.source === "admin" || b.source === "organizer") p.portal += qty;
      else p.online += qty;
    }

    const list: EventStats[] = [];
    const ids = new Set(byEvent.keys());
    // Upcoming events that sell here show too, even before the first sale.
    for (const e of allEvents) if (e.ticketOptions?.length && eventInfo(e.id).upcoming) ids.add(e.id);

    for (const id of ids) {
      const event = eventById(id);
      const sold = byEvent.get(id) || new Map<string, PackageStats>();
      // The event's own packages first, in its order — unsold ones show as 0.
      const packages: PackageStats[] = [];
      for (const o of event?.ticketOptions || []) {
        const p = sold.get(o.id) || emptyStats(o.id, tierDisplayName(o.id, event), Math.max(1, Number(o.groupSize) || 1));
        p.name = o.name || p.name;
        packages.push(p);
        sold.delete(o.id);
      }
      packages.push(...[...sold.values()].sort((a, b) => b.tickets - a.tickets || a.name.localeCompare(b.name)));
      const total = emptyStats("total", "Total");
      for (const p of packages) addInto(total, p);
      list.push({ id, info: eventInfo(id, bookingFor.get(id)), packages, total });
    }

    // Soonest upcoming first, then the most recent past events.
    return list.sort((a, b) => {
      if (a.info.upcoming !== b.info.upcoming) return a.info.upcoming ? -1 : 1;
      const ta = a.info.timestamp ?? (a.info.upcoming ? Infinity : -Infinity);
      const tb = b.info.timestamp ?? (b.info.upcoming ? Infinity : -Infinity);
      return a.info.upcoming ? ta - tb : tb - ta;
    });
  }, [data.bookings, allEvents, eventById, eventInfo, tierName, passesFor, peopleOnPass]);

  const byId = useMemo(() => new Map(stats.map((s) => [s.id, s])), [stats]);
  const statsFor = (id: string): EventStats => {
    const found = byId.get(id);
    if (found) return found;
    // No tickets yet: the event's own packages, all at zero.
    const event = eventById(id);
    const packages = (event?.ticketOptions || []).map((o) => emptyStats(o.id, o.name || tierDisplayName(o.id, event), Math.max(1, Number(o.groupSize) || 1)));
    return { id, info: eventInfo(id), packages, total: emptyStats("total", "Total") };
  };
  return { stats, statsFor };
}
