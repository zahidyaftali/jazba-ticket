import React, { useState } from "react";
import { Download } from "lucide-react";
import { PageHeader, SearchInput, Toolbar, btnOutline, downloadCsv } from "../../admin/ui";
import { useOrg } from "../OrganizerContext";
import { CurrencyPicker } from "../orgUi";
import { OrdersTable } from "./OrgEventsPage";
import { guestListRows, orderRows } from "../exports";
import { resendOrganizerTicket } from "../../../services/organizerToolsService";
import type { OrganizerOrder } from "../../../services/organizerService";
import { RefundDrawer } from "../RefundDrawer";

/** Every order across the organiser's events. */
export default function OrgOrdersPage() {
  const { report, reportLoading, reportError, events, toolOrgId, notify, fail } = useOrg();
  const resend = async (orderId: string) => {
    try {
      const r = await resendOrganizerTicket(orderId, "", toolOrgId);
      notify(`Ticket sent again to ${r.sentTo}.`);
    } catch (err: any) {
      fail(err?.message || "Couldn’t send the ticket.");
    }
  };
  const [q, setQ] = useState("");
  const [eventId, setEventId] = useState("");
  const [refunding, setRefunding] = useState<OrganizerOrder | null>(null);
  const orders = report?.orders || [];
  const n = q.trim().toLowerCase();
  const shown = orders.filter(
    (o) => (!eventId || o.eventId === eventId) && (!n || [o.buyerName, o.buyerEmail, o.id, o.eventTitle, o.tierName].some((v) => String(v || "").toLowerCase().includes(n))),
  );

  const exportCsv = () => downloadCsv("jazba-orders.csv", orderRows(shown));
  const exportGuestList = () => downloadCsv("jazba-guest-list.csv", guestListRows(shown));

  return (
    <div>
      <PageHeader
        title="Orders & attendees"
        sub="Everyone who bought a ticket to your events. Payments are handled by Jazba Tickets."
        actions={
          <>
            <CurrencyPicker />
            <button type="button" className={btnOutline} onClick={exportGuestList} disabled={!shown.length} title="One row per ticket, with check-in status">
              <Download className="w-3.5 h-3.5" /> Guest list (CSV)
            </button>
            <button type="button" className={btnOutline} onClick={exportCsv} disabled={!shown.length} title="One row per order">
              <Download className="w-3.5 h-3.5" /> Orders (CSV)
            </button>
          </>
        }
      />
      {reportError && <p className="mb-4 text-sm font-bold text-[#7a2f2f] bg-[#f7ecec] px-4 py-3">{reportError}</p>}
      <div className="bg-white border border-[#e4e4e4]">
        <Toolbar>
          <SearchInput value={q} onChange={setQ} placeholder="Search name, email, order…" />
          <select
            value={eventId}
            onChange={(e) => setEventId(e.target.value)}
            className="bg-white border border-[#e4e4e4] px-2 py-2 text-xs font-bold text-black cursor-pointer outline-none focus:border-black max-w-[260px]"
          >
            <option value="">All events</option>
            {events.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </select>
        </Toolbar>
        <OrdersTable orders={shown} total={orders.length} loading={reportLoading} showEvent onResend={resend} onRefund={setRefunding} />
        <React.Fragment key={refunding?.id || "none"}>
          <RefundDrawer order={refunding} onClose={() => setRefunding(null)} />
        </React.Fragment>
      </div>
    </div>
  );
}
