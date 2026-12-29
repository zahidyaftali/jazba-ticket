import React, { useMemo, useState } from "react";
import { Download, Eye, RotateCcw, Send, TicketPlus } from "lucide-react";
import type { OrganizerOrder } from "../../../services/organizerService";
import { resendOrganizerTicket } from "../../../services/organizerToolsService";
import {
  ActionMenu, Badge, BoxSearch, BoxSelect, DataTable, Detail, Drawer, EmptyRow, PASS_STATUS, PageHeader, Pagination, btnOutline, downloadCsv, fmtDate, fmtDateTime, plural, tdCls, thCls, usePaged,
} from "../../admin/ui";
import { useOrg } from "../OrganizerContext";
import { RefundDrawer } from "../RefundDrawer";
import { guestListRows, orderRows, orderType, passCheckIn } from "../exports";
import { OrgOrderStatus, useMoney } from "../orgUi";

type Period = "all" | "7" | "30" | "90" | "365";
type Status = "all" | "paid" | "pending" | "failed" | "refunded" | "cancelled";
type Source = "all" | "online" | "issued" | "door";
const sourceOf = (o: OrganizerOrder): Exclude<Source, "all"> => (o.source === "door" ? "door" : o.source === "online" ? "online" : "issued");

/** Orders: find one, open it, send its tickets again or ask for a refund.
 *  `eventId` keeps to one event. */
export default function OrgOrdersPage({ eventId }: { eventId?: string }) {
  const { report, reportLoading, reportError, events, navigate, access } = useOrg();
  const show = useMoney();
  const [query, setQuery] = useState("");
  const [period, setPeriod] = useState<Period>("all");
  const [status, setStatus] = useState<Status>("all");
  const [source, setSource] = useState<Source>("all");
  const [eventPick, setEventPick] = useState("all");
  const [tier, setTier] = useState("all");
  const [openId, setOpenId] = useState("");
  const [refunding, setRefunding] = useState<OrganizerOrder | null>(null);
  const resend = useResend();
  const event = eventId || eventPick;

  const all = useMemo(() => (report?.orders || []).filter((o) => !eventId || o.eventId === eventId), [report, eventId]);
  const q = query.trim().toLowerCase();
  const filtered = all.filter((o) => {
    if (event !== "all" && o.eventId !== event) return false;
    if (tier !== "all" && o.tierName !== tier) return false;
    if (status === "refunded" ? !o.refundStatus : status !== "all" && o.status !== status) return false;
    if (source !== "all" && sourceOf(o) !== source) return false;
    if (period !== "all" && new Date(o.createdAt).getTime() < Date.now() - Number(period) * 86_400_000) return false;
    return !q || [o.buyerName, o.buyerEmail, o.phone, o.id, o.eventTitle, o.tierName].some((v) => String(v || "").toLowerCase().includes(q));
  });
  const paged = usePaged(filtered, [q, period, status, source, event, tier]);
  const paid = filtered.filter((o) => o.status === "paid");
  const tiers = event === "all" ? [] : [...new Set<string>(all.filter((o) => o.eventId === event).map((o) => o.tierName))];
  const opened = all.find((o) => o.id === openId) || null;

  const isFiltered = !!q || period !== "all" || status !== "all" || source !== "all" || tier !== "all" || (!eventId && event !== "all");
  const clear = () => {
    setQuery("");
    setPeriod("all");
    setStatus("all");
    setSource("all");
    setTier("all");
    setEventPick("all");
  };
  const refundLabel = access.refunds === "direct" ? "Refund" : "Ask for a refund";
  const link = "inline-flex items-center gap-2 font-bold underline underline-offset-4 cursor-pointer disabled:opacity-40 disabled:cursor-default";

  return (
    <div>
      <PageHeader
        title="Orders"
        sub="Find an order to see its tickets, send them again or refund it."
        actions={
          <button type="button" className={`${btnOutline} h-12 px-5 !text-sm`} onClick={() => navigate(`/organizer/issue${eventId ? `?event=${encodeURIComponent(eventId)}` : ""}`)}>
            <TicketPlus className="w-4 h-4" /> Guest tickets
          </button>
        }
      />
      {reportError && <p className="mb-4 text-sm font-bold text-[#7a2f2f] bg-[#f7ecec] px-4 py-3">{reportError}</p>}

      <div className="flex flex-wrap gap-3 mb-5">
        <BoxSearch value={query} onChange={setQuery} placeholder="Search order number, email or name" className="w-full md:w-auto md:flex-1 md:min-w-[280px]" />
        <BoxSelect label="Date range" value={period} onChange={setPeriod} className="w-full md:w-44" options={[{ id: "all", label: "All time" }, { id: "7", label: "Past 7 days" }, { id: "30", label: "Past 30 days" }, { id: "90", label: "Past 3 months" }, { id: "365", label: "Past 12 months" }]} />
        <div className="w-full flex flex-wrap gap-3">
          {!eventId && <BoxSelect label="Event" value={eventPick} onChange={(v) => { setEventPick(v); setTier("all"); }} className="w-full md:w-72" options={[{ id: "all", label: "All events" }, ...events.map((e) => ({ id: String(e.id), label: String(e.title || "Untitled event") }))]} />}
          {tiers.length > 1 && <BoxSelect label="Package" value={tier} onChange={setTier} className="w-full md:w-48" options={[{ id: "all", label: "All packages" }, ...tiers.map((t) => ({ id: t, label: t }))]} />}
          <BoxSelect label="Status" value={status} onChange={setStatus} className="w-[calc(50%-6px)] md:w-44" options={[{ id: "all", label: "Any status" }, { id: "paid", label: "Paid" }, { id: "pending", label: "Awaiting payment" }, { id: "failed", label: "Payment failed" }, { id: "refunded", label: "Refunded" }, { id: "cancelled", label: "Cancelled" }]} />
          <BoxSelect label="Came from" value={source} onChange={setSource} className="w-[calc(50%-6px)] md:w-44" options={[{ id: "all", label: "Anywhere" }, { id: "online", label: "Bought online" }, { id: "issued", label: "Guest tickets" }, { id: "door", label: "Sold at the door" }]} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mb-3 text-sm">
        <span>
          <b>{plural(filtered.length, "order")}</b>, {plural(paid.reduce((n, o) => n + o.quantity, 0), "ticket")}, {show(paid.reduce((n, o) => n + (o.complimentary ? 0 : o.amountUsd), 0))} paid
        </span>
        {isFiltered && <button type="button" onClick={clear} className="font-bold underline underline-offset-4 cursor-pointer">Clear filters</button>}
      </div>

      <div className="bg-white border border-[#e4e4e4]">
        <DataTable
          head={
            <>
              <th className={`${thCls} !pl-5`}>Order</th>
              <th className={`${thCls} hidden sm:table-cell`}>Buyer</th>
              <th className={`${thCls} hidden lg:table-cell`}>{eventId ? "Tickets" : "Event"}</th>
              <th className={`${thCls} text-right`}>Total</th>
              <th className={`${thCls} hidden sm:table-cell`}>Status</th>
              <th className={thCls}><span className="sr-only">Actions</span></th>
            </>
          }
        >
          {paged.items.map((o) => (
            <tr key={o.id} onClick={() => setOpenId(o.id)} className="hover:bg-[#fafafa] cursor-pointer">
              <td className={`${tdCls} !pl-5`}>
                <button type="button" onClick={(e) => { e.stopPropagation(); setOpenId(o.id); }} className="font-bold hover:underline underline-offset-4 cursor-pointer text-left break-all">{o.id}</button>
                <span className="block text-[13px] text-[#555] whitespace-nowrap">{fmtDate(o.createdAt)}</span>
                <span className="sm:hidden block text-[13px] mt-1">{o.buyerName || o.buyerEmail || "Guest"}</span>
                <span className="lg:hidden block text-[13px] text-[#555] mt-0.5">{o.quantity} × {o.tierName}{eventId ? "" : `, ${o.eventTitle}`}</span>
                <span className="sm:hidden block mt-2"><OrgOrderStatus o={o} /></span>
              </td>
              <td className={`${tdCls} hidden sm:table-cell`}>
                <span className="block font-bold max-w-[220px] truncate">{o.buyerName || "Guest"}</span>
                <span className="block text-[13px] text-[#555] max-w-[220px] truncate">{o.buyerEmail || "No email"}</span>
              </td>
              <td className={`${tdCls} hidden lg:table-cell`}>
                {!eventId && <span className="block max-w-[280px] truncate">{o.eventTitle}</span>}
                <span className={`block ${eventId ? "" : "text-[13px] text-[#555]"}`}>{o.quantity} × {o.tierName}</span>
              </td>
              <td className={`${tdCls} text-right whitespace-nowrap font-bold`}>{o.complimentary ? "Free" : show(o.amountUsd)}</td>
              <td className={`${tdCls} hidden sm:table-cell`}><OrgOrderStatus o={o} /></td>
              <td className={`${tdCls} text-right !pl-0 w-12`} onClick={(e) => e.stopPropagation()}>
                <ActionMenu
                  label={`Actions for order ${o.id}`}
                  items={[
                    { label: "View order", icon: Eye, onClick: () => setOpenId(o.id) },
                    !!o.buyerEmail && o.status !== "cancelled" && { label: "Email tickets again", icon: Send, onClick: () => void resend(o) },
                    !!o.canRefund && { label: refundLabel, icon: RotateCcw, danger: true, onClick: () => setRefunding(o) },
                  ]}
                />
              </td>
            </tr>
          ))}
          {filtered.length === 0 && (
            <EmptyRow
              colSpan={6}
              title={reportLoading && !report ? "Loading orders…" : isFiltered ? "No orders match" : "No orders yet"}
              sub={isFiltered || reportLoading ? undefined : "Orders show here as soon as tickets sell."}
              action={isFiltered ? <button type="button" onClick={clear} className={btnOutline}>Clear filters</button> : undefined}
            />
          )}
        </DataTable>
        <Pagination paged={paged} total={all.length} noun="orders" />
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-3 mt-5 text-sm">
        <button type="button" className={link} disabled={!filtered.length} onClick={() => downloadCsv("jazba-orders.csv", orderRows(filtered))}><Download className="w-4 h-4" /> Download orders</button>
        <button type="button" className={link} disabled={!filtered.length} onClick={() => downloadCsv("jazba-guest-list.csv", guestListRows(filtered))}><Download className="w-4 h-4" /> Download guest list</button>
      </div>

      <OrderDrawer
        order={refunding ? null : opened}
        onClose={() => setOpenId("")}
        onResend={resend}
        refundLabel={refundLabel}
        onRefund={(o) => {
          setOpenId("");
          setRefunding(o);
        }}
      />
      <React.Fragment key={refunding?.id || "none"}>
        <RefundDrawer order={refunding} onClose={() => setRefunding(null)} />
      </React.Fragment>
    </div>
  );
}

/** Emails an order's tickets to its buyer again. */
function useResend() {
  const { toolOrgId, notify, fail } = useOrg();
  return async (o: OrganizerOrder) => {
    if (!window.confirm(`Email the ticket to ${o.buyerEmail}?`)) return;
    try {
      const r = await resendOrganizerTicket(o.id, "", toolOrgId);
      notify(`Ticket sent again to ${r.sentTo}.`);
    } catch (err: any) {
      fail(err?.message || "Couldn’t send the ticket.");
    }
  };
}

/** One order: its buyer, what was paid and its tickets. */
function OrderDrawer({ order: o, onClose, onResend, onRefund, refundLabel }: {
  order: OrganizerOrder | null;
  onClose: () => void;
  onResend: (o: OrganizerOrder) => void;
  onRefund: (o: OrganizerOrder) => void;
  refundLabel: string;
}) {
  const show = useMoney();
  const canSend = !!o?.buyerEmail && o.status !== "cancelled";
  return (
    <Drawer
      open={!!o}
      onClose={onClose}
      eyebrow="Order"
      title={o?.id || ""}
      footer={
        o && (canSend || o.canRefund) ? (
          <>
            {canSend && <button type="button" className={btnOutline} onClick={() => onResend(o)}><Send className="w-4 h-4" /> Email tickets again</button>}
            {o.canRefund && <button type="button" className={`${btnOutline} !border-transparent !text-[#7a2f2f]`} onClick={() => onRefund(o)}><RotateCcw className="w-4 h-4" /> {refundLabel}</button>}
          </>
        ) : undefined
      }
    >
      {o && (
        <div className="space-y-6">
          <OrgOrderStatus o={o} />
          <div className="grid grid-cols-2 gap-5">
            <Detail label="Buyer">{o.buyerName || "Guest"}</Detail>
            <Detail label="Ordered">{fmtDateTime(o.createdAt)}</Detail>
            <Detail label="Email">{o.buyerEmail ? <a href={`mailto:${o.buyerEmail}`} className="underline underline-offset-4">{o.buyerEmail}</a> : ""}</Detail>
            <Detail label="Phone">{o.phone}</Detail>
            <Detail label="Event">{o.eventTitle}</Detail>
            <Detail label="Tickets">{o.quantity} × {o.tierName}</Detail>
            <Detail label="Total">{o.complimentary ? "Free" : show(o.amountUsd)}</Detail>
            <Detail label="Came from">{orderType(o)}</Detail>
            {(o.refundedUsd || 0) > 0 && <Detail label="Refunded">{show(o.refundedUsd || 0)}</Detail>}
            {o.promoCode && <Detail label="Discount code">{o.promoCode}</Detail>}
            {o.ref && <Detail label="Tracking link">{o.ref}</Detail>}
          </div>
          {!!o.passes?.length && (
            <div>
              <h4 className="font-display font-bold text-base mb-2">Tickets</h4>
              <ul className="border border-[#e4e4e4] divide-y divide-[#ececec] text-sm">
                {o.passes.map((p) => (
                  <li key={p.id} className="px-4 py-3 flex items-center justify-between gap-3">
                    <span className="min-w-0 break-all">{p.id}</span>
                    <Badge tone={PASS_STATUS[p.status]?.tone}>{p.status === "active" && p.peopleIn > 0 ? passCheckIn(p) : PASS_STATUS[p.status]?.label}</Badge>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}
