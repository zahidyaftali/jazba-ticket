import React, { useEffect, useMemo, useRef } from "react";
import {
  Armchair, ArrowLeft, BarChart3, ChevronRight, Edit3, ExternalLink, FileText, LayoutDashboard, Megaphone, Rocket, ScanLine, Send, ShoppingBag, Ticket, Users,
} from "lucide-react";
import { eventPath } from "../../../types";
import { EventInsights, type SourceOrder } from "../../organizer/EventInsights";
import { useAdmin, byNewest, type AdminEvent } from "../AdminContext";
import { Badge, DataTable, PageHeader, Panel, SoldBar, StatTile, btnDark, btnOutline, btnPrimary, fmtDate, money, tdCls, thCls } from "../ui";
import { priceCurrencyOf, savedPackages } from "./EventPackages";
import { EventPromoCodesPanel } from "./EventPromoCodes";
import EventReport from "./EventReport";
import { EventLinkBar } from "./EventLinkBar";
import OrdersPage, { OrderStatus } from "./OrdersPage";
import SalesChart from "./SalesChart";
import { CheckInPage } from "./CheckInPage";
import { eventPhase, paidAmount, plural, revenueIn, soldOf, ticketLimit, useEventStats, type EventStats } from "./eventStats";

type Tab = "dashboard" | "orders" | "attendees" | "marketing" | "reports";
const enc = encodeURIComponent;

/** One event, run from one place: its sales, orders, guests, promotion and
 *  reports, with its page, tickets and seating a click away. */
export default function ManageEventPage({ eventId, tab: fixedTab }: { eventId: string; tab?: Tab }) {
  const { route, navigate, eventById, eventInfo, data, can, wpLoading } = useAdmin();
  const { statsFor } = useEventStats();
  const event = eventById(eventId);
  const ev = statsFor(eventId);
  // An event that was deleted keeps its orders: its name then comes from one of them.
  const info = event ? eventInfo(eventId) : eventInfo(eventId, data.bookings.find((b) => b.eventId === eventId));
  const sees = can("tickets");
  const edits = can("events");
  const wp = event?.source === "wordpress";

  const tabs: { id: Tab; label: string; icon: React.ElementType }[] = [
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
    ...(sees ? ([{ id: "orders", label: "Orders", icon: ShoppingBag }, { id: "attendees", label: "Attendees", icon: Users }] as const) : []),
    ...(event ? ([{ id: "marketing", label: "Marketing", icon: Megaphone }] as const) : []),
    ...(sees ? ([{ id: "reports", label: "Reports", icon: BarChart3 }] as const) : []),
  ];
  const asked = route.query.get("tab") || fixedTab;
  const tab = tabs.find((t) => t.id === asked)?.id || "dashboard";
  // On a phone the tabs scroll sideways: keep the open one in view.
  const tabBar = useRef<HTMLElement>(null);
  useEffect(() => {
    const bar = tabBar.current;
    const on = bar?.querySelector<HTMLElement>("[aria-current=page]");
    if (bar && on) bar.scrollLeft = on.offsetLeft - bar.offsetLeft - 24;
  }, [tab]);
  const open = (t: Tab) => navigate(`/admin/events/manage/${enc(eventId)}${t === "dashboard" ? "" : `?tab=${t}`}`);
  const back = () => navigate(edits ? "/admin/events" : "/admin/reports");

  if (!event && !ev.total.orders && !ev.total.cancelled) {
    return (
      <div>
        <PageHeader title={wpLoading ? "Loading the event…" : "Event not found"} back={{ label: "All events", onClick: back }} />
        {!wpLoading && <p className="text-[15px] text-[#555]">It may have been deleted.</p>}
      </div>
    );
  }

  const phase = event ? eventPhase(event, info) : null;
  const pages: { step: string; label: string; icon: React.ElementType }[] = [
    { step: "page", label: "Event page", icon: FileText },
    { step: "tickets", label: "Tickets", icon: Ticket },
    { step: "seating", label: "Seating", icon: Armchair },
    { step: "publish", label: "Publish", icon: Rocket },
  ];

  return (
    <div className="flex flex-col lg:flex-row lg:items-start gap-6 lg:gap-8">
      <aside className="lg:w-[264px] shrink-0 lg:sticky lg:top-24">
        <button type="button" onClick={back} className="inline-flex items-center gap-2 text-[13px] font-bold text-[#555] hover:text-black cursor-pointer mb-4">
          <ArrowLeft className="w-4 h-4" /> {edits ? "All events" : "Reports"}
        </button>
        <div className="bg-white border border-[#e4e4e4]">
          <div className="p-5">
            {phase ? <Badge tone={phase.tone}>{phase.label}</Badge> : <Badge>Deleted event</Badge>}
            <h2 className="font-display font-bold text-lg leading-tight mt-2.5 break-words line-clamp-3">{info.title}</h2>
            <p className="text-[13px] text-[#555] mt-1">{[info.date || "Date to be announced", info.time].filter(Boolean).join(", ")}</p>
            {event && (
              <a href={eventPath(event)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-[13px] font-bold underline underline-offset-4 mt-3">
                {phase!.id === "live" || phase!.id === "past" ? "View event page" : "Preview"} <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
          {event && edits && !wp && (
            <nav aria-label="Edit the event" className="hidden lg:block border-t border-[#e4e4e4] py-2">
              {pages.map((p) => (
                <button key={p.step} type="button" onClick={() => navigate(`/admin/events/edit/${enc(eventId)}?step=${p.step}`)} className="w-full flex items-center gap-3 px-5 py-2.5 text-sm hover:bg-[#f7f7f7] cursor-pointer text-left group">
                  <p.icon className="w-4 h-4 shrink-0" /> <span className="flex-1">{p.label}</span> <Edit3 className="w-3.5 h-3.5 text-[#767676] group-hover:text-black" />
                </button>
              ))}
            </nav>
          )}
        </div>
        <nav ref={tabBar} aria-label="Manage the event" className="flex lg:block overflow-x-auto mt-3 bg-white border border-[#e4e4e4]">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-current={tab === t.id ? "page" : undefined}
              onClick={() => open(t.id)}
              className={`lg:w-full shrink-0 flex items-center gap-3 px-4 lg:px-5 py-3.5 text-sm font-bold whitespace-nowrap cursor-pointer border-b-4 lg:border-b-0 lg:border-l-4 ${tab === t.id ? "border-[#ffed00] bg-black text-white" : "border-transparent hover:bg-[#f7f7f7]"}`}
            >
              <t.icon className="w-4 h-4 shrink-0" /> {t.label}
            </button>
          ))}
        </nav>
      </aside>

      <div className="min-w-0 flex-1" key={tab}>
        {tab === "dashboard" && <EventHome event={event} ev={ev} eventId={eventId} sees={sees} edits={edits && !wp} open={open} />}
        {tab === "orders" && <OrdersPage eventId={eventId} />}
        {tab === "attendees" && <CheckInPage eventId={eventId} />}
        {tab === "marketing" && event && <EventMarketing event={event} sees={sees} edits={edits} />}
        {tab === "reports" && (
          <div>
            <PageHeader title="Reports" sub="Everything sold for this event, package by package." />
            <EventReport ev={ev} />
          </div>
        )}
      </div>
    </div>
  );
}

// ── Dashboard ──────────────────────────────────────────────────────────────

function EventHome({ event, ev, eventId, sees, edits, open }: { event?: AdminEvent; ev: EventStats; eventId: string; sees: boolean; edits: boolean; open: (t: Tab) => void }) {
  const { data, navigate, currency, fmt, customerFor, tierName, amountLabel, openBooking } = useAdmin();
  const bookings = useMemo(() => data.bookings.filter((b) => b.eventId === eventId).sort(byNewest), [data.bookings, eventId]);
  const t = ev.total;
  const sold = soldOf(t);
  const limit = ticketLimit(event);
  const phase = event ? eventPhase(event, ev.info) : null;
  const edit = (step: string) => navigate(`/admin/events/edit/${enc(eventId)}?step=${step}`);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Event dashboard"
        actions={
          <>
            {edits && (
              <button type="button" onClick={() => edit("page")} className={`${btnOutline} h-11 !text-sm`}>
                <Edit3 className="w-4 h-4" /> Edit event
              </button>
            )}
            {sees && phase && phase.id !== "past" && (
              <button type="button" onClick={() => navigate(`/admin/tickets/new?event=${enc(eventId)}`)} className={`${btnPrimary} h-11 !text-sm`}>
                <Send className="w-4 h-4" /> Issue a ticket
              </button>
            )}
          </>
        }
      />

      {phase?.id === "draft" && edits && (
        <div className="bg-[#ffed00] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[15px] font-bold">This event is a draft. Publish it to start selling.</p>
          <button type="button" onClick={() => edit("publish")} className={btnDark}>Go to publish</button>
        </div>
      )}
      {event && <EventLinkBar event={event} isPublic={phase!.id === "live" || phase!.id === "past"} />}

      {sees && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <StatTile label="Tickets sold" value={<>{sold.toLocaleString()}{limit > 0 && <span className="text-lg text-[#555]"> / {limit.toLocaleString()}</span>}</>} sub={`${t.paid.toLocaleString()} paid, ${t.complimentary.toLocaleString()} free${t.unpaid ? `, ${t.unpaid.toLocaleString()} not paid yet` : ""}`} icon={Ticket} onClick={() => open("reports")} />
            <StatTile label="Gross sales" value={money(revenueIn(t.revenue, currency), currency)} sub={plural(t.orders, "order")} icon={BarChart3} onClick={() => open("orders")} />
            <StatTile label="Checked in" value={<>{t.checkedIn.toLocaleString()}<span className="text-lg text-[#555]"> / {t.people.toLocaleString()}</span></>} sub={t.people === 1 ? "person" : "people"} icon={ScanLine} onClick={() => open("attendees")} />
          </div>
          <SalesChart bookings={bookings} title="Tickets trend" />
        </>
      )}

      <Panel
        title="Sales by ticket type"
        bodyClassName=""
        action={sees && ev.packages.length > 0 ? <button type="button" onClick={() => open("reports")} className="text-[13px] font-bold underline underline-offset-4 cursor-pointer shrink-0">Full report</button> : undefined}
      >
        {ev.packages.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <p className="text-[15px]">No tickets on sale here{event?.externalTicketUrl ? ". This event is sold by a partner." : " yet."}</p>
            {edits && <button type="button" onClick={() => edit("tickets")} className={`${btnOutline} mt-4`}>Add tickets</button>}
          </div>
        ) : (
          <DataTable
            head={
              <>
                <th className={`${thCls} !pl-5`}>Ticket type</th>
                {sees && <th className={thCls}>Sold</th>}
                <th className={`${thCls} text-right`}>Price</th>
                {sees && <th className={`${thCls} text-right hidden sm:table-cell`}>Gross</th>}
              </>
            }
          >
            {ev.packages.map((p) => {
              const option = (event ? savedPackages(event) : []).find((o) => o.id === p.id);
              return (
                <tr key={p.id}>
                  <td className={`${tdCls} !pl-5 font-bold`}>{p.name}</td>
                  {sees && <td className={tdCls}><SoldBar sold={soldOf(p)} limit={Number(option?.capacity) || 0} /></td>}
                  <td className={`${tdCls} text-right whitespace-nowrap`}>{option ? (option.price > 0 ? fmt(option.price) : "Free") : "—"}</td>
                  {sees && <td className={`${tdCls} text-right whitespace-nowrap hidden sm:table-cell`}>{money(revenueIn(p.revenue, currency), currency)}</td>}
                </tr>
              );
            })}
          </DataTable>
        )}
      </Panel>

      {sees && (
        <Panel
          title="Recent orders"
          bodyClassName=""
          action={bookings.length > 0 ? <button type="button" onClick={() => open("orders")} className="text-[13px] font-bold underline underline-offset-4 cursor-pointer shrink-0">All orders</button> : undefined}
        >
          {bookings.length === 0 ? (
            <p className="px-5 py-10 text-center text-[15px]">No orders for this event yet.</p>
          ) : (
            <ul className="divide-y divide-[#ececec]">
              {bookings.slice(0, 5).map((b) => (
                <li key={b.id}>
                  <button type="button" onClick={() => openBooking(b.id!)} className="w-full flex items-center gap-4 px-5 py-3.5 text-left text-sm hover:bg-[#fafafa] cursor-pointer">
                    <span className="min-w-0 flex-1">
                      <span className="block font-bold truncate">{customerFor(b).name}</span>
                      <span className="block text-[13px] text-[#555] truncate">{b.quantity || 1} × {tierName(b)}, {fmtDate(b.createdAt)}</span>
                    </span>
                    <span className="hidden sm:block"><OrderStatus b={b} /></span>
                    <span className="font-bold whitespace-nowrap">{amountLabel(b)}</span>
                    <ChevronRight className="w-4 h-4 shrink-0" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
    </div>
  );
}

// ── Marketing ──────────────────────────────────────────────────────────────

function EventMarketing({ event, sees, edits }: { event: AdminEvent; sees: boolean; edits: boolean }) {
  const { data, eventInfo, currency, notify, fail } = useAdmin();
  const phase = eventPhase(event, eventInfo(event.id));
  /** Orders made on the event page (paid or covered by a code), for sales by source. */
  const orders = useMemo<SourceOrder[]>(
    () =>
      data.bookings
        .filter(
          (b) =>
            b.eventId === event.id &&
            b.bookingStatus !== "cancelled" &&
            b.paymentStatus === "paid" &&
            b.paymentMethod !== "complimentary" &&
            !["admin", "organizer", "door"].includes(String(b.source || "")),
        )
        .map((b) => {
          const { currency: cur, amount } = paidAmount(b);
          const refunded = (Number(b.refundedMinor) || 0) / 100;
          const same = String(b.refundCurrency || b.currency || "USD").toUpperCase() === cur;
          return { ref: b.ref || "", tickets: Math.max(1, Number(b.quantity) || 1), amount: Math.max(0, amount - (same ? refunded : 0)), currency: cur };
        }),
    [data.bookings, event.id],
  );
  const saved = data.events.some((e) => e.id === event.id);

  return (
    <div className="space-y-6">
      <PageHeader title="Marketing" sub="Share the event, give discounts, and see which links bring sales." />
      <EventLinkBar event={event} isPublic={phase.id === "live" || phase.id === "past"} />
      {edits && saved && <EventPromoCodesPanel eventId={event.id} packages={savedPackages(event)} currency={priceCurrencyOf(event, currency)} unsavedPackages={false} />}
      {saved ? (
        <section>
          {!sees && <p className="text-[15px] text-[#555] mb-3">Your account can’t see orders, so sales show as 0 here. Visits are complete.</p>}
          <EventInsights eventId={event.id} eventPath={eventPath(event)} orders={orders} canEdit={edits || sees} notify={notify} fail={fail} />
        </section>
      ) : (
        <p className="text-[15px] text-[#555]">Promo codes and tracking links work for events saved on Jazba Tickets.</p>
      )}
    </div>
  );
}
