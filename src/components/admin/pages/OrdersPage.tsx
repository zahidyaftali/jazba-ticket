import React, { useMemo, useState } from "react";
import { Download, Eye, FileDown, Printer, Send } from "lucide-react";
import type { Booking } from "../../../services/backendService";
import { useAdmin, byNewest, tierKey, type Customer, type EventInfo } from "../AdminContext";
import { paymentMethodLabel, useEmailTicket } from "../BookingDrawer";
import {
  ActionMenu, Badge, BoxSearch, BoxSelect, DataTable, EmptyRow, PageHeader, PAYMENT_STATUS, Pagination, StatusBadge, btnOutline, btnPrimary, downloadCsv, fmtDate, fmtDateTime, money, tdCls, thCls, usePaged,
} from "../ui";
import { plural } from "./eventStats";

type SearchBy = "all" | "buyer" | "order" | "event";
type Period = "all" | "7" | "30" | "90" | "180" | "365";
type Status = "all" | "paid" | "pending" | "failed" | "refunded" | "cancelled";
type Source = "all" | "online" | "portal" | "door";

const sourceOf = (b: Booking): Exclude<Source, "all"> => (b.source === "door" ? "door" : b.source === "admin" || b.source === "organizer" ? "portal" : "online");
const orderNo = (b: Booking) => b.orderId || b.bookingNumber || b.id || "";

/** An order's one status: cancelled and refunded matter more than "paid". */
export function OrderStatus({ b }: { b: Booking }) {
  if (b.bookingStatus === "cancelled") return <Badge tone="negative">Cancelled</Badge>;
  if (b.refundStatus) return <Badge tone="neutral">{b.refundStatus === "refunded" ? "Refunded" : "Part refunded"}</Badge>;
  return <StatusBadge map={PAYMENT_STATUS} value={b.paymentStatus || "pending"} />;
}

/** Orders: find one, open it, send its tickets. Changing or refunding an
 *  order happens in the panel that opens. `eventId` keeps to one event. */
export default function OrdersPage({ eventId }: { eventId?: string }) {
  const { data, route, navigate, eventInfo, customerFor, tierName, amountLabel, paidLabel, bookingValue, currency, openBooking, printTicket, ticketDataFor, notify, fail } = useAdmin();
  const { send, download } = useEmailTicket();
  const [query, setQuery] = useState("");
  const [by, setBy] = useState<SearchBy>("all");
  const [period, setPeriod] = useState<Period>("all");
  const [status, setStatus] = useState<Status>((["paid", "pending", "failed", "refunded", "cancelled"] as const).find((s) => s === route.query.get("status")) || "all");
  const [source, setSource] = useState<Source>("all");
  const [eventPick, setEventPick] = useState(route.sub === "upcoming" ? route.query.get("event") || "upcoming" : route.query.get("event") || "all");
  const [pkg, setPkg] = useState(route.query.get("package") || "all");
  const event = eventId || eventPick;

  const all = useMemo(
    () =>
      data.bookings
        .filter((b) => !eventId || b.eventId === eventId)
        .sort(byNewest)
        .map((b) => ({ b, info: eventInfo(b.eventId, b), c: customerFor(b) })),
    [data.bookings, eventInfo, customerFor, eventId],
  );

  const q = query.trim().toLowerCase();
  const filtered = all.filter(({ b, info, c }) => {
    if (event === "upcoming" ? !info.upcoming : event !== "all" && b.eventId !== event) return false;
    if (pkg !== "all" && tierKey(b) !== pkg) return false;
    if (status === "cancelled" ? b.bookingStatus !== "cancelled" : status === "refunded" ? !b.refundStatus : status !== "all" && (b.bookingStatus === "cancelled" || (b.paymentStatus || "pending") !== status)) return false;
    if (source !== "all" && sourceOf(b) !== source) return false;
    if (period !== "all" && new Date(b.createdAt).getTime() < Date.now() - Number(period) * 86_400_000) return false;
    if (!q) return true;
    const buyer = [c.name, c.email, c.phone];
    const order = [b.orderId, b.bookingNumber, b.id, b.stripeTransactionId];
    const inEvent = [info.title, tierName(b)];
    return (by === "buyer" ? buyer : by === "order" ? order : by === "event" ? inEvent : [...buyer, ...order, ...inEvent]).some((v) => String(v || "").toLowerCase().includes(q));
  });
  const paged = usePaged(filtered, [q, by, period, status, source, event, pkg]);
  const live = filtered.filter((r) => r.b.bookingStatus !== "cancelled");
  const tickets = live.reduce((n, r) => n + (Number(r.b.quantity) || 1), 0);
  const paid = live.filter((r) => r.b.paymentStatus === "paid").reduce((n, r) => n + bookingValue(r.b), 0);

  const events = useMemo(() => {
    const m = new Map<string, EventInfo>();
    for (const r of all) m.set(r.b.eventId, r.info);
    return [...m.values()].sort((a, b) => Number(b.upcoming) - Number(a.upcoming) || (b.timestamp ?? 0) - (a.timestamp ?? 0));
  }, [all]);
  const packages = useMemo(() => {
    const m = new Map<string, string>();
    if (event !== "all" && event !== "upcoming") for (const r of all) if (r.b.eventId === event) m.set(tierKey(r.b), tierName(r.b));
    return [...m];
  }, [all, event, tierName]);

  const isFiltered = !!q || period !== "all" || status !== "all" || source !== "all" || pkg !== "all" || (!eventId && event !== "all");
  const clear = () => {
    setQuery("");
    setPeriod("all");
    setStatus("all");
    setSource("all");
    setPkg("all");
    setEventPick("all");
  };

  const email = async (b: Booking, c: Customer) => {
    if (!c.email) return openBooking(b.id!); // the order's panel asks for an address
    if (!window.confirm(`Email the ticket to ${c.email}?`)) return;
    const res = await send(b, c.email);
    if (res.ok) notify(`Ticket emailed to ${c.email}.`);
    else fail(res.error || "The email could not be sent.");
  };
  const pdf = async (b: Booking) => {
    const res = await download(b);
    if (!res.ok) fail(res.error || "The PDF could not be created.");
  };

  const exportCsv = () =>
    downloadCsv(`jazba-orders-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Order", "Date", "Buyer", "Email", "Phone", "Event", "Event date", "Package", "Quantity", "Amount paid", `Amount (${currency})`, "Payment method", "Region", "Transaction ID", "Payment status", "Order status", "Refunded", "Promo code", "Terms accepted", "Organiser updates", "Source", "Emailed"],
      ...filtered.map(({ b, info, c }) => [
        orderNo(b), fmtDateTime(b.createdAt), c.name, c.email, c.phone, info.title, info.date, tierName(b), b.quantity || 1, paidLabel(b), Math.round(bookingValue(b) * 100) / 100,
        paymentMethodLabel(b.paymentMethod), b.paymentRegion || "", b.stripeTransactionId || "", b.paymentStatus, b.bookingStatus || "active",
        b.refundedMinor ? money(b.refundedMinor / 100, b.refundCurrency || b.currency || "USD") : "",
        b.promoApplied ? b.promoCode || "Yes" : "", b.termsAcceptedAt || "",
        b.marketingConsent ? [b.marketingConsent.email ? "Email" : "", b.marketingConsent.whatsapp ? `WhatsApp ${b.marketingConsent.phone}` : ""].filter(Boolean).join(" + ") : "",
        b.source === "admin" ? `Portal (${b.issuedBy || "admin"})` : b.source === "organizer" ? "Organiser" : b.source === "door" ? "Door" : "Online",
        b.emailedAt ? fmtDateTime(b.emailedAt) : "",
      ]),
    ]);

  const issue = () => navigate(`/admin/tickets/new${eventId ? `?event=${encodeURIComponent(eventId)}` : ""}`);

  return (
    <div>
      <PageHeader
        title="Orders"
        sub="Find an order to see its tickets, send them again, change it or give a refund."
        actions={
          <button type="button" className={`${btnPrimary} h-12 px-5 !text-sm`} onClick={issue}>
            <Send className="w-4 h-4" /> Issue a ticket
          </button>
        }
      />

      <div className="flex flex-wrap gap-3 mb-5">
        <BoxSearch value={query} onChange={setQuery} placeholder={by === "order" ? "Search order number" : by === "event" ? "Search event or package" : by === "buyer" ? "Search name, email or phone" : "Search order number, email or name"} className="w-full md:w-auto md:flex-1 md:min-w-[280px]" />
        <BoxSelect label="Search by" value={by} onChange={setBy} className="w-[calc(50%-6px)] md:w-40" options={[{ id: "all", label: "Everything" }, { id: "buyer", label: "Buyer" }, { id: "order", label: "Order number" }, { id: "event", label: "Event" }]} />
        <BoxSelect label="Date range" value={period} onChange={setPeriod} className="w-[calc(50%-6px)] md:w-44" options={[{ id: "all", label: "All time" }, { id: "7", label: "Past 7 days" }, { id: "30", label: "Past 30 days" }, { id: "90", label: "Past 3 months" }, { id: "180", label: "Past 6 months" }, { id: "365", label: "Past 12 months" }]} />
        <div className="w-full flex flex-wrap gap-3">
          {!eventId && (
            <BoxSelect label="Event" value={event} onChange={(v) => { setEventPick(v); setPkg("all"); }} className="w-full md:w-72" options={[{ id: "all", label: "All events" }, { id: "upcoming", label: "Upcoming events" }, ...events.map((e) => ({ id: e.id, label: e.title })), ...(event !== "all" && event !== "upcoming" && !events.some((e) => e.id === event) ? [{ id: event, label: eventInfo(event).title }] : [])]} />
          )}
          {(packages.length > 1 || pkg !== "all") && (
            <BoxSelect label="Package" value={pkg} onChange={setPkg} className="w-full md:w-48" options={[{ id: "all", label: "All packages" }, ...packages.map(([id, label]) => ({ id, label })), ...(pkg !== "all" && !packages.some(([id]) => id === pkg) ? [{ id: pkg, label: pkg }] : [])]} />
          )}
          <BoxSelect label="Status" value={status} onChange={setStatus} className="w-[calc(50%-6px)] md:w-44" options={[{ id: "all", label: "Any status" }, { id: "paid", label: "Paid" }, { id: "pending", label: "Awaiting payment" }, { id: "failed", label: "Payment failed" }, { id: "refunded", label: "Refunded" }, { id: "cancelled", label: "Cancelled" }]} />
          <BoxSelect label="Came from" value={source} onChange={setSource} className="w-[calc(50%-6px)] md:w-44" options={[{ id: "all", label: "Anywhere" }, { id: "online", label: "Bought online" }, { id: "portal", label: "Issued in the portal" }, { id: "door", label: "Sold at the door" }]} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mb-3 text-sm">
        <span>
          <b>{plural(filtered.length, "order")}</b>, {plural(tickets, "ticket")}, {money(paid, currency)} paid
        </span>
        {isFiltered && (
          <button type="button" onClick={clear} className="font-bold underline underline-offset-4 cursor-pointer">
            Clear filters
          </button>
        )}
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
              <th className={thCls}>
                <span className="sr-only">Actions</span>
              </th>
            </>
          }
        >
          {paged.items.map(({ b, info, c }) => (
            <tr key={b.id} onClick={() => openBooking(b.id!)} className="hover:bg-[#fafafa] cursor-pointer">
              <td className={`${tdCls} !pl-5`}>
                <button type="button" onClick={(e) => { e.stopPropagation(); openBooking(b.id!); }} className="font-bold hover:underline underline-offset-4 cursor-pointer text-left">
                  {orderNo(b)}
                </button>
                <span className="block text-[13px] text-[#555] whitespace-nowrap">{fmtDate(b.createdAt)}</span>
                <span className="sm:hidden block text-[13px] mt-1">{c.name}</span>
                <span className="lg:hidden block text-[13px] text-[#555] mt-0.5">
                  {b.quantity || 1} × {tierName(b)}{eventId ? "" : `, ${info.title}`}
                </span>
                <span className="sm:hidden block mt-2"><OrderStatus b={b} /></span>
              </td>
              <td className={`${tdCls} hidden sm:table-cell`}>
                <span className="block font-bold max-w-[220px] truncate">{c.name}</span>
                <span className="block text-[13px] text-[#555] max-w-[220px] truncate">{c.email || "No email"}</span>
              </td>
              <td className={`${tdCls} hidden lg:table-cell`}>
                {!eventId && <span className="block max-w-[280px] truncate">{info.title}</span>}
                <span className={`block ${eventId ? "" : "text-[13px] text-[#555]"}`}>
                  {b.quantity || 1} × {tierName(b)}
                </span>
              </td>
              <td className={`${tdCls} text-right whitespace-nowrap font-bold`}>{amountLabel(b)}</td>
              <td className={`${tdCls} hidden sm:table-cell`}><OrderStatus b={b} /></td>
              <td className={`${tdCls} text-right !pl-0 w-12`} onClick={(e) => e.stopPropagation()}>
                <ActionMenu
                  label={`Actions for order ${orderNo(b)}`}
                  items={[
                    { label: "View order", icon: Eye, onClick: () => openBooking(b.id!) },
                    { label: b.emailedAt ? "Email tickets again" : "Email tickets", icon: Send, onClick: () => void email(b, c) },
                    { label: "Download tickets (PDF)", icon: FileDown, onClick: () => void pdf(b) },
                    { label: "Print tickets", icon: Printer, onClick: () => printTicket(ticketDataFor(b)) },
                  ]}
                />
              </td>
            </tr>
          ))}
          {filtered.length === 0 && (
            <EmptyRow
              colSpan={6}
              title={isFiltered ? "No orders match" : "No orders yet"}
              sub={isFiltered ? undefined : "Orders show here when someone buys a ticket or you issue one."}
              action={isFiltered ? <button type="button" onClick={clear} className={btnOutline}>Clear filters</button> : undefined}
            />
          )}
        </DataTable>
        <Pagination paged={paged} total={all.length} noun="orders" />
      </div>
      <button type="button" onClick={exportCsv} className="inline-flex items-center gap-2 mt-5 text-sm font-bold underline underline-offset-4 cursor-pointer">
        <Download className="w-4 h-4" /> Download as a spreadsheet
      </button>
    </div>
  );
}
