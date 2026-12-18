// An event's settlement statement: what was sold, refunded, the Jazba fee
// and what is due to the organiser. Money is added up in the currency each
// order was paid in (a pounds event is all pounds; a rupee event may also
// have card payments in dollars or pounds), so nothing is lost to
// conversion. Built in the browser from the organiser report.
import type { OrganizerOrder } from "../../services/organizerService";
import { USD_RATES } from "../../../api/_lib/currencyRates";
import { money } from "../admin/ui";

export interface SettlementMoney {
  currency: string;
  /** Paid orders (money taken), including ones refunded or cancelled since. */
  orders: number;
  gross: number;
  refunds: number;
  refundedOrders: number;
  net: number;
  fee: number;
  due: number;
}

/** Sold at the door and paid to the organiser's own team there (cash or
 *  their card machine): not part of what Jazba holds or pays out. */
export interface SettlementDoor {
  currency: string;
  orders: number;
  tickets: number;
  cash: number;
  card: number;
  total: number;
}

export interface Settlement {
  organizerName: string;
  eventTitle: string;
  eventDate: string;
  venue: string;
  generatedAt: string;
  feePercent: number;
  money: SettlementMoney[];
  door: SettlementDoor[];
  /** Tickets still valid from paid orders. */
  ticketsSold: number;
  free: { orders: number; tickets: number };
  pending: { orders: number; tickets: number };
  /** Cancelled after payment with part or none of the money returned. */
  keptOnCancelled: number;
  checkedIn: number;
  passes: number;
  byType: { name: string; tickets: number; amounts: Record<string, number> }[];
  byCode: { code: string; orders: number; tickets: number; amounts: Record<string, number> }[];
}

const round = (v: number, currency: string) => (currency === "PKR" ? Math.round(v) : Math.round(v * 100) / 100);

/** What the buyer paid, in the order's own currency. */
export function orderAmount(o: OrganizerOrder): number {
  const cur = (o.currency || "USD").toUpperCase();
  if (cur === "USD") return o.amountUsd;
  if (o.amountLocal > 0) return o.amountLocal;
  return round(o.amountUsd * (USD_RATES[cur] || 1), cur);
}

export function buildSettlement(input: {
  orders: OrganizerOrder[];
  feePercent: number;
  organizerName: string;
  eventTitle: string;
  eventDate: string;
  venue: string;
}): Settlement {
  const fee = Math.max(0, Math.min(100, Number(input.feePercent) || 0));
  const byCur = new Map<string, SettlementMoney>();
  const doorByCur = new Map<string, SettlementDoor>();
  const byType = new Map<string, Settlement["byType"][number]>();
  const byCode = new Map<string, Settlement["byCode"][number]>();
  const s: Settlement = {
    organizerName: input.organizerName,
    eventTitle: input.eventTitle,
    eventDate: input.eventDate,
    venue: input.venue,
    generatedAt: new Date().toISOString(),
    feePercent: fee,
    money: [],
    door: [],
    ticketsSold: 0,
    free: { orders: 0, tickets: 0 },
    pending: { orders: 0, tickets: 0 },
    keptOnCancelled: 0,
    checkedIn: 0,
    passes: 0,
    byType: [],
    byCode: [],
  };

  for (const o of input.orders) {
    const passes = (o.passes || []).filter((p) => p.status !== "cancelled");
    s.passes += passes.length;
    s.checkedIn += passes.filter((p) => p.status === "scanned").length;

    const paid = (o.paymentStatus ?? (o.status === "paid" ? "paid" : o.status === "failed" ? "failed" : "pending")) === "paid";
    if (!paid) {
      if (o.status === "pending") {
        s.pending.orders += 1;
        s.pending.tickets += o.quantity;
      }
      continue;
    }
    const live = o.status !== "cancelled";
    if (o.complimentary) {
      if (live) {
        s.free.orders += 1;
        s.free.tickets += o.quantity;
      }
      continue;
    }

    const cur = (o.currency || "USD").toUpperCase();
    const amount = orderAmount(o);
    const refunded = Math.min(amount, Math.max(0, o.refundedLocal || 0));
    if (o.collectedBy === "organizer") {
      // The organiser's team holds this money: listed apart, never in the payout.
      if (live) {
        const d = doorByCur.get(cur) || { currency: cur, orders: 0, tickets: 0, cash: 0, card: 0, total: 0 };
        d.orders += 1;
        d.tickets += o.quantity;
        if (o.doorPayment === "card") d.card += amount;
        else d.cash += amount;
        d.total += amount;
        doorByCur.set(cur, d);
      }
    } else {
      const m = byCur.get(cur) || { currency: cur, orders: 0, gross: 0, refunds: 0, refundedOrders: 0, net: 0, fee: 0, due: 0 };
      m.orders += 1;
      m.gross += amount;
      m.refunds += refunded;
      if (refunded > 0) m.refundedOrders += 1;
      byCur.set(cur, m);
      if (!live && refunded < amount) s.keptOnCancelled += 1;
    }

    if (live) {
      s.ticketsSold += o.quantity;
      const t = byType.get(o.tierName) || { name: o.tierName, tickets: 0, amounts: {} };
      t.tickets += o.quantity;
      t.amounts[cur] = (t.amounts[cur] || 0) + amount - refunded;
      byType.set(o.tierName, t);
      if (o.promoCode) {
        const c = byCode.get(o.promoCode) || { code: o.promoCode, orders: 0, tickets: 0, amounts: {} };
        c.orders += 1;
        c.tickets += o.quantity;
        c.amounts[cur] = (c.amounts[cur] || 0) + amount - refunded;
        byCode.set(o.promoCode, c);
      }
    }
  }

  s.money = [...byCur.values()]
    .map((m) => {
      const gross = round(m.gross, m.currency);
      const refunds = round(m.refunds, m.currency);
      const net = round(gross - refunds, m.currency);
      const feeAmount = round((net * fee) / 100, m.currency);
      return { ...m, gross, refunds, net, fee: feeAmount, due: round(net - feeAmount, m.currency) };
    })
    .sort((a, b) => b.gross - a.gross);
  s.door = [...doorByCur.values()]
    .map((d) => ({ ...d, cash: round(d.cash, d.currency), card: round(d.card, d.currency), total: round(d.total, d.currency) }))
    .sort((a, b) => b.total - a.total);
  s.byType = [...byType.values()].sort((a, b) => b.tickets - a.tickets);
  s.byCode = [...byCode.values()].sort((a, b) => b.tickets - a.tickets);
  return s;
}

const amountsText = (amounts: Record<string, number>) =>
  Object.entries(amounts)
    .map(([cur, v]) => money(round(v, cur), cur))
    .join(" + ") || "—";

/** The statement as spreadsheet rows. */
export function settlementRows(s: Settlement): (string | number)[][] {
  const rows: (string | number)[][] = [
    ["Settlement statement", s.eventTitle],
    ["Organiser", s.organizerName],
    ["Event date", s.eventDate],
    ["Venue", s.venue],
    ["Prepared", s.generatedAt],
    ["Jazba fee", `${s.feePercent}%`],
    [],
    ["Currency", "Paid orders", "Ticket sales", "Refunds", "Net sales", `Jazba fee (${s.feePercent}%)`, "Due to organiser"],
    ...s.money.map((m) => [m.currency, m.orders, m.gross, m.refunds ? -m.refunds : 0, m.net, m.fee ? -m.fee : 0, m.due]),
    ...(s.door.length
      ? [
          [],
          ["Sold at the door (collected by your team, not paid out by Jazba)"],
          ["Currency", "Orders", "Tickets", "Cash", "Card", "Total"],
          ...s.door.map((d) => [d.currency, d.orders, d.tickets, d.cash, d.card, d.total]),
        ]
      : []),
    [],
    ["Tickets sold (valid)", s.ticketsSold],
    ["Free tickets (guest list / 100% codes)", s.free.tickets],
    ["Awaiting payment (not included)", s.pending.tickets],
    ["Checked in", `${s.checkedIn} of ${s.passes}`],
    ...(s.keptOnCancelled ? [["Cancelled orders where some money was kept", s.keptOnCancelled]] : []),
    [],
    [s.door.length ? "Ticket type (door sales included)" : "Ticket type", "Tickets", "Net sales"],
    ...s.byType.map((t) => [t.name, t.tickets, amountsText(t.amounts)]),
  ];
  if (s.byCode.length) {
    rows.push([], ["Discount code", "Orders", "Tickets", "Net sales"], ...s.byCode.map((c) => [c.code, c.orders, c.tickets, amountsText(c.amounts)]));
  }
  return rows;
}

const esc = (v: unknown) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Open the statement in a new tab, laid out for printing or saving as PDF. */
export function printSettlement(s: Settlement): boolean {
  const win = window.open("", "_blank");
  if (!win) return false;
  const moneyRows = s.money
    .map(
      (m) => `<tr><td>${esc(m.currency)}</td><td class="n">${m.orders}</td><td class="n">${esc(money(m.gross, m.currency))}</td>
        <td class="n">${m.refunds ? "−" + esc(money(m.refunds, m.currency)) : "—"}</td><td class="n">${esc(money(m.net, m.currency))}</td>
        <td class="n">${m.fee ? "−" + esc(money(m.fee, m.currency)) : "—"}</td><td class="n b">${esc(money(m.due, m.currency))}</td></tr>`,
    )
    .join("");
  const doorRows = s.door
    .map(
      (d) => `<tr><td>${esc(d.currency)}</td><td class="n">${d.orders}</td><td class="n">${d.tickets}</td>
        <td class="n">${d.cash ? esc(money(d.cash, d.currency)) : "—"}</td><td class="n">${d.card ? esc(money(d.card, d.currency)) : "—"}</td>
        <td class="n b">${esc(money(d.total, d.currency))}</td></tr>`,
    )
    .join("");
  const typeRows = s.byType.map((t) => `<tr><td>${esc(t.name)}</td><td class="n">${t.tickets}</td><td class="n">${esc(amountsText(t.amounts))}</td></tr>`).join("");
  const codeRows = s.byCode
    .map((c) => `<tr><td>${esc(c.code)}</td><td class="n">${c.orders}</td><td class="n">${c.tickets}</td><td class="n">${esc(amountsText(c.amounts))}</td></tr>`)
    .join("");
  win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Settlement — ${esc(s.eventTitle)}</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;color:#111;max-width:820px;margin:32px auto;padding:0 24px;font-size:13px}
  .bar{background:#000;color:#ffed00;font-weight:bold;letter-spacing:2px;padding:10px 14px;font-size:12px}
  h1{font-size:22px;margin:22px 0 4px} .muted{color:#666} table{border-collapse:collapse;width:100%;margin:14px 0 22px}
  th,td{border-bottom:1px solid #e4e4e4;padding:8px 6px;text-align:left;vertical-align:top} th{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#666}
  .n{text-align:right;white-space:nowrap} .b{font-weight:bold} dl{display:grid;grid-template-columns:auto 1fr;gap:6px 18px;margin:16px 0}
  dt{color:#666} dd{margin:0;font-weight:bold} h2{font-size:14px;margin:26px 0 0} .note{font-size:11px;color:#666;line-height:1.5}
  @media print{body{margin:0} button{display:none}}
</style></head><body>
<div class="bar">JAZBA TICKETS</div>
<h1>Settlement statement</h1>
<div class="muted">${esc(s.eventTitle)}</div>
<dl>
  <dt>Organiser</dt><dd>${esc(s.organizerName)}</dd>
  <dt>Event</dt><dd>${esc([s.eventDate, s.venue].filter(Boolean).join(" · "))}</dd>
  <dt>Prepared</dt><dd>${esc(new Date(s.generatedAt).toLocaleString("en-GB"))}</dd>
  <dt>Jazba fee</dt><dd>${s.feePercent}%</dd>
</dl>
<h2>Money</h2>
<table><thead><tr><th>Currency</th><th class="n">Paid orders</th><th class="n">Ticket sales</th><th class="n">Refunds</th><th class="n">Net sales</th><th class="n">Jazba fee</th><th class="n">Due to organiser</th></tr></thead>
<tbody>${moneyRows || `<tr><td colspan="7" class="muted">No paid orders yet.</td></tr>`}</tbody></table>
${doorRows ? `<h2>Sold at the door</h2><p class="note">Paid to your team at the door (cash or your own card machine), so not part of what Jazba pays out.</p>
<table><thead><tr><th>Currency</th><th class="n">Orders</th><th class="n">Tickets</th><th class="n">Cash</th><th class="n">Card</th><th class="n">Total</th></tr></thead><tbody>${doorRows}</tbody></table>` : ""}
<dl>
  <dt>Tickets sold</dt><dd>${s.ticketsSold}</dd>
  <dt>Free tickets</dt><dd>${s.free.tickets}</dd>
  <dt>Checked in</dt><dd>${s.checkedIn} of ${s.passes}</dd>
  ${s.pending.tickets ? `<dt>Awaiting payment</dt><dd>${s.pending.tickets} (not included)</dd>` : ""}
  ${s.keptOnCancelled ? `<dt>Cancelled, money partly kept</dt><dd>${s.keptOnCancelled} order(s)</dd>` : ""}
</dl>
<h2>By ticket type${s.door.length ? " (door sales included)" : ""}</h2>
<table><thead><tr><th>Ticket type</th><th class="n">Tickets</th><th class="n">Net sales</th></tr></thead><tbody>${typeRows || `<tr><td colspan="3" class="muted">None</td></tr>`}</tbody></table>
${codeRows ? `<h2>Discount codes</h2><table><thead><tr><th>Code</th><th class="n">Orders</th><th class="n">Tickets</th><th class="n">Net sales</th></tr></thead><tbody>${codeRows}</tbody></table>` : ""}
<p class="note">Amounts are added up in the currency each buyer paid in. Net sales are ticket sales less refunds; the Jazba fee is taken from net sales.
Payouts already made are listed on the Payouts page. Questions: info@jazbatickets.com · Jazba Entertainment Ltd, company no. 08116770.</p>
<button onclick="window.print()" style="margin-top:12px;padding:10px 16px;font-weight:bold;cursor:pointer">Print or save as PDF</button>
</body></html>`);
  win.document.close();
  return true;
}
