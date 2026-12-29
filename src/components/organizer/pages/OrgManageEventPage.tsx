import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Armchair, ArrowLeft, BarChart3, BellRing, ChevronRight, Download, Edit3, ExternalLink, Eye, EyeOff, FileText, LayoutDashboard, Loader2, Megaphone, ScanLine, Send, ShoppingBag, Ticket, TicketPlus, Trash2, TriangleAlert, Undo2, Users,
} from "lucide-react";
import { eventPath, type EventItem } from "../../../types";
import type { OrganizerEventStats, OrganizerOrder } from "../../../services/organizerService";
import {
  ActionMenu, Badge, BoxSearch, BoxSelect, DataTable, EmptyRow, PASS_STATUS, PageHeader, Pagination, Panel, SoldBar, StatTile, btnDark, btnOutline, btnPrimary, downloadCsv, fmtDate, fmtDateTime, plural, tdCls, thCls, usePaged,
} from "../../admin/ui";
import { EventLinkBar } from "../../admin/pages/EventLinkBar";
import { ticketLimit } from "../../admin/pages/EventPackages";
import SalesTrend from "../../admin/pages/SalesTrend";
import { EventInsights, type SourceOrder } from "../EventInsights";
import { useOrg } from "../OrganizerContext";
import { guestListRows, orderRows, passCheckIn } from "../exports";
import { OrgOrderStatus, canDelete, canEdit, eventDateText, eventInfoOf, phaseOf, useMoney } from "../orgUi";
import { packageStats, useSalePoints } from "../orgStats";
import { buildSettlement, orderAmount, printSettlement, settlementRows } from "../settlement";
import { useEventActions } from "../useEventActions";
import OrgOrdersPage from "./OrgOrdersPage";
import OrgPromoCodesPage from "./OrgPromoCodesPage";

const TABS = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "orders", label: "Orders", icon: ShoppingBag },
  { id: "attendees", label: "Attendees", icon: Users },
  { id: "marketing", label: "Marketing", icon: Megaphone },
  { id: "reports", label: "Reports", icon: BarChart3 },
] as const;
type Tab = (typeof TABS)[number]["id"];
const enc = encodeURIComponent;
const textLink = "text-[13px] font-bold underline underline-offset-4 cursor-pointer shrink-0";

interface Props {
  event: any;
  stats?: OrganizerEventStats;
  orders: OrganizerOrder[];
  open: (t: Tab) => void;
}

/** One of the organiser's events, run from one place: its sales, orders,
 *  guests, promotion and reports, with its page and tickets a click away. */
export default function OrgManageEventPage({ eventId }: { eventId: string }) {
  const { events, eventsLoading, report, navigate } = useOrg();
  const event = events.find((e) => e.id === eventId);
  const stats = report?.events.find((e) => e.id === eventId);
  const orders = useMemo(() => (report?.orders || []).filter((o) => o.eventId === eventId), [report, eventId]);
  const asked = new URLSearchParams(window.location.search).get("tab");
  const tab: Tab = TABS.find((t) => t.id === asked)?.id || "dashboard";
  // On a phone the tabs scroll sideways: keep the open one in view.
  const tabBar = useRef<HTMLElement>(null);
  useEffect(() => {
    const bar = tabBar.current;
    const on = bar?.querySelector<HTMLElement>("[aria-current=page]");
    if (bar && on) bar.scrollLeft = on.offsetLeft - bar.offsetLeft - 24;
  }, [tab, !!event]);
  const open = (t: Tab) => navigate(`/organizer/events/view/${enc(eventId)}${t === "dashboard" ? "" : `?tab=${t}`}`);

  if (!event) {
    return (
      <div>
        <PageHeader title={eventsLoading ? "Loading the event…" : "Event not found"} back={{ label: "All events", onClick: () => navigate("/organizer/events") }} />
        {eventsLoading ? <Loader2 className="w-6 h-6 animate-spin" /> : <p className="text-[15px] text-[#555]">It may have been deleted.</p>}
      </div>
    );
  }

  const info = eventInfoOf(event);
  const phase = phaseOf(event);
  const pages = [
    { step: "page", label: "Event page", icon: FileText },
    { step: "tickets", label: "Tickets", icon: Ticket },
    { step: "seating", label: "Seating", icon: Armchair },
    { step: "review", label: event.status === "draft" ? "Send for review" : event.status === "pending" ? "In review" : "On sale", icon: Send },
  ];
  const props: Props = { event, stats, orders, open };

  return (
    <div className="flex flex-col lg:flex-row lg:items-start gap-6 lg:gap-8">
      <aside className="lg:w-[264px] shrink-0 lg:sticky lg:top-24">
        <button type="button" onClick={() => navigate("/organizer/events")} className="inline-flex items-center gap-2 text-[13px] font-bold text-[#555] hover:text-black cursor-pointer mb-4">
          <ArrowLeft className="w-4 h-4" /> All events
        </button>
        <div className="bg-white border border-[#e4e4e4]">
          <div className="p-5">
            <Badge tone={phase.tone}>{phase.label}</Badge>
            <h2 className="font-display font-bold text-lg leading-tight mt-2.5 break-words line-clamp-3">{event.title}</h2>
            <p className="text-[13px] text-[#555] mt-1">{[info.date, info.time].filter(Boolean).join(", ")}</p>
            <a href={eventPath(event as EventItem)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-[13px] font-bold underline underline-offset-4 mt-3">
              {phase.id === "live" || phase.id === "past" ? "View event page" : "Preview"} <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
          {canEdit(event) && (
            <nav aria-label="Edit the event" className="hidden lg:block border-t border-[#e4e4e4] py-2">
              {pages.map((p) => (
                <button key={p.step} type="button" onClick={() => navigate(`/organizer/events/edit/${enc(eventId)}?step=${p.step}`)} className="w-full flex items-center gap-3 px-5 py-2.5 text-sm hover:bg-[#f7f7f7] cursor-pointer text-left group">
                  <p.icon className="w-4 h-4 shrink-0" /> <span className="flex-1">{p.label}</span> <Edit3 className="w-3.5 h-3.5 text-[#767676] group-hover:text-black" />
                </button>
              ))}
            </nav>
          )}
        </div>
        <nav ref={tabBar} aria-label="Manage the event" className="flex lg:block overflow-x-auto mt-3 bg-white border border-[#e4e4e4]">
          {TABS.map((t) => (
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
        {tab === "dashboard" && <EventHome {...props} />}
        {tab === "orders" && <OrgOrdersPage eventId={eventId} />}
        {tab === "attendees" && <Attendees {...props} />}
        {tab === "marketing" && <EventMarketing {...props} />}
        {tab === "reports" && <EventReports {...props} />}
      </div>
    </div>
  );
}

// ── Dashboard ──────────────────────────────────────────────────────────────

function EventHome({ event, stats, orders, open }: Props) {
  const { navigate, currency, reportLoading, reportError } = useOrg();
  const show = useMoney();
  const act = useEventActions();
  const points = useSalePoints(orders);
  const phase = phaseOf(event);
  const packages = packageStats(event, orders, stats?.availability?.tiers);
  const limit = ticketLimit(event as EventItem);
  const passes = packages.reduce((t, p) => ({ inside: t.inside + p.checkedIn, all: t.all + p.passes }), { inside: 0, all: 0 });
  const busy = !!act.working;
  const loading = reportLoading && !stats;
  const edit = (step: string) => navigate(`/organizer/events/edit/${enc(event.id)}?step=${step}`);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Event dashboard"
        actions={
          <>
            {canEdit(event) && (
              <button type="button" onClick={() => edit("page")} className={`${btnOutline} h-11 !text-sm`}>
                <Edit3 className="w-4 h-4" /> Edit event
              </button>
            )}
            {phase.id === "live" && (
              <button type="button" onClick={() => navigate(`/organizer/issue?event=${enc(event.id)}`)} className={`${btnPrimary} h-11 !text-sm`}>
                <TicketPlus className="w-4 h-4" /> Guest tickets
              </button>
            )}
            <ActionMenu
              label="More actions"
              className="w-11 h-11 inline-flex items-center justify-center border border-black bg-white hover:bg-[#f7f7f7] cursor-pointer"
              items={[
                { label: phase.id === "live" || phase.id === "past" ? "View page" : "Preview", icon: ExternalLink, href: eventPath(event as EventItem) },
                event.status === "pending" && { label: "Withdraw from review", icon: Undo2, onClick: () => void act.withdraw(event), disabled: busy },
                event.status === "published" && { label: "Take off sale", icon: EyeOff, danger: true, onClick: () => act.takeOffSale(event), disabled: busy },
                canDelete(event) && { label: "Delete event", icon: Trash2, danger: true, onClick: () => void act.remove(event), disabled: busy },
              ]}
            />
          </>
        }
      />

      {event.status === "draft" && event.reviewNote && (
        <div className="bg-[#fff8c2] border border-[#e6d200] px-5 py-4 flex items-start gap-3 text-[15px]">
          <TriangleAlert className="w-5 h-5 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">The Jazba team asked for changes</p>
            <p className="mt-0.5 whitespace-pre-line">{event.reviewNote}</p>
          </div>
        </div>
      )}
      {event.status === "draft" && (
        <div className="bg-[#ffed00] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[15px] font-bold">This event is a draft. Send it for review to go on sale.</p>
          <button type="button" onClick={() => edit("review")} className={btnDark}>Go to review</button>
        </div>
      )}
      {event.status === "pending" && (
        <div className="bg-white border border-[#e4e4e4] px-5 py-4 text-[15px]">
          <b>In review.</b> Our team checks every event before it goes on sale. We’ll email you as soon as it’s live.
          {event.visibility === "link" && " It will go on sale by link only, so you can test it before anyone else sees it."}
        </div>
      )}
      {phase.id === "live" && event.visibility === "link" && (
        <div className="bg-[#fffbd6] border border-[#e6d200] px-5 py-4 flex flex-wrap items-center justify-between gap-4 text-[15px]">
          <div className="flex items-start gap-3 min-w-0 flex-1 basis-72">
            <Eye className="w-5 h-5 shrink-0 mt-0.5" />
            <p><b>On sale by link only.</b> It isn’t listed on the site and your followers haven’t been told. Make a test purchase, rehearse scanning, then make it public.</p>
          </div>
          <button type="button" disabled={busy} className={btnDark} onClick={() => act.makePublic(event)}>Make public</button>
        </div>
      )}
      <EventLinkBar event={event as EventItem} isPublic={phase.id === "live" || phase.id === "past"} privateNote="Buyers can’t open it until it’s on sale." />
      {reportError && <p className="text-sm font-bold text-[#7a2f2f] bg-[#f7ecec] px-4 py-3">{reportError}</p>}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatTile label="Tickets sold" value={loading ? "…" : <>{(stats?.ticketsSold || 0).toLocaleString()}{limit > 0 && <span className="text-lg text-[#555]"> / {limit.toLocaleString()}</span>}</>} sub={stats?.complimentary ? `${stats.complimentary.toLocaleString()} of them free` : "Paid and free"} icon={Ticket} onClick={() => open("reports")} />
        <StatTile label="Ticket sales" value={loading ? "…" : show(stats?.revenueUsd || 0)} sub={(stats?.doorRevenueUsd || 0) > 0 ? `Plus ${show(stats!.doorRevenueUsd!)} taken at the door` : `${plural(stats?.orders || 0, "order")}, before the Jazba fee`} icon={BarChart3} onClick={() => open("orders")} />
        <StatTile label="Checked in" value={loading ? "…" : <>{passes.inside.toLocaleString()}<span className="text-lg text-[#555]"> / {passes.all.toLocaleString()}</span></>} sub="tickets" icon={ScanLine} onClick={() => open("attendees")} />
      </div>

      {(stats?.waitlist || 0) > 0 && (
        <button type="button" onClick={() => navigate("/organizer/waitlist")} className="w-full bg-[#fffbd6] border border-[#e6d200] px-5 py-4 flex items-center gap-3 text-[15px] font-bold text-left cursor-pointer hover:bg-[#fff6a8]">
          <BellRing className="w-5 h-5 shrink-0" /> <span className="flex-1">{plural(stats!.waitlist!, "person").replace("persons", "people")} on the waitlist</span> <span className="underline underline-offset-4 text-[13px]">Tell them</span>
        </button>
      )}

      <SalesTrend points={points} currency={currency} title="Tickets trend" note="Paid and free orders, less refunds." />

      <Panel title="Sales by ticket type" bodyClassName="" action={packages.length > 0 ? <button type="button" onClick={() => open("reports")} className={textLink}>Full report</button> : undefined}>
        {packages.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <p className="text-[15px]">No tickets yet.</p>
            {canEdit(event) && <button type="button" onClick={() => edit("tickets")} className={`${btnOutline} mt-4`}>Add tickets</button>}
          </div>
        ) : (
          <DataTable
            head={
              <>
                <th className={`${thCls} !pl-5`}>Ticket type</th>
                <th className={thCls}>Sold</th>
                <th className={`${thCls} text-right`}>Price</th>
                <th className={`${thCls} text-right hidden sm:table-cell`}>Sales</th>
              </>
            }
          >
            {packages.map((p) => (
              <tr key={p.id}>
                <td className={`${tdCls} !pl-5 font-bold`}>
                  {p.name}
                  {p.salesEnded ? <span className="block text-[13px] font-normal text-[#555]">Sales closed</span> : p.limit > 0 && p.sold >= p.limit ? <span className="block text-[13px] font-normal text-[#7a2f2f]">Sold out</span> : null}
                </td>
                <td className={tdCls}><SoldBar sold={p.sold} limit={p.limit} /></td>
                <td className={`${tdCls} text-right whitespace-nowrap`}>{p.priceUsd > 0 ? show(p.priceUsd) : "—"}</td>
                <td className={`${tdCls} text-right whitespace-nowrap hidden sm:table-cell`}>{show(p.salesUsd)}</td>
              </tr>
            ))}
          </DataTable>
        )}
      </Panel>

      <Panel title="Recent orders" bodyClassName="" action={orders.length > 0 ? <button type="button" onClick={() => open("orders")} className={textLink}>All orders</button> : undefined}>
        <RecentOrders orders={orders.slice(0, 5)} loading={loading} onOpen={() => open("orders")} />
      </Panel>
    </div>
  );
}

/** The latest orders as a short list (also on the portal's home). */
export function RecentOrders({ orders, loading, showEvent, onOpen }: { orders: OrganizerOrder[]; loading: boolean; showEvent?: boolean; onOpen: () => void }) {
  const show = useMoney();
  if (!orders.length) return <p className="px-5 py-10 text-center text-[15px]">{loading ? "Loading…" : "No orders yet."}</p>;
  return (
    <ul className="divide-y divide-[#ececec]">
      {orders.map((o) => (
        <li key={o.id}>
          <button type="button" onClick={onOpen} className="w-full flex items-center gap-4 px-5 py-3.5 text-left text-sm hover:bg-[#fafafa] cursor-pointer">
            <span className="min-w-0 flex-1">
              <span className="block font-bold truncate">{o.buyerName || o.buyerEmail || "Guest"}</span>
              <span className="block text-[13px] text-[#555] truncate">{o.quantity} × {o.tierName}, {showEvent ? o.eventTitle : fmtDate(o.createdAt)}</span>
            </span>
            <span className="hidden sm:block"><OrgOrderStatus o={o} /></span>
            <span className="font-bold whitespace-nowrap">{o.complimentary ? "Free" : show(o.amountUsd)}</span>
            <ChevronRight className="w-4 h-4 shrink-0" />
          </button>
        </li>
      ))}
    </ul>
  );
}

// ── Attendees ──────────────────────────────────────────────────────────────

type InFilter = "all" | "in" | "out" | "cancelled";

/** Everyone with a ticket and whether they've come in. Checking people in
 *  happens in the scanner, with a door staff login. */
function Attendees({ event, orders }: Props) {
  const { navigate, reportLoading, report } = useOrg();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<InFilter>("all");
  const [tier, setTier] = useState("all");
  const rows = useMemo(
    () => orders.filter((o) => o.status === "paid" || (o.status === "cancelled" && o.passes?.length)).flatMap((o) => (o.passes || []).map((p) => ({ o, p, cancelled: p.status === "cancelled" || o.status === "cancelled" }))),
    [orders],
  );
  const q = query.trim().toLowerCase();
  const shown = rows.filter(({ o, p, cancelled }) => {
    if (filter === "cancelled" ? !cancelled : filter === "in" ? cancelled || p.status !== "scanned" : filter === "out" ? cancelled || p.status !== "active" : false) return false;
    if (tier !== "all" && o.tierName !== tier) return false;
    return !q || [o.buyerName, o.buyerEmail, o.phone, o.id, p.id].some((v) => String(v || "").toLowerCase().includes(q));
  });
  const paged = usePaged(shown, [q, filter, tier]);
  const live = rows.filter((r) => !r.cancelled);
  const inside = live.filter((r) => r.p.status === "scanned").length;
  const tiers = [...new Set<string>(rows.map((r) => r.o.tierName))];
  const name = String(event.title || "event").replace(/[^\w]+/g, "-").toLowerCase();

  return (
    <div>
      <PageHeader
        title="Attendees"
        sub="Everyone with a ticket, and who has come in."
        actions={
          <>
            <button type="button" className={`${btnOutline} h-11 !text-sm`} disabled={!orders.length} onClick={() => downloadCsv(`${name}-guest-list.csv`, guestListRows(orders))}><Download className="w-4 h-4" /> Guest list</button>
            <button type="button" className={`${btnPrimary} h-11 !text-sm`} onClick={() => navigate("/organizer/door-staff")}><ScanLine className="w-4 h-4" /> Scanning</button>
          </>
        }
      />
      <div className="bg-white border border-[#e4e4e4] p-5 mb-5">
        <p className="text-[15px]"><b className="font-display text-2xl">{inside.toLocaleString()}</b> of {plural(live.length, "ticket")} checked in</p>
        <div className="h-2 bg-[#e6e6e6] mt-3"><div className="h-full bg-[#ffed00]" style={{ width: `${live.length ? (inside / live.length) * 100 : 0}%` }} /></div>
      </div>
      <div className="flex flex-wrap gap-3 mb-5">
        <BoxSearch value={query} onChange={setQuery} placeholder="Search name, email or ticket" className="w-full md:w-auto md:flex-1 md:min-w-[260px]" />
        <BoxSelect label="Show" value={filter} onChange={setFilter} className="flex-1 md:flex-none md:w-44" options={[{ id: "all", label: "Everyone" }, { id: "out", label: "Not checked in" }, { id: "in", label: "Checked in" }, { id: "cancelled", label: "Cancelled" }]} />
        {tiers.length > 1 && <BoxSelect label="Package" value={tier} onChange={setTier} className="flex-1 md:flex-none md:w-48" options={[{ id: "all", label: "All packages" }, ...tiers.map((t) => ({ id: t, label: t }))]} />}
      </div>
      <div className="bg-white border border-[#e4e4e4]">
        <DataTable
          head={
            <>
              <th className={`${thCls} !pl-5`}>Guest</th>
              <th className={`${thCls} hidden sm:table-cell`}>Ticket</th>
              <th className={thCls}>Check-in</th>
            </>
          }
        >
          {paged.items.map(({ o, p, cancelled }) => {
            const s = cancelled ? PASS_STATUS.cancelled : PASS_STATUS[p.status];
            return (
              <tr key={p.id}>
                <td className={`${tdCls} !pl-5`}>
                  <span className="block font-bold break-words">{o.buyerName || "Guest"}</span>
                  <span className="block text-[13px] text-[#555] break-all">{o.buyerEmail}</span>
                  <span className="sm:hidden block text-[13px] text-[#555] mt-1">{o.tierName}</span>
                </td>
                <td className={`${tdCls} hidden sm:table-cell`}>
                  <span className="block">{o.tierName}</span>
                  <span className="block text-[13px] text-[#555] break-all">{p.id}</span>
                </td>
                <td className={tdCls}>
                  <Badge tone={s?.tone}>{!cancelled && p.status === "active" && p.peopleIn > 0 ? passCheckIn(p) : s?.label}</Badge>
                  {!cancelled && p.checkedInAt && <span className="block text-[13px] text-[#555] mt-1">{fmtDateTime(p.checkedInAt)}</span>}
                </td>
              </tr>
            );
          })}
          {shown.length === 0 && <EmptyRow colSpan={3} title={reportLoading && !report ? "Loading…" : rows.length ? "No one matches" : "No attendees yet"} sub={rows.length || reportLoading ? undefined : "People show here as soon as they have a ticket."} />}
        </DataTable>
        <Pagination paged={paged} total={rows.length} noun="tickets" />
      </div>
    </div>
  );
}

// ── Marketing ──────────────────────────────────────────────────────────────

function EventMarketing({ event, orders }: Props) {
  const { notify, fail } = useOrg();
  const phase = phaseOf(event);
  /** Orders made on the event page (paid or covered by a code), for sales by source. */
  const sourceOrders = useMemo<SourceOrder[]>(
    () =>
      orders
        .filter((o) => o.source === "online" && o.status !== "cancelled" && (o.paymentStatus ?? (o.status === "paid" ? "paid" : "")) === "paid")
        .map((o) => ({ ref: o.ref || "", tickets: o.quantity, amount: Math.max(0, orderAmount(o) - (o.refundedLocal || 0)), currency: (o.currency || "USD").toUpperCase() })),
    [orders],
  );
  return (
    <div className="space-y-6">
      <PageHeader title="Marketing" sub="Share the event, give discounts, and see which links bring sales." />
      <EventLinkBar event={event as EventItem} isPublic={phase.id === "live" || phase.id === "past"} privateNote="Buyers can’t open it until it’s on sale." />
      <OrgPromoCodesPage eventId={event.id} />
      {event.status === "published" ? (
        <EventInsights eventId={event.id} eventPath={eventPath(event as EventItem)} orders={sourceOrders} notify={notify} fail={fail} />
      ) : (
        <p className="text-[15px] text-[#555]">Tracking links work once the event is on sale.</p>
      )}
    </div>
  );
}

// ── Reports ────────────────────────────────────────────────────────────────

function EventReports({ event, stats, orders }: Props) {
  const { org, priv, fail } = useOrg();
  const show = useMoney();
  const packages = packageStats(event, orders, stats?.availability?.tiers);
  const paid = orders.filter((o) => o.status === "paid");
  const count = (list: OrganizerOrder[]) => list.reduce((s, o) => s + o.quantity, 0);
  const fileBase = String(event.title || "event").replace(/[^\w]+/g, "-").toLowerCase();
  const settlement = () =>
    buildSettlement({
      orders,
      feePercent: Number(priv?.feePercent ?? org.feePercent) || 0,
      organizerName: org.companyName || "",
      eventTitle: String(event.title || ""),
      eventDate: eventDateText(event),
      venue: [event.venue, event.city].filter(Boolean).join(", "),
    });
  const num = `${tdCls} text-right tabular-nums`;
  const numHead = `${thCls} text-right`;
  const total = packages.reduce((t, p) => ({ sold: t.sold + p.sold, free: t.free + p.free, orders: t.orders + p.orders, checkedIn: t.checkedIn + p.checkedIn, salesUsd: t.salesUsd + p.salesUsd }), { sold: 0, free: 0, orders: 0, checkedIn: 0, salesUsd: 0 });

  return (
    <div className="space-y-6">
      <PageHeader title="Reports" sub="Everything sold for this event, package by package." />
      <Panel title="Sales by package" bodyClassName="">
        <DataTable
          head={
            <>
              <th className={`${thCls} !pl-5`}>Package</th>
              <th className={numHead}>Tickets</th>
              <th className={numHead}>Free</th>
              <th className={numHead}>Orders</th>
              <th className={numHead}>Checked in</th>
              <th className={numHead}>Sales</th>
            </>
          }
        >
          {packages.map((p) => (
            <tr key={p.id}>
              <td className={`${tdCls} !pl-5 font-bold min-w-[160px]`}>{p.name}</td>
              <td className={`${num} font-bold`}>{p.sold.toLocaleString()}</td>
              <td className={num}>{p.free.toLocaleString()}</td>
              <td className={num}>{p.orders.toLocaleString()}</td>
              <td className={num}>{p.checkedIn.toLocaleString()}</td>
              <td className={`${num} font-bold whitespace-nowrap`}>{show(p.salesUsd)}</td>
            </tr>
          ))}
          {packages.length === 0 && <EmptyRow colSpan={6} title="No packages yet" />}
          {packages.length > 1 && (
            <tr className="font-bold bg-[#f7f7f7] !border-t-2 !border-black">
              <td className={`${tdCls} !pl-5`}>Total</td>
              {[total.sold, total.free, total.orders, total.checkedIn].map((n, i) => <td key={i} className={num}>{n.toLocaleString()}</td>)}
              <td className={`${num} whitespace-nowrap`}>{show(total.salesUsd)}</td>
            </tr>
          )}
        </DataTable>
      </Panel>

      <Panel title="Where tickets came from">
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-5 text-sm">
          {(
            [
              ["Bought online", count(paid.filter((o) => o.source === "online"))],
              ["Guest tickets", count(paid.filter((o) => o.source === "admin" || o.source === "organizer"))],
              ["Sold at the door", count(paid.filter((o) => o.source === "door"))],
              ["On cancelled orders", count(orders.filter((o) => o.status === "cancelled"))],
            ] as const
          ).map(([k, v]) => (
            <div key={k}>
              <dt className="text-[#555]">{k}</dt>
              <dd className="font-display font-bold text-2xl mt-1">{v.toLocaleString()}</dd>
            </div>
          ))}
        </dl>
        <p className="text-[13px] text-[#555] mt-5">Sales are what buyers paid through Jazba Tickets, less refunds and before the Jazba fee. Money your team takes at the door isn’t included.</p>
      </Panel>

      <Panel title="Settlement statement" sub="Sales, refunds, the Jazba fee and what’s due to you.">
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            className={`${btnPrimary} h-11 px-5 !text-sm`}
            onClick={() => {
              if (!printSettlement(settlement())) fail("Your browser blocked the new tab. Allow pop-ups for this site and try again.");
            }}
          >
            <FileText className="w-4 h-4" /> Open to print
          </button>
          <button type="button" className={`${btnOutline} h-11 px-5 !text-sm`} onClick={() => downloadCsv(`${fileBase}-settlement.csv`, settlementRows(settlement()))}><Download className="w-4 h-4" /> Statement as a spreadsheet</button>
          <button type="button" className={`${btnOutline} h-11 px-5 !text-sm`} disabled={!orders.length} onClick={() => downloadCsv(`${fileBase}-orders.csv`, orderRows(orders, false))}><Download className="w-4 h-4" /> Orders as a spreadsheet</button>
        </div>
      </Panel>
    </div>
  );
}
