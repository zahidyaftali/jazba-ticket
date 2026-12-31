import React, { useState } from "react";
import { Download } from "lucide-react";
import { useAdmin } from "../AdminContext";
import { BoxSearch, BoxSelect, DataTable, DateBlock, EmptyRow, PageHeader, Pagination, Panel, SoldBar, StatTile, money, tdCls, thCls, usePaged } from "../ui";
import SalesOverview from "./SalesOverview";
import { downloadPackageReport } from "./EventReport";
import { plural, revenueIn, soldOf, ticketLimit, useEventStats } from "./eventStats";

type Show = "all" | "upcoming" | "past";

/** Sales across every event, with each event's own report behind it. */
export default function ReportsPage() {
  const { data, navigate, currency, bookingValue } = useAdmin();
  const { stats } = useEventStats();
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<Show>("all");

  const live = data.bookings.filter((b) => b.bookingStatus !== "cancelled");
  const sum = stats.reduce((s, e) => ({ sold: s.sold + soldOf(e.total), paid: s.paid + e.total.paid, free: s.free + e.total.complimentary, gross: s.gross + revenueIn(e.total.revenue, currency) }), { sold: 0, paid: 0, free: 0, gross: 0 });
  const paidOrders = live.filter((b) => b.paymentStatus === "paid" && b.paymentMethod !== "complimentary" && b.paymentMethod !== "free").length;
  const waiting = live.filter((b) => (b.paymentStatus || "pending") === "pending");

  const q = query.trim().toLowerCase();
  const filtered = stats.filter((s) => (show === "all" || (show === "upcoming") === s.info.upcoming) && (!q || [s.info.title, s.info.venue, s.info.date].some((v) => (v || "").toLowerCase().includes(q))));
  const paged = usePaged(filtered, [q, show]);
  const open = (id: string) => navigate(`/admin/events/manage/${encodeURIComponent(id)}?tab=reports`);

  return (
    <div className="space-y-6">
      <PageHeader title="Reports" sub="Sales across all your events. Open an event for its full report." />
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <StatTile dark label="Gross sales" value={money(sum.gross, currency)} sub="Paid orders, refunds not taken off" />
        <StatTile label="Tickets sold" value={sum.sold.toLocaleString()} sub={`${sum.paid.toLocaleString()} paid, ${sum.free.toLocaleString()} free`} />
        <StatTile label="Average paid order" value={money(paidOrders ? sum.gross / paidOrders : 0, currency)} sub={plural(paidOrders, "paid order")} />
        <StatTile label="Awaiting payment" value={money(waiting.reduce((n, b) => n + bookingValue(b), 0), currency)} sub={plural(waiting.length, "order")} onClick={() => navigate("/admin/orders?status=pending")} />
      </div>
      <SalesOverview bookings={data.bookings} start="90" />

      <Panel
        title="Sales by event"
        bodyClassName=""
        action={
          <button type="button" onClick={() => downloadPackageReport(filtered, currency)} className="inline-flex items-center gap-2 text-[13px] font-bold underline underline-offset-4 cursor-pointer shrink-0">
            <Download className="w-4 h-4" /> Download
          </button>
        }
      >
        <div className="flex flex-wrap gap-3 p-5">
          <BoxSearch value={query} onChange={setQuery} placeholder="Search event or venue" className="w-full sm:w-80" />
          <BoxSelect label="Show" value={show} onChange={setShow} className="w-full sm:w-44" options={[{ id: "all", label: "All events" }, { id: "upcoming", label: "Upcoming" }, { id: "past", label: "Past" }]} />
        </div>
        <DataTable
          head={
            <>
              <th className={`${thCls} !pl-5`}>Event</th>
              <th className={thCls}>Sold</th>
              <th className={`${thCls} text-right hidden sm:table-cell`}>Orders</th>
              <th className={`${thCls} text-right hidden md:table-cell`}>Checked in</th>
              <th className={`${thCls} text-right`}>Gross</th>
            </>
          }
        >
          {paged.items.map((s) => (
            <tr key={s.id} onClick={() => open(s.id)} className="hover:bg-[#fafafa] cursor-pointer">
              <td className={`${tdCls} !pl-3 sm:!pl-5`}>
                <div className="flex items-center gap-4">
                  <DateBlock timestamp={s.info.timestamp} />
                  <div className="min-w-0">
                    <button type="button" onClick={(e) => { e.stopPropagation(); open(s.id); }} className="font-bold text-left hover:underline underline-offset-4 cursor-pointer line-clamp-2">{s.info.title}</button>
                    <span className="block text-[13px] text-[#555]">{s.info.venue}</span>
                  </div>
                </div>
              </td>
              <td className={tdCls}><SoldBar sold={soldOf(s.total)} limit={ticketLimit(s.info.event)} /></td>
              <td className={`${tdCls} text-right hidden sm:table-cell`}>{s.total.orders.toLocaleString()}</td>
              <td className={`${tdCls} text-right hidden md:table-cell whitespace-nowrap`}>{s.total.checkedIn.toLocaleString()} / {s.total.people.toLocaleString()}</td>
              <td className={`${tdCls} text-right font-bold whitespace-nowrap`}>{money(revenueIn(s.total.revenue, currency), currency)}</td>
            </tr>
          ))}
          {filtered.length === 0 && <EmptyRow colSpan={5} title={stats.length ? "No events match" : "Nothing to report yet"} sub={stats.length ? undefined : "Reports show here once you sell some tickets."} />}
        </DataTable>
        <Pagination paged={paged} total={stats.length} noun="events" />
      </Panel>
    </div>
  );
}
