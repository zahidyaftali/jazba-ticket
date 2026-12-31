import { useMemo } from "react";
import type { EventItem } from "../../types";
import type { OrganizerOrder } from "../../services/organizerService";
import { fromUsd } from "../admin/ui";
import { savedPackages } from "../admin/pages/EventPackages";
import type { SalesPoint } from "../admin/pages/SalesFigures";
import { useOrg } from "./OrganizerContext";

/** What an order brought in through Jazba (USD): nothing for free tickets,
 *  and door sales the organiser's own team was paid for don't count here. */
const jazbaUsd = (o: OrganizerOrder) => (o.complimentary || o.collectedBy === "organizer" ? 0 : Math.max(0, o.amountUsd - (o.refundedUsd || 0)));

/** Paid and free orders as points for the sales chart. */
export function useSalePoints(orders: OrganizerOrder[]): SalesPoint[] {
  const { currency } = useOrg();
  return useMemo(
    () => orders.filter((o) => o.status === "paid").map((o) => ({ t: new Date(o.createdAt).getTime(), tickets: o.quantity, sales: fromUsd(jazbaUsd(o), currency), free: !!o.complimentary || o.collectedBy === "organizer" || !o.amountUsd, source: o.source })).filter((p) => !isNaN(p.t)),
    [orders, currency],
  );
}

/** What those numbers count, said under them. */
export const SALES_NOTE = "Paid and free orders, less refunds. Money your own team took at the door isn’t in the sales figures.";

export interface OrgPackageStats {
  id: string;
  name: string;
  /** 0 when it's no longer on sale. */
  priceUsd: number;
  /** Most that can be sold; 0 = no limit. */
  limit: number;
  sold: number;
  free: number;
  orders: number;
  checkedIn: number;
  /** Tickets with a pass to scan. */
  passes: number;
  salesUsd: number;
  salesEnded: boolean;
}

/** Each package of an event with what it sold: the event's own packages
 *  first, then ones that are no longer on sale but have orders. */
export function packageStats(event: any, orders: OrganizerOrder[], tiers: Record<string, { sold: number; salesEnded: boolean }> = {}): OrgPackageStats[] {
  const blank = (id: string, name: string): OrgPackageStats => ({ id, name, priceUsd: 0, limit: 0, sold: 0, free: 0, orders: 0, checkedIn: 0, passes: 0, salesUsd: 0, salesEnded: false });
  const rows = new Map<string, OrgPackageStats>();
  for (const p of savedPackages(event as EventItem)) rows.set(p.id, { ...blank(p.id, p.name), priceUsd: p.price, limit: Number(p.capacity) || 0, salesEnded: !!tiers[p.id]?.salesEnded });
  for (const o of orders) {
    if (o.status !== "paid") continue;
    const id = o.tier || "general";
    const r = rows.get(id) || blank(id, o.tierName);
    rows.set(id, r);
    r.sold += o.quantity;
    if (o.complimentary) r.free += o.quantity;
    r.orders += 1;
    r.salesUsd += jazbaUsd(o);
    const live = (o.passes || []).filter((p) => p.status !== "cancelled");
    r.passes += live.length;
    r.checkedIn += live.filter((p) => p.status === "scanned").length;
  }
  return [...rows.values()];
}
