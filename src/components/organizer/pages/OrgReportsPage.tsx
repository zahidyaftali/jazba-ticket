import React from "react";
import { Download } from "lucide-react";
import type { EventItem } from "../../../types";
import { Badge, DataTable, DateBlock, EmptyRow, PageHeader, SoldBar, StatTile, downloadCsv, fromUsd, plural, tdCls, thCls } from "../../admin/ui";
import { ticketLimit } from "../../admin/pages/EventPackages";
import SalesFigures from "../../admin/pages/SalesFigures";
import { useOrg } from "../OrganizerContext";
import { eventInfoOf, phaseOf, useMoney } from "../orgUi";
import { SALES_NOTE, useSalePoints } from "../orgStats";

const NO_ORDERS: never[] = [];

/** Sales across the organiser's events; each opens its own full report. */
export default function OrgReportsPage() {
  const { events, eventsLoading, report, reportError, navigate, currency } = useOrg();
  const show = useMoney();
  const points = useSalePoints(report?.orders || NO_ORDERS);
  const t = report?.totals;
  const rows = events
    .map((e) => ({ e, info: eventInfoOf(e), phase: phaseOf(e), stats: report?.events.find((x) => x.id === e.id) }))
    .filter((r) => r.stats && (r.stats.ticketsSold > 0 || r.phase.id === "live" || r.phase.id === "past"))
    .sort((a, b) => (b.info.timestamp ?? 0) - (a.info.timestamp ?? 0));
  const exportCsv = () =>
    downloadCsv("jazba-sales-by-event.csv", [
      ["Event", "Date", "Status", "Tickets sold", "Tickets for sale", "Orders", "Checked in", `Sales (${currency})`, `Taken at the door (${currency})`],
      ...rows.map(({ e, info, phase, stats: s }) => [e.title, info.date, phase.label, s!.ticketsSold, ticketLimit(e as EventItem) || "", s!.orders, s!.checkedIn, fromUsd(s!.revenueUsd, currency).toFixed(2), fromUsd(s!.doorRevenueUsd || 0, currency).toFixed(2)]),
    ]);

  return (
    <div className="space-y-6">
      <PageHeader title="Reports" sub="Sales across your events. Open one for its full report and settlement statement." />
      {reportError && <p className="text-sm font-bold text-[#7a2f2f] bg-[#f7ecec] px-4 py-3">{reportError}</p>}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatTile dark label="Ticket sales" value={t ? show(t.revenueUsd) : "…"} sub="Paid orders, before the Jazba fee" />
        <StatTile label="Tickets sold" value={t ? t.ticketsSold.toLocaleString() : "…"} sub={t ? plural(t.orders, "order") : undefined} />
        <StatTile label="Checked in" value={t ? t.checkedIn.toLocaleString() : "…"} sub="tickets" />
      </div>
      {report && <SalesFigures points={points} currency={currency} start="90" note={SALES_NOTE} />}
      <div className="bg-white border border-[#e4e4e4]">
        <DataTable
          head={
            <>
              <th className={`${thCls} !pl-5`}>Event</th>
              <th className={thCls}>Sold</th>
              <th className={`${thCls} hidden md:table-cell text-right`}>Checked in</th>
              <th className={`${thCls} hidden sm:table-cell text-right`}>Sales</th>
            </>
          }
        >
          {rows.map(({ e, info, phase, stats: s }) => (
            <tr key={e.id} className="hover:bg-[#fafafa]">
              <td className={`${tdCls} !pl-3 sm:!pl-5`}>
                <div className="flex items-center gap-3 sm:gap-4">
                  <DateBlock timestamp={info.timestamp} />
                  <div className="min-w-0">
                    <button type="button" onClick={() => navigate(`/organizer/events/view/${encodeURIComponent(e.id)}?tab=reports`)} className="font-bold text-[15px] text-left hover:underline underline-offset-4 cursor-pointer line-clamp-2">{e.title}</button>
                    <span className="block mt-1.5"><Badge tone={phase.tone}>{phase.label}</Badge></span>
                    <span className="sm:hidden block font-bold mt-1.5">{show(s!.revenueUsd)}</span>
                  </div>
                </div>
              </td>
              <td className={tdCls}><SoldBar sold={s!.ticketsSold} limit={ticketLimit(e as EventItem)} /></td>
              <td className={`${tdCls} hidden md:table-cell text-right`}>{s!.checkedIn.toLocaleString()}</td>
              <td className={`${tdCls} hidden sm:table-cell text-right font-bold whitespace-nowrap`}>{show(s!.revenueUsd)}</td>
            </tr>
          ))}
          {rows.length === 0 && <EmptyRow colSpan={4} title={eventsLoading || (!report && !reportError) ? "Loading…" : "No sales yet"} />}
        </DataTable>
      </div>
      {rows.length > 0 && (
        <button type="button" onClick={exportCsv} className="inline-flex items-center gap-2 text-sm font-bold underline underline-offset-4 cursor-pointer">
          <Download className="w-4 h-4" /> Download as a spreadsheet
        </button>
      )}
    </div>
  );
}
