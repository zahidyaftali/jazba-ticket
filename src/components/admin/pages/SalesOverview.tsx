import React, { useMemo, useRef, useState } from "react";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import type { Booking } from "../../../services/backendService";
import { useAdmin } from "../AdminContext";
import { compact, currencySymbol, money } from "../ui";

// Sales for a chosen period, next to the period before it: four figures with
// a small line each, one large line chart, and where the sales came from.
// Read-only: it adds up the orders already loaded, and counts the same ones
// as SalesChart (paid and free, without cancelled ones).

type Range = "7" | "30" | "90" | "365" | "all";
const RANGES: { id: Range; label: string }[] = [
  { id: "7", label: "7 days" },
  { id: "30", label: "30 days" },
  { id: "90", label: "90 days" },
  { id: "365", label: "12 months" },
  { id: "all", label: "All time" },
];
type Measure = "sales" | "orders" | "tickets" | "average";
const MEASURES: { id: Measure; label: string }[] = [
  { id: "sales", label: "Total sales" },
  { id: "orders", label: "Orders" },
  { id: "tickets", label: "Tickets sold" },
  { id: "average", label: "Average paid order" },
];
const DAY = 86_400_000;
const HEIGHT = 240;

/** Midnight at the start of a day (local time); safe across clock changes. */
const dayStart = (t: number, add = 0) => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + add).getTime();
};

interface Sum { sales: number; orders: number; paidOrders: number; tickets: number }
interface Bucket extends Sum { from: number; to: number }
interface Point { t: number; sales: number; tickets: number; free: boolean; source: string }

const empty = (): Sum => ({ sales: 0, orders: 0, paidOrders: 0, tickets: 0 });
const put = (s: Sum, p: Point) => {
  s.sales += p.sales;
  s.orders += 1;
  s.tickets += p.tickets;
  if (!p.free) s.paidOrders += 1;
};
const read = (s: Sum, m: Measure) => (m === "average" ? (s.paidOrders ? s.sales / s.paidOrders : 0) : s[m]);

/** A curve through the points that never rises above or dips below them. */
function curve(values: number[], top: number, w: number, h: number): string {
  const x = (i: number) => (values.length > 1 ? (i / (values.length - 1)) * w : 0);
  const y = (v: number) => h - (v / top) * h;
  return values.map((v, i) => {
    if (!i) return `M${x(0)},${y(v)}`;
    const mid = (x(i - 1) + x(i)) / 2;
    return `C${mid},${y(values[i - 1])} ${mid},${y(v)} ${x(i)},${y(v)}`;
  }).join("");
}

export default function SalesOverview({ bookings, heading, start = "30" }: { bookings: Booking[]; heading?: React.ReactNode; start?: Range }) {
  const { bookingValue, currency } = useAdmin();
  const [range, setRange] = useState<Range>(start);
  const [measure, setMeasure] = useState<Measure>("sales");
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const plot = useRef<HTMLDivElement>(null);

  const points = useMemo<Point[]>(
    () =>
      bookings
        .filter((b) => b.paymentStatus === "paid" && b.bookingStatus !== "cancelled")
        .map((b) => {
          const free = b.paymentMethod === "complimentary" || b.paymentMethod === "free";
          return { t: new Date(b.createdAt).getTime(), tickets: Number(b.quantity) || 1, sales: b.paymentMethod === "complimentary" ? 0 : bookingValue(b), free, source: b.source || "" };
        })
        .filter((p) => !isNaN(p.t)),
    [bookings, bookingValue],
  );

  const { now, before, total, last, sources } = useMemo(() => {
    const today = Date.now();
    const first = points.reduce((m, p) => Math.min(m, p.t), today);
    const days = range === "all" ? Math.max(7, Math.round((dayStart(today) - dayStart(first)) / DAY) + 1) : Number(range);
    // At most about 30 points: longer ranges group several days together.
    const step = Math.max(1, Math.ceil(days / 31));
    const n = Math.ceil(days / step);
    const buckets = (back: number): Bucket[] =>
      Array.from({ length: n }, (_, i) => ({ from: dayStart(today, 1 - (n - i + back) * step), to: dayStart(today, 1 - (n - i - 1 + back) * step), ...empty() }));
    const now = buckets(0);
    const before = range === "all" ? [] : buckets(n);
    const total = empty();
    const last = empty();
    const sources = { online: empty(), team: empty(), door: empty() };
    for (const p of points) {
      const a = now.find((b) => p.t >= b.from && p.t < b.to);
      if (a) {
        put(a, p);
        put(total, p);
        put(p.source === "door" ? sources.door : p.source === "admin" || p.source === "organizer" ? sources.team : sources.online, p);
        continue;
      }
      const c = before.find((b) => p.t >= b.from && p.t < b.to);
      if (c) {
        put(c, p);
        put(last, p);
      }
    }
    return { now, before, total, last, sources };
  }, [points, range]);

  const isMoney = measure === "sales" || measure === "average";
  const say = (v: number, m: Measure = measure) => (m === "sales" || m === "average" ? money(v, currency) : v.toLocaleString());
  const date = (t: number, year = range === "365" || range === "all") => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(year ? { year: "2-digit" as const } : {}) });
  const span = (b: Bucket) => {
    const end = dayStart(b.to, -1);
    return end > b.from ? `${date(b.from)} – ${date(end)}` : date(b.from);
  };
  const period = (list: Bucket[]) => (list.length ? `${date(list[0].from, true)} – ${date(dayStart(list[list.length - 1].to, -1), true)}` : "");

  const values = now.map((b) => read(b, measure));
  const old = before.map((b) => read(b, measure));
  const max = Math.max(0, ...values, ...old);
  const top = (() => {
    if (max <= 0) return isMoney ? 100 : 10;
    if (!isMoney && max <= 4) return 4;
    const mag = Math.pow(10, Math.floor(Math.log10(max)));
    return ([1, 2, 4, 5, 10].find((s) => s * mag >= max) || 10) * mag;
  })();
  const axis = (v: number) => (isMoney && v ? `${currencySymbol(currency)}${compact(v)}` : compact(v));
  const at = (i: number) => (now.length > 1 ? (i / (now.length - 1)) * 100 : 0);
  const move = (e: React.PointerEvent) => {
    const box = plot.current!.getBoundingClientRect();
    setHover(Math.max(0, Math.min(now.length - 1, Math.round(((e.clientX - box.left) / box.width) * (now.length - 1)))));
  };
  const line = curve(values, top, 1000, HEIGHT);
  const name = MEASURES.find((m) => m.id === measure)!.label;
  const chartKey = `${range}-${measure}-${currency}`;

  const rows: { label: string; sum: Sum }[] = [
    { label: "Online checkout", sum: sources.online },
    { label: "Issued by the team", sum: sources.team },
    { label: "At the door", sum: sources.door },
  ];

  return (
    <div className="space-y-4">
      {heading}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="jz-seg flex overflow-x-auto max-w-full" role="group" aria-label="Period">
          {RANGES.map((r) => (
            <button key={r.id} type="button" aria-pressed={range === r.id} onClick={() => { setRange(r.id); setHover(null); }} className={`h-8 px-3 text-xs font-bold whitespace-nowrap cursor-pointer ${range === r.id ? "bg-black text-white" : "text-[#555] hover:text-black"}`}>
              {r.label}
            </button>
          ))}
        </div>
        <p className="text-[13px] text-[#555]">
          {period(now)}{before.length > 0 && <span className="hidden sm:inline"> compared with {period(before)}</span>}
        </p>
      </div>

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        {MEASURES.map((m) => {
          const list = now.map((b) => read(b, m.id));
          return (
            <button
              key={m.id}
              type="button"
              aria-pressed={measure === m.id}
              onClick={() => setMeasure(m.id)}
              className={`jz-card min-w-0 text-left bg-white p-4 cursor-pointer ${measure === m.id ? "jz-card-on" : ""}`}
            >
              <span className="block text-[13px] font-bold text-[#444] truncate">{m.label}</span>
              <span className="flex items-end justify-between gap-3 mt-2">
                <span className="min-w-0">
                  <span className="block text-lg sm:text-xl font-bold leading-tight tabular-nums">{say(read(total, m.id), m.id)}</span>
                  {before.length > 0 ? <Change now={read(total, m.id)} before={read(last, m.id)} /> : <span className="block text-xs text-[#555] mt-1">All time</span>}
                </span>
                <svg viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden className="hidden sm:block w-20 h-9 shrink-0 overflow-visible">
                  <path d={curve(list, Math.max(...list, 1), 100, 32)} fill="none" stroke="#000" strokeWidth={1.75} vectorEffect="non-scaling-stroke" />
                </svg>
              </span>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
        <section className="jz-card bg-white p-4 sm:p-5 xl:col-span-2 min-w-0">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h2 className="text-sm font-bold">{name} over time</h2>
              <p className="text-2xl font-bold mt-1 tabular-nums">{say(read(total, measure))}</p>
            </div>
            <button type="button" onClick={() => setAsTable(!asTable)} className="h-8 px-3 text-xs font-bold bg-[#f2f2f2] hover:bg-[#e8e8e8] cursor-pointer shrink-0">{asTable ? "Show the chart" : "Show as a table"}</button>
          </div>

          {asTable ? (
            <div className="max-h-[290px] overflow-y-auto mt-4">
              <table className="w-full text-sm tabular-nums">
                <thead><tr className="text-[13px] text-[#555]"><th className="py-2 text-left">Date</th><th className="py-2 text-right">Orders</th><th className="py-2 text-right">Tickets</th><th className="py-2 text-right">Sales</th></tr></thead>
                <tbody>
                  {[...now].reverse().map((b) => (
                    <tr key={b.from} className={b.orders ? "" : "text-[#6b6b6b]"}>
                      <td className="py-1.5">{span(b)}</td><td className="py-1.5 text-right">{b.orders}</td><td className="py-1.5 text-right">{b.tickets}</td><td className="py-1.5 text-right font-bold">{money(b.sales, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <>
              <div className="flex gap-3 mt-5">
                <div className="flex flex-col justify-between text-xs text-[#555] tabular-nums text-right min-w-8 whitespace-nowrap shrink-0 -my-2" style={{ height: HEIGHT + 16 }}>
                  {[top, top / 2, 0].map((v) => <span key={v}>{axis(v)}</span>)}
                </div>
                <div className="flex-1 min-w-0">
                  <div ref={plot} className="relative" style={{ height: HEIGHT, touchAction: "pan-y" }} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)} role="img" aria-label={`${name}, ${period(now)}: ${say(read(total, measure))}. Use “Show as a table” for each date.`}>
                    {[0, 50, 100].map((p) => <span key={p} className={`absolute inset-x-0 h-px ${p === 100 ? "bg-[#c4c4c4]" : "bg-[#ececec]"}`} style={{ top: `${p}%` }} />)}
                    <svg key={chartKey} viewBox={`0 0 1000 ${HEIGHT}`} preserveAspectRatio="none" aria-hidden className="jz-draw absolute inset-0 w-full h-full overflow-visible">
                      <defs><linearGradient id="jz-sales-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffed00" stopOpacity="0.55" /><stop offset="1" stopColor="#ffed00" stopOpacity="0" /></linearGradient></defs>
                      <path d={`${line}L1000,${HEIGHT}L0,${HEIGHT}Z`} fill="url(#jz-sales-fill)" />
                      {old.length > 0 && <path d={curve(old, top, 1000, HEIGHT)} fill="none" stroke="#8a8a8a" strokeWidth={1.75} strokeDasharray="2 5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />}
                      <path d={line} fill="none" stroke="#000" strokeWidth={2.25} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                    </svg>
                    {hover !== null && now[hover] && (
                      <>
                        <span className="absolute inset-y-0 w-px bg-[#8a8a8a] pointer-events-none" style={{ left: `${at(hover)}%` }} />
                        <span className="absolute w-2.5 h-2.5 rounded-full bg-black ring-2 ring-white pointer-events-none -translate-x-1/2 -translate-y-1/2" style={{ left: `${at(hover)}%`, top: `${100 - (values[hover] / top) * 100}%` }} />
                        <div className="jz-tip absolute top-1 z-10 bg-white px-3 py-2.5 pointer-events-none whitespace-nowrap text-xs space-y-1.5" style={{ left: `${at(hover)}%`, transform: `translateX(${hover > now.length / 2 ? "calc(-100% - 12px)" : "12px"})` }}>
                          <p className="font-bold">{name}</p>
                          <p className="flex items-center gap-2"><Key /> {span(now[hover])} <b className="ml-auto pl-3 tabular-nums">{say(values[hover])}</b></p>
                          {before[hover] && <p className="flex items-center gap-2 text-[#555]"><Key dashed /> {span(before[hover])} <b className="ml-auto pl-3 tabular-nums">{say(old[hover])}</b></p>}
                        </div>
                      </>
                    )}
                    {!values.some(Boolean) && !old.some(Boolean) && <p className="absolute inset-x-0 top-[104px] text-center text-sm text-[#555]"><span className="bg-white px-3">No sales in this period</span></p>}
                  </div>
                  <div className="flex justify-between text-xs text-[#555] mt-2">
                    <span>{date(now[0].from)}</span>
                    <span className="hidden sm:inline">{date(now[Math.floor(now.length / 2)].from)}</span>
                    <span>Today</span>
                  </div>
                </div>
              </div>
              {before.length > 0 && (
                <div className="flex flex-wrap justify-center gap-x-5 gap-y-1 mt-4 text-xs text-[#555]">
                  <span className="flex items-center gap-2"><Key /> {period(now)}</span>
                  <span className="flex items-center gap-2"><Key dashed /> {period(before)}</span>
                </div>
              )}
            </>
          )}
        </section>

        <section className="jz-card bg-white p-4 sm:p-5 min-w-0">
          <h2 className="text-sm font-bold">Total sales breakdown</h2>
          <table className="w-full text-sm tabular-nums mt-3">
            <thead><tr className="text-[13px] text-[#555]"><th className="py-2 text-left">Sold through</th><th className="py-2 text-right">Tickets</th><th className="py-2 text-right">Sales</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <React.Fragment key={r.label}>
                  <tr><td className="pt-3">{r.label}</td><td className="pt-3 text-right">{r.sum.tickets.toLocaleString()}</td><td className="pt-3 text-right font-bold">{money(r.sum.sales, currency)}</td></tr>
                  <tr aria-hidden><td colSpan={3} className="pt-2 pb-1"><span className="block h-1.5 rounded-full bg-[#f0f0f0] overflow-hidden"><span className="block h-full rounded-full bg-[#ffed00] transition-[width] duration-500" style={{ width: `${total.sales ? (r.sum.sales / total.sales) * 100 : 0}%` }} /></span></td></tr>
                </React.Fragment>
              ))}
            </tbody>
            <tfoot><tr className="font-bold"><td className="pt-4">Total sales</td><td className="pt-4 text-right">{total.tickets.toLocaleString()}</td><td className="pt-4 text-right">{money(total.sales, currency)}</td></tr></tfoot>
          </table>
          <p className="text-xs text-[#555] mt-4">Paid and free orders, without cancelled ones. Refunds aren’t taken off.</p>
        </section>
      </div>
    </div>
  );
}

const Key = ({ dashed = false }: { dashed?: boolean }) => <span aria-hidden className={`inline-block w-4 border-t-2 shrink-0 ${dashed ? "border-dotted border-[#8a8a8a]" : "border-black"}`} />;

/** "↗ 12%" against the period before; a dash when there was nothing then. */
function Change({ now, before }: { now: number; before: number }) {
  if (!before) return <span className="block text-xs text-[#555] mt-1" title="Nothing in the period before to compare with">—</span>;
  const pct = Math.round(((now - before) / before) * 100);
  const Icon = pct < 0 ? ArrowDownRight : ArrowUpRight;
  return (
    <span className={`flex items-center gap-0.5 text-xs font-bold mt-1 ${pct > 0 ? "text-[#2f6b1a]" : pct < 0 ? "text-[#a34747]" : "text-[#555]"}`} title="Compared with the period before">
      {pct !== 0 && <Icon className="w-3.5 h-3.5" aria-hidden />}<span className="sr-only">{pct < 0 ? "Down" : "Up"} </span>{Math.abs(pct).toLocaleString()}%
    </span>
  );
}
