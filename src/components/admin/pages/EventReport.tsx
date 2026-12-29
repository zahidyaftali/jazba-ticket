import React from "react";
import { Download } from "lucide-react";
import { useAdmin } from "../AdminContext";
import { DataTable, EmptyRow, Panel, StatTile, downloadCsv, tdCls, thCls } from "../ui";
import { plural, revenueIn, revenueLabel, type EventStats } from "./eventStats";

/** Tickets per package for the given events, as a spreadsheet. */
export function downloadPackageReport(events: EventStats[], currency: string) {
  const rows: (string | number)[][] = [
    ["Event", "Event date", "Package", "Orders", "Tickets", "People", "Checked in", "Paid", "Complimentary", "Unpaid", "Online", "Issued in portal", "Sold at the door", "Cancelled", `Revenue (${currency})`],
  ];
  for (const ev of events) {
    for (const p of [...ev.packages, ev.total]) {
      rows.push([ev.info.title, ev.info.date, p.name, p.orders, p.tickets, p.people, p.checkedIn, p.paid, p.complimentary, p.unpaid, p.online, p.portal, p.door, p.cancelled, Math.round(revenueIn(p.revenue, currency) * 100) / 100]);
    }
  }
  const name = events.length === 1 ? `jazba-${events[0].info.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-packages` : "jazba-sales-by-event";
  downloadCsv(`${name}-${new Date().toISOString().slice(0, 10)}.csv`, rows);
}

/** One event's figures in full, package by package. */
export default function EventReport({ ev }: { ev: EventStats }) {
  const { navigate, currency } = useAdmin();
  const t = ev.total;
  const num = `${tdCls} text-right tabular-nums`;
  const numHead = `${thCls} text-right`;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <StatTile label="Tickets" value={t.tickets.toLocaleString()} sub={plural(t.orders, "order")} />
        <StatTile label="People" value={t.people.toLocaleString()} sub={t.people !== t.tickets ? "Group tickets admit several" : "One per ticket"} />
        <StatTile label="Checked in" value={<>{t.checkedIn.toLocaleString()}<span className="text-base text-[#555]"> / {t.people.toLocaleString()}</span></>} sub={`${Math.max(0, t.people - t.checkedIn).toLocaleString()} still to come`} />
        <StatTile label="Gross sales" value={<span className="text-[24px]">{revenueLabel(t.revenue, currency)}</span>} sub={plural(t.paid, "paid ticket")} />
      </div>

      <Panel
        title="Sales by package"
        bodyClassName=""
        action={
          <button type="button" onClick={() => downloadPackageReport([ev], currency)} className="inline-flex items-center gap-2 text-[13px] font-bold underline underline-offset-4 cursor-pointer shrink-0">
            <Download className="w-4 h-4" /> Download
          </button>
        }
      >
        <DataTable
          head={
            <>
              <th className={`${thCls} !pl-5`}>Package</th>
              <th className={numHead}>Tickets</th>
              <th className={numHead}>Paid</th>
              <th className={numHead}>Free</th>
              <th className={numHead}>Unpaid</th>
              <th className={numHead}>People</th>
              <th className={numHead}>Checked in</th>
              <th className={numHead}>Orders</th>
              <th className={numHead}>Gross</th>
            </>
          }
        >
          {ev.packages.map((p) => (
            <tr key={p.id} className="hover:bg-[#fafafa]">
              <td className={`${tdCls} !pl-5 min-w-[180px]`}>
                <span className="block font-bold">{p.name}</span>
                <span className="block text-[13px] text-[#555]">{p.groupSize > 1 ? `Admits ${p.groupSize} per ticket` : "1 person per ticket"}</span>
              </td>
              <td className={`${num} font-bold`}>{p.tickets.toLocaleString()}</td>
              <td className={num}>{p.paid.toLocaleString()}</td>
              <td className={num}>{p.complimentary.toLocaleString()}</td>
              <td className={`${num} ${p.unpaid ? "font-bold text-[#7a4f0e]" : ""}`}>{p.unpaid.toLocaleString()}</td>
              <td className={num}>{p.people.toLocaleString()}</td>
              <td className={num}>{p.checkedIn.toLocaleString()}</td>
              <td className={num}>
                {p.orders > 0 ? (
                  <button type="button" title={`See ${p.name} orders`} onClick={() => navigate(`/admin/orders?event=${encodeURIComponent(ev.id)}&package=${encodeURIComponent(p.id)}`)} className="font-bold underline underline-offset-4 cursor-pointer">
                    {p.orders.toLocaleString()}
                  </button>
                ) : (
                  0
                )}
              </td>
              <td className={`${num} font-bold whitespace-nowrap`}>{revenueLabel(p.revenue, currency)}</td>
            </tr>
          ))}
          {ev.packages.length === 0 && <EmptyRow colSpan={9} title="No packages yet" />}
          {ev.packages.length > 1 && (
            <tr className="font-bold bg-[#f7f7f7] !border-t-2 !border-black">
              <td className={`${tdCls} !pl-5`}>Total</td>
              {[t.tickets, t.paid, t.complimentary, t.unpaid, t.people, t.checkedIn, t.orders].map((n, i) => (
                <td key={i} className={num}>{n.toLocaleString()}</td>
              ))}
              <td className={`${num} whitespace-nowrap`}>{revenueLabel(t.revenue, currency)}</td>
            </tr>
          )}
        </DataTable>
      </Panel>

      <Panel title="Where tickets came from">
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-5 text-sm">
          {[
            ["Bought online", t.online],
            ["Issued in the portal", t.portal],
            ["Sold at the door", t.door],
            ["On cancelled orders", t.cancelled],
          ].map(([k, v]) => (
            <div key={k}>
              <dt className="text-[#555]">{k}</dt>
              <dd className="font-display font-bold text-2xl mt-1">{Number(v).toLocaleString()}</dd>
            </div>
          ))}
        </dl>
        <p className="text-[13px] text-[#555] mt-5">
          Free means guest tickets and orders a 100% code covered. Unpaid orders are still waiting for payment or their payment failed. Gross counts paid orders only, shown in {currency} at the
          checkout’s rates, and doesn’t take off refunds.
        </p>
      </Panel>
    </div>
  );
}
