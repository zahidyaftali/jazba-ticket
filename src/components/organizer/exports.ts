// The organiser's spreadsheets. One place, so the guest list, orders and
// customers exports name things the same way.
import type { OrganizerOrder } from "../../services/organizerService";

type Pass = NonNullable<OrganizerOrder["passes"]>[number];

const yesNo = (v: boolean | undefined) => (v ? "Yes" : "No");

/** "Yes", "No", "Partly (2 of 4 in)" or "Cancelled" for one pass. */
export function passCheckIn(p: Pass): string {
  if (p.status === "cancelled") return "Cancelled";
  if (p.status === "scanned") return "Yes";
  if (p.peopleIn > 0) return p.people > 0 ? `Partly (${p.peopleIn} of ${p.people} in)` : `Partly (${p.peopleIn} in)`;
  return "No";
}

/** The amount paid as a plain number in the order's own currency. */
export function paidAmount(o: OrganizerOrder): string | number {
  if (o.complimentary) return 0;
  return o.currency === "USD" ? o.amountUsd.toFixed(2) : o.amountLocal;
}

export function orderType(o: OrganizerOrder): string {
  if (o.complimentary) return o.source === "online" ? "Free (100% code)" : "Free / issued";
  if (o.source === "door") return `Door sale (${o.doorPayment === "card" ? "card" : "cash"})`;
  return o.source === "online" ? "Online" : "Issued";
}

export function refundLabel(o: OrganizerOrder): string {
  if (o.refundStatus === "refunded") return "Refunded";
  if (o.refundStatus === "partially-refunded") return "Part refunded";
  return "";
}

const CONSENT_HEAD = ["Email updates OK", "WhatsApp updates OK", "WhatsApp number", "Agreed at"];
const consentCells = (o: OrganizerOrder) => [
  yesNo(o.marketing?.email),
  yesNo(o.marketing?.whatsapp),
  o.marketing?.whatsapp ? o.marketing.phone : "",
  o.marketing?.at || "",
];

/** One row per ticket (pass): the door's guest list. Orders without passes
 *  (very old ones) get one row. */
export function guestListRows(orders: OrganizerOrder[]): (string | number)[][] {
  const head = [
    "Ticket ID", "Order", "Name", "Email", "Phone", "Ticket type", "Checked in", "Checked in at", "People in",
    "Order status", "Paid", "Currency", "Refund", "Promo code", "Type", "Ordered at", ...CONSENT_HEAD,
  ];
  const rows: (string | number)[][] = [head];
  for (const o of orders) {
    const passes: (Pass | null)[] = o.passes?.length ? o.passes : [null];
    passes.forEach((p, i) => {
      rows.push([
        p?.id || o.id,
        o.id,
        o.buyerName,
        o.buyerEmail,
        o.phone || "",
        o.tierName,
        p ? passCheckIn(p) : "—",
        p?.checkedInAt || "",
        p ? p.peopleIn : "",
        o.status,
        // The amount once per order, on its first ticket, so columns add up.
        i === 0 ? paidAmount(o) : "",
        o.currency,
        refundLabel(o),
        o.promoCode || "",
        orderType(o),
        o.createdAt,
        ...consentCells(o),
      ]);
    });
  }
  return rows;
}

/** One row per order. */
export function orderRows(orders: OrganizerOrder[], withEvent = true): (string | number)[][] {
  return [
    [
      "Order", ...(withEvent ? ["Event"] : []), "Name", "Email", "Phone", "Ticket type", "Quantity", "Ticket IDs", "Checked in",
      "Paid", "Currency", "Refund", "Promo code", "Type", "Came through link", "Status", "Ordered at", "Terms accepted at", ...CONSENT_HEAD,
    ],
    ...orders.map((o) => {
      const passes = o.passes || [];
      const live = passes.filter((p) => p.status !== "cancelled");
      return [
        o.id,
        ...(withEvent ? [o.eventTitle] : []),
        o.buyerName,
        o.buyerEmail,
        o.phone || "",
        o.tierName,
        o.quantity,
        passes.map((p) => p.id).join(" "),
        live.length ? `${live.filter((p) => p.status === "scanned").length} of ${live.length}` : "",
        paidAmount(o),
        o.currency,
        refundLabel(o),
        o.promoCode || "",
        orderType(o),
        o.ref || "",
        o.status,
        o.createdAt,
        o.termsAcceptedAt || "",
        ...consentCells(o),
      ];
    }),
  ];
}
