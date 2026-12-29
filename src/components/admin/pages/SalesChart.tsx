import React, { useMemo, useState } from "react";
import type { Booking } from "../../../services/backendService";
import { useAdmin } from "../AdminContext";
import { BoxSelect, Panel, compact, currencySymbol, fmtDate, money } from "../ui";

const DAY = 86_400_000;
type Range = "7" | "30" | "90" | "365" | "all";
const RANGES: { id: Range; label: string }[] = [
  { id: "7", label: "Last 7 days" },
  { id: "30", label: "Last 30 days" },
  { id: "90", label: "Last 90 days" },
  { id: "365", label: "Last 12 months" },
  { id: "all", label: "All time" },
];
const HEIGHT = 220;

/** Midnight at the start of a day (local time); safe across clock changes. */
const dayStart = (t: number, add = 0) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + add).getTime();
};

/** Paid tickets or sales over time, one column per day (or per few days). */
export default function SalesChart({ bookings, title = "Sales trend", start = "30" }: { bookings: Booking[]; title?: string; start?: Range }) {
  const { bookingValue, currency } = useAdmin();
  const [range, setRange] = useState<Range>(start);
  const [measure, setMeasure] = useState<"tickets" | "sales">("tickets");
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);

  const buckets = useMemo(() => {
    const paid = bookings.filter((b) => b.paymentStatus === "paid" && b.bookingStatus !== "cancelled").map((b) => ({ b, t: new Date(b.createdAt).getTime() })).filter((x) => !isNaN(x.t));
    const now = Date.now();
    const first = range === "all" ? paid.reduce((m, x) => Math.min(m, x.t), now) : now;
    const days = range === "all" ? Math.max(7, Math.round((dayStart(now) - dayStart(first)) / DAY) + 1) : Number(range);
    // At most about 30 columns: longer ranges group several days together.
    const step = Math.max(1, Math.ceil(days / 31));
    const n = Math.ceil(days / step);
    const rows = Array.from({ length: n }, (_, i) => ({ from: dayStart(now, 1 - (n - i) * step), to: dayStart(now, 1 - (n - i - 1) * step), sales: 0, orders: 0, tickets: 0 }));
    for (const { b, t } of paid) {
      const row = rows.find((r) => t >= r.from && t < r.to);
      if (!row) continue;
      if (b.paymentMethod !== "complimentary") row.sales += bookingValue(b);
      row.orders += 1;
      row.tickets += Number(b.quantity) || 1;
    }
    return rows;
  }, [bookings, bookingValue, range]);

  const total = buckets.reduce((s, r) => ({ sales: s.sales + r.sales, tickets: s.tickets + r.tickets }), { sales: 0, tickets: 0 });
  const values = buckets.map((r) => r[measure]);
  const max = Math.max(0, ...values);
  const top = (() => {
    if (max <= 0) return measure === "tickets" ? 10 : 100;
    if (measure === "tickets" && max <= 4) return 4;
    const mag = Math.pow(10, Math.floor(Math.log10(max)));
    return ([1, 2, 4, 5, 10].find((s) => s * mag >= max) || 10) * mag;
  })();
  const ticks = [top, top / 2, 0];
  const show = (v: number) => (measure === "sales" ? (v ? `${currencySymbol(currency)}${compact(v)}` : "0") : v.toLocaleString());
  const day = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(range === "365" || range === "all" ? { year: "2-digit" as const } : {}) });
  const span = (r: { from: number; to: number }) => {
    const end = dayStart(r.to, -1);
    return end > r.from ? `${day(r.from)} to ${day(end)}` : fmtDate(new Date(r.from).toISOString());
  };
  const active = hover === null ? null : buckets[hover];
  const toggle = (on: boolean) => `px-3.5 h-10 text-[13px] font-bold cursor-pointer ${on ? "bg-black text-white" : "bg-white hover:bg-[#f2f2f2]"}`;

  return (
    <Panel
      title={title}
      sub={`${total.tickets.toLocaleString()} ticket${total.tickets === 1 ? "" : "s"}, ${money(total.sales, currency)}. Paid and free orders, without cancelled ones.`}
      action={<BoxSelect label="Period" value={range} onChange={(r) => { setRange(r); setHover(null); }} options={RANGES} className="w-40 sm:w-44 shrink-0" />}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex border border-black" role="group" aria-label="What to show">
          <button type="button" aria-pressed={measure === "tickets"} onClick={() => setMeasure("tickets")} className={toggle(measure === "tickets")}>Tickets</button>
          <button type="button" aria-pressed={measure === "sales"} onClick={() => setMeasure("sales")} className={toggle(measure === "sales")}>Money</button>
        </div>
        <button type="button" onClick={() => setAsTable(!asTable)} className="text-[13px] font-bold underline underline-offset-4 cursor-pointer">{asTable ? "Show the chart" : "Show as a table"}</button>
      </div>
      {asTable ? (
        <div className="max-h-[260px] overflow-y-auto">
          <table className="w-full text-sm tabular-nums">
            <thead>
              <tr className="text-[13px] text-[#444]">
                <th className="py-2 text-left">Date</th>
                <th className="py-2 text-right">Orders</th>
                <th className="py-2 text-right">Tickets</th>
                <th className="py-2 text-right">Money</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#ececec]">
              {[...buckets].reverse().map((r) => (
                <tr key={r.from} className={r.orders ? "" : "text-[#6b6b6b]"}>
                  <td className="py-2">{span(r)}</td>
                  <td className="py-2 text-right">{r.orders}</td>
                  <td className="py-2 text-right">{r.tickets}</td>
                  <td className="py-2 text-right font-bold">{money(r.sales, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative flex gap-3">
          <div className="flex flex-col justify-between text-xs text-[#555] tabular-nums text-right min-w-8 whitespace-nowrap shrink-0 -my-2" style={{ height: HEIGHT + 16 }}>
            {ticks.map((t) => <span key={t}>{show(t)}</span>)}
          </div>
          <div className="relative flex-1 min-w-0">
            <div className="absolute inset-x-0 top-0 flex flex-col justify-between pointer-events-none" style={{ height: HEIGHT }}>
              {ticks.map((t) => <div key={t} className={`h-px ${t ? "bg-[#ececec]" : "bg-[#8a8a8a]"}`} />)}
            </div>
            <div className="relative flex items-end gap-[2px]" style={{ height: HEIGHT }} onMouseLeave={() => setHover(null)} role="img" aria-label={`${title}: ${total.tickets} tickets, ${money(total.sales, currency)}. Use “Show as a table” for each date.`}>
              {buckets.map((r, i) => (
                <div key={r.from} className="flex-1 h-full flex items-end justify-center" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)}>
                  <div className="w-full max-w-[28px]" style={{ height: values[i] > 0 ? Math.max(3, (values[i] / top) * HEIGHT) : 0, background: hover !== null && hover !== i ? "#c9c9c9" : "#000" }} />
                </div>
              ))}
            </div>
            <div className="flex justify-between text-xs text-[#555] mt-2">
              <span>{day(buckets[0].from)}</span>
              <span className="hidden sm:inline">{day(buckets[Math.floor(buckets.length / 2)].from)}</span>
              <span>Today</span>
            </div>
            {active && hover !== null && (
              <div className="absolute top-2 z-10 bg-black text-white px-3 py-2 pointer-events-none whitespace-nowrap" style={{ left: `${((hover + 0.5) / buckets.length) * 100}%`, transform: `translateX(${hover > buckets.length * 0.7 ? "-100%" : hover < buckets.length * 0.3 ? "0" : "-50%"})` }}>
                <p className="text-xs text-white/75">{span(active)}</p>
                <p className="text-sm font-bold">{active.tickets} ticket{active.tickets === 1 ? "" : "s"}</p>
                <p className="text-xs">{money(active.sales, currency)} from {active.orders} order{active.orders === 1 ? "" : "s"}</p>
              </div>
            )}
            {!values.some(Boolean) && <p className="absolute inset-x-0 top-[96px] text-center text-sm text-[#555]"><span className="bg-white px-3">No sales in this period</span></p>}
          </div>
        </div>
      )}
    </Panel>
  );
}
