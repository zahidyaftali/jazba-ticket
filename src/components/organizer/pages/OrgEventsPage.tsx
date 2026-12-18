import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  BellRing,
  CalendarPlus,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Loader2,
  Plus,
  Send,
  ShoppingBag,
  Ticket,
  TicketPlus,
  Trash2,
  Undo2,
  UserCheck,
  Wallet,
} from "lucide-react";
import { deleteOrganizerEvent, notifyOrganizerEmail, saveOrganizerEvent, setEventVisibility } from "../../../services/organizerService";
import { resendOrganizerTicket } from "../../../services/organizerToolsService";
import type { OrganizerOrder } from "../../../services/organizerService";
import { RefundDrawer } from "../RefundDrawer";
import { EventItem, getAvailableTiers } from "../../../types";
import {
  Badge,
  DataTable,
  EmptyRow,
  EmptyState,
  FilterTabs,
  IconButton,
  PageHeader,
  Panel,
  SearchInput,
  StatTile,
  StatusBadge,
  TableFooter,
  Toolbar,
  btnDark,
  btnOutline,
  btnPrimary,
  downloadCsv,
  fmtDateTime,
  tdCls,
  thCls,
} from "../../admin/ui";
import { useOrg } from "../OrganizerContext";
import { CurrencyPicker, ORG_EVENT_STATUS, SoldBar, eventDateText, useMoney } from "../orgUi";
import { guestListRows, orderRows } from "../exports";
import { buildSettlement, orderAmount, printSettlement, settlementRows } from "../settlement";
import { EventInsights, type SourceOrder } from "../EventInsights";
import { eventPath } from "../../../types";

type Tab = "all" | "published" | "pending" | "draft" | "past";

/** Organisers may delete an event only while it has never been on sale (firestore.rules). */
export const canDelete = (e: any) => (e.status === "draft" || e.status === "pending") && !e.everPublished;

export function OrgEventsList() {
  const { events, eventsLoading, report, navigate, notify, fail, reload } = useOrg();
  const show = useMoney();
  const [tab, setTab] = useState<Tab>("all");
  const [q, setQ] = useState("");

  const inTab = (e: any, t: Tab) =>
    t === "all" || (t === "past" ? e.status === "completed" || e.status === "cancelled" : e.status === t);
  const shown = events
    .filter((e) => inTab(e, tab) && (!q.trim() || String(e.title || "").toLowerCase().includes(q.trim().toLowerCase())))
    .sort((a, b) => String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));
  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: "all", label: "All", count: events.length },
    { id: "published", label: "On sale", count: events.filter((e) => inTab(e, "published")).length },
    { id: "pending", label: "In review", count: events.filter((e) => inTab(e, "pending")).length },
    { id: "draft", label: "Drafts", count: events.filter((e) => inTab(e, "draft")).length },
    { id: "past", label: "Past", count: events.filter((e) => inTab(e, "past")).length },
  ];

  const remove = async (e: any) => {
    if (!window.confirm(`Delete “${e.title}”? This can’t be undone.`)) return;
    try {
      await deleteOrganizerEvent(e.id);
      notify("Event deleted.");
      await reload();
    } catch {
      fail("Couldn’t delete this event.");
    }
  };

  return (
    <div>
      <PageHeader
        title="Events"
        sub="Create events, submit them for review, and follow their sales."
        actions={
          <>
            <CurrencyPicker />
            <button type="button" className={btnPrimary} onClick={() => navigate("/organizer/events/new")}>
              <Plus className="w-4 h-4" /> Create event
            </button>
          </>
        }
      />
      <div className="bg-white border border-[#e4e4e4]">
        <FilterTabs tabs={tabs} value={tab} onChange={setTab} />
        <Toolbar>
          <SearchInput value={q} onChange={setQ} placeholder="Search your events…" />
        </Toolbar>
        <DataTable
          head={
            <>
              <th className={thCls}>Event</th>
              <th className={thCls}>Status</th>
              <th className={thCls}>Sold</th>
              <th className={thCls}>Sales</th>
              <th className={`${thCls} text-right`}>Actions</th>
            </>
          }
        >
          {shown.map((e) => {
            const s = report?.events.find((x) => x.id === e.id);
            return (
              <tr key={e.id} className="hover:bg-[#fafafa]">
                <td className={tdCls}>
                  <button
                    type="button"
                    onClick={() => navigate(`/organizer/events/view/${encodeURIComponent(e.id)}`)}
                    className="flex items-center gap-3 min-w-[240px] text-left cursor-pointer"
                  >
                    <img src={e.image || e.bannerImage} alt="" className="w-16 h-11 object-cover bg-[#f2f2f2] shrink-0" referrerPolicy="no-referrer" />
                    <span className="min-w-0">
                      <span className="font-bold block truncate max-w-[280px] hover:underline">{e.title}</span>
                      <span className="text-[11px] text-[#8a8a8a] block">
                        {eventDateText(e)}
                        {e.venue ? ` · ${e.venue}` : ""}
                      </span>
                    </span>
                  </button>
                </td>
                <td className={tdCls}>
                  <StatusBadge map={ORG_EVENT_STATUS} value={e.status} />
                  {e.status === "draft" && e.reviewNote && <p className="text-[10px] font-bold text-[#7a2f2f] mt-1">Changes requested</p>}
                  {e.visibility === "link" && <p className="text-[10px] font-bold text-[#666] mt-1">Link only</p>}
                </td>
                <td className={tdCls}>
                  <SoldBar sold={s?.ticketsSold || 0} capacity={Number(e.capacity) || 0} />
                </td>
                <td className={`${tdCls} font-bold whitespace-nowrap`}>{show(s?.revenueUsd || 0)}</td>
                <td className={`${tdCls} text-right`}>
                  <div className="flex items-center justify-end">
                    <IconButton title="Sales & attendees" onClick={() => navigate(`/organizer/events/view/${encodeURIComponent(e.id)}`)}>
                      <Eye className="w-4 h-4" />
                    </IconButton>
                    <IconButton title="Edit event" onClick={() => navigate(`/organizer/events/edit/${encodeURIComponent(e.id)}`)}>
                      <Edit3 className="w-4 h-4" />
                    </IconButton>
                    {e.status === "published" && (
                      <IconButton title={e.visibility === "link" ? "View page (link only)" : "View public page"} href={`/events/${encodeURIComponent(e.id)}`}>
                        <ExternalLink className="w-4 h-4" />
                      </IconButton>
                    )}
                    {(e.status === "draft" || e.status === "pending") && (
                      <IconButton title="Preview the event page" href={`/events/${encodeURIComponent(e.id)}`}>
                        <Eye className="w-4 h-4" />
                      </IconButton>
                    )}
                    {canDelete(e) && (
                      <IconButton title="Delete event" danger onClick={() => remove(e)}>
                        <Trash2 className="w-4 h-4" />
                      </IconButton>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
          {shown.length === 0 && (
            <EmptyRow
              colSpan={5}
              title={eventsLoading ? "Loading your events…" : events.length ? "No events here" : "No events yet"}
              sub={events.length || eventsLoading ? undefined : "Create your first event — it goes on sale once our team approves it."}
              action={
                !events.length && !eventsLoading ? (
                  <button type="button" className={btnPrimary} onClick={() => navigate("/organizer/events/new")}>
                    <Plus className="w-4 h-4" /> Create event
                  </button>
                ) : undefined
              }
            />
          )}
        </DataTable>
        <TableFooter shown={shown.length} total={events.length} noun="events" />
      </div>
    </div>
  );
}

export function OrgEventDetail({ eventId }: { eventId: string }) {
  const { events, eventsLoading, report, reportLoading, navigate, notify, fail, reload, toolOrgId, actingAsAdmin, org, priv } = useOrg();
  const show = useMoney();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [refunding, setRefunding] = useState<OrganizerOrder | null>(null);
  const event = events.find((e) => e.id === eventId);
  const stats = report?.events.find((e) => e.id === eventId);
  const orders = useMemo(() => (report?.orders || []).filter((o) => o.eventId === eventId), [report, eventId]);
  /** Orders made on the event page (paid or covered by a code), for sales by source. */
  const sourceOrders = useMemo<SourceOrder[]>(
    () =>
      orders
        .filter((o) => o.source === "online" && o.status !== "cancelled" && (o.paymentStatus ?? (o.status === "paid" ? "paid" : "")) === "paid")
        .map((o) => ({ ref: o.ref || "", tickets: o.quantity, amount: Math.max(0, orderAmount(o) - (o.refundedLocal || 0)), currency: (o.currency || "USD").toUpperCase() })),
    [orders],
  );
  const shown = orders.filter((o) => {
    const n = q.trim().toLowerCase();
    return !n || [o.buyerName, o.buyerEmail, o.id, o.tierName].some((v) => String(v || "").toLowerCase().includes(n));
  });

  if (!event) {
    return (
      <div className="py-24 text-center">
        {eventsLoading ? (
          <Loader2 className="w-6 h-6 animate-spin mx-auto" />
        ) : (
          <EmptyState
            icon={CalendarPlus}
            title="Event not found"
            action={
              <button type="button" className={btnOutline} onClick={() => navigate("/organizer/events")}>
                Back to events
              </button>
            }
          />
        )}
      </div>
    );
  }

  const setStatus = async (status: "pending" | "draft", message: string) => {
    setBusy(true);
    try {
      await saveOrganizerEvent(event.id, { status, ...(status === "pending" ? { submittedAt: new Date().toISOString() } : {}) });
      if (status === "pending") notifyOrganizerEmail("event-submitted", { eventId: event.id });
      notify(message);
      await reload();
    } catch {
      fail("Couldn’t update the event. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Delete “${event.title}”? This can’t be undone.`)) return;
    try {
      await deleteOrganizerEvent(event.id);
      notify("Event deleted.");
      navigate("/organizer/events");
      await reload();
    } catch {
      fail("Couldn’t delete this event.");
    }
  };

  const publicUrl = `${window.location.origin}/events/${encodeURIComponent(event.id)}`;
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      notify("Event link copied.");
    } catch {
      fail("Couldn’t copy the link.");
    }
  };

  const makePublic = async () => {
    if (!window.confirm("Make this event public? It appears on Jazba Tickets and your followers get an email about it.")) return;
    setBusy(true);
    try {
      await setEventVisibility(event.id, "public");
      notify("Your event is public now.");
      await reload();
    } catch {
      fail("Couldn’t change who can find the event. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const resend = async (orderId: string) => {
    try {
      const r = await resendOrganizerTicket(orderId, "", toolOrgId);
      notify(`Ticket sent again to ${r.sentTo}.`);
    } catch (err: any) {
      fail(err?.message || "Couldn’t send the ticket.");
    }
  };

  const fileBase = String(event.title || "event").replace(/[^\w]+/g, "-").toLowerCase();
  // One row per ticket, for the door; and one row per order, for the books.
  const exportGuestList = () => downloadCsv(`${fileBase}-guest-list.csv`, guestListRows(orders));
  const exportOrders = () => downloadCsv(`${fileBase}-orders.csv`, orderRows(orders, false));
  const settlement = () =>
    buildSettlement({
      orders,
      feePercent: Number(priv?.feePercent ?? org.feePercent) || 0,
      organizerName: org.companyName || "",
      eventTitle: String(event.title || ""),
      eventDate: eventDateText(event),
      venue: [event.venue, event.city].filter(Boolean).join(", "),
    });
  const openStatement = () => {
    if (!printSettlement(settlement())) fail("Your browser blocked the new tab — allow pop-ups for this site and try again.");
  };
  const exportStatement = () => downloadCsv(`${fileBase}-settlement.csv`, settlementRows(settlement()));

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ label: "All events", onClick: () => navigate("/organizer/events") }}
        title={event.title}
        sub={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge map={ORG_EVENT_STATUS} value={event.status} />
            <span>
              {eventDateText(event)}
              {event.venue ? ` · ${[event.venue, event.city].filter(Boolean).join(", ")}` : ""}
            </span>
          </span>
        }
        actions={
          <>
            <CurrencyPicker />
            <button type="button" className={btnOutline} onClick={() => navigate(`/organizer/events/edit/${encodeURIComponent(event.id)}`)}>
              <Edit3 className="w-4 h-4" /> Edit
            </button>
            {(event.status === "draft" || event.status === "pending") && (
              <a href={`/events/${encodeURIComponent(event.id)}`} target="_blank" rel="noopener noreferrer" className={btnOutline}>
                <Eye className="w-4 h-4" /> Preview
              </a>
            )}
            {event.status === "draft" && (
              <button type="button" disabled={busy} className={btnPrimary} onClick={() => setStatus("pending", "Sent for review — we’ll email you when it’s live.")}>
                <Send className="w-4 h-4" /> Submit for review
              </button>
            )}
            {event.status === "pending" && (
              <button type="button" disabled={busy} className={btnOutline} onClick={() => setStatus("draft", "Moved back to drafts.")}>
                <Undo2 className="w-4 h-4" /> Withdraw from review
              </button>
            )}
            {actingAsAdmin && event.status !== "draft" && event.status !== "cancelled" && (
              <button type="button" className={btnOutline} onClick={() => navigate(`/organizer/issue?event=${encodeURIComponent(event.id)}`)}>
                <TicketPlus className="w-4 h-4" /> Issue tickets
              </button>
            )}
            {event.status === "published" && (
              <a href={`/events/${encodeURIComponent(event.id)}`} target="_blank" rel="noopener noreferrer" className={btnDark}>
                <ExternalLink className="w-4 h-4" /> View page
              </a>
            )}
          </>
        }
      />

      {event.status === "draft" && event.reviewNote && (
        <div className="bg-[#fff8c2] border border-[#e6d200] p-4 flex items-start gap-3 text-sm">
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <div>
            <p className="font-bold">Changes requested by the Jazba team</p>
            <p className="text-black/75 mt-0.5">{event.reviewNote}</p>
          </div>
        </div>
      )}
      {event.status === "pending" && (
        <div className="bg-white border border-[#e4e4e4] p-4 text-sm">
          <span className="font-bold">In review.</span> Our team checks every event before it goes on sale. We’ll email you as soon as it’s live.
          {event.visibility === "link" && " It will go on sale by link only, so you can test it before anyone else sees it."}
        </div>
      )}
      {event.status === "published" && event.visibility === "link" && (
        <div className="bg-[#fffbd6] border border-[#e6d200] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm">
          <div className="flex items-start gap-3">
            <Eye className="w-5 h-5 shrink-0" />
            <div>
              <p className="font-bold">On sale by link only</p>
              <p className="text-black/75 mt-0.5">
                Anyone with the link can book and door staff can scan, but the event isn’t listed on Jazba Tickets and your followers haven’t been told.
                Make a test purchase and rehearse scanning, then make it public.
              </p>
            </div>
          </div>
          <button type="button" disabled={busy} className={`${btnPrimary} !bg-black !text-white shrink-0`} onClick={makePublic}>
            Make public
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <StatTile
          dark
          label="Ticket sales so far"
          icon={Wallet}
          value={stats ? show(stats.revenueUsd) : reportLoading ? "…" : show(0)}
          sub={stats && stats.revenueUsd > 0 ? "Paid orders, before the Jazba fee" : "No sales yet"}
        />
        <StatTile
          label="Tickets sold"
          icon={Ticket}
          value={(stats?.ticketsSold || 0).toLocaleString()}
          sub={Number(event.capacity) > 0 ? `of ${Number(event.capacity).toLocaleString()} capacity` : undefined}
        />
        <StatTile label="Orders" icon={ShoppingBag} value={(stats?.orders || 0).toLocaleString()} />
        <StatTile label="Checked in" icon={UserCheck} value={(stats?.checkedIn || 0).toLocaleString()} sub={stats?.passes ? `of ${stats.passes} tickets` : "At the door, by the Jazba team"} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <Panel
          title="Tickets by type"
          sub={stats?.availability?.left != null ? `${stats.availability.left} left of ${stats.availability.capacity} in total` : "Sold, left and when sales close"}
          bodyClassName=""
        >
          {getAvailableTiers(event as EventItem).length ? (
            <ul className="divide-y divide-[#f2f2f2]">
              {getAvailableTiers(event as EventItem).map((t) => {
                const a = stats?.availability?.tiers[t.tier];
                const revenue = stats?.tiers.find((x) => x.name === t.name)?.revenueUsd || 0;
                const ended = a?.salesEnded;
                const soldOut = a?.left !== null && a?.left !== undefined && a.left <= 0;
                return (
                  <li key={t.tier} className="px-5 py-3 text-sm">
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-bold min-w-0 truncate">{t.name}</span>
                      <span className="font-bold shrink-0">{show(revenue)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-3 mt-1 text-[11px] text-[#8a8a8a]">
                      <span>
                        {a?.sold || 0} sold
                        {a?.capacity ? ` of ${a.capacity}` : ""}
                        {a?.left != null && !soldOut ? ` · ${a.left} left` : ""}
                        {t.salesEnd ? ` · sales end ${fmtDateTime(t.salesEnd)}` : ""}
                      </span>
                      {ended ? <Badge tone="neutral">Closed</Badge> : soldOut ? <Badge tone="negative">Sold out</Badge> : <Badge tone="positive">On sale</Badge>}
                    </div>
                    {a?.capacity ? (
                      <div className="h-1 bg-[#efefef] mt-2">
                        <div className="h-full bg-black" style={{ width: `${Math.min(100, Math.round(((a.sold || 0) / a.capacity) * 100))}%` }} />
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="px-5 py-8 text-sm text-[#8a8a8a]">{actingAsAdmin ? "No ticket types yet — add them in the editor." : "No ticket types yet — the Jazba team adds them before the event goes on sale."}</p>
          )}
          {(stats?.waitlist || 0) > 0 && (
            <button
              type="button"
              onClick={() => navigate("/organizer/waitlist")}
              className="w-full flex items-center justify-between gap-3 px-5 py-3 border-t border-[#f2f2f2] bg-[#fffbd6] text-sm font-bold cursor-pointer hover:bg-[#fff6a8]"
            >
              <span className="flex items-center gap-2">
                <BellRing className="w-4 h-4" /> {stats!.waitlist} on the waitlist
              </span>
              <span className="underline text-xs">Tell them</span>
            </button>
          )}
        </Panel>
        <Panel title="Share your event" className="xl:col-span-2">
          {event.status === "published" ? (
            <div className="space-y-3">
              <div className="flex gap-2">
                <input readOnly value={publicUrl} onFocus={(e) => e.currentTarget.select()} className="flex-1 min-w-0 bg-[#f7f7f7] px-3 py-2.5 text-xs font-medium outline-none" />
                <button type="button" className={btnDark} onClick={copyLink}>
                  <Copy className="w-3.5 h-3.5" /> Copy
                </button>
              </div>
              <p className="text-xs text-[#8a8a8a]">
                {event.visibility === "link"
                  ? "Link only: send it to the people you want to book. It isn’t listed on the site until you make the event public."
                  : "Post this link on your socials — buyers check out securely on Jazba Tickets."}
              </p>
            </div>
          ) : (
            <p className="text-sm text-[#8a8a8a]">Your event link appears here once the event is on sale.</p>
          )}
          {(canDelete(event) || event.status === "published") && (
            <div className="mt-5 pt-4 border-t border-[#f2f2f2] flex flex-wrap gap-2">
              {event.status === "published" && (
                <button
                  type="button"
                  disabled={busy}
                  className="text-xs font-bold text-[#7a2f2f] hover:bg-[#f7ecec] px-3 py-2 cursor-pointer"
                  onClick={() => {
                    if (window.confirm("Take this event off sale? It disappears from the site until our team publishes it again.")) {
                      void setStatus("draft", "Event taken off sale.");
                    }
                  }}
                >
                  Take off sale
                </button>
              )}
              {canDelete(event) && (
                <button type="button" className="text-xs font-bold text-[#7a2f2f] hover:bg-[#f7ecec] px-3 py-2 cursor-pointer flex items-center gap-1.5" onClick={remove}>
                  <Trash2 className="w-3.5 h-3.5" /> Delete event
                </button>
              )}
            </div>
          )}
        </Panel>
      </div>

      {event.status === "published" && (
        <section>
          <h2 className="font-display font-bold text-lg mb-3">Promote & track</h2>
          <EventInsights eventId={event.id} eventPath={eventPath(event as EventItem)} orders={sourceOrders} notify={notify} fail={fail} />
        </section>
      )}

      <div className="bg-white border border-[#e4e4e4]">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-[#f2f2f2]">
          <div>
            <h3 className="font-display font-bold text-sm">Orders & attendees</h3>
            <p className="text-[11px] text-[#8a8a8a] font-medium mt-0.5">Everyone who has a ticket for this event.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btnOutline} onClick={exportGuestList} disabled={!orders.length} title="One row per ticket, with check-in status">
              <Download className="w-3.5 h-3.5" /> Guest list (CSV)
            </button>
            <button type="button" className={btnOutline} onClick={exportOrders} disabled={!orders.length} title="One row per order">
              <Download className="w-3.5 h-3.5" /> Orders (CSV)
            </button>
            <button type="button" className={btnOutline} onClick={openStatement} title="Sales, refunds, Jazba fee and what’s due — to print or save as PDF">
              <FileText className="w-3.5 h-3.5" /> Settlement statement
            </button>
            <button type="button" className={btnOutline} onClick={exportStatement} title="The settlement statement as a spreadsheet">
              <Download className="w-3.5 h-3.5" /> Statement (CSV)
            </button>
          </div>
        </div>
        <Toolbar>
          <SearchInput value={q} onChange={setQ} placeholder="Search name, email, order…" />
        </Toolbar>
        <OrdersTable orders={shown} total={orders.length} loading={reportLoading} onResend={resend} onRefund={setRefunding} />
        <React.Fragment key={refunding?.id || "none"}>
          <RefundDrawer order={refunding} onClose={() => setRefunding(null)} />
        </React.Fragment>
      </div>
    </div>
  );
}

export function OrdersTable({
  orders, total, loading, showEvent = false, onResend, onRefund,
}: {
  orders: any[];
  total: number;
  loading: boolean;
  showEvent?: boolean;
  onResend?: (orderId: string) => void;
  /** Refund (or ask for a refund of) a paid card order. */
  onRefund?: (order: any) => void;
}) {
  const show = useMoney();
  const actions = !!(onResend || onRefund);
  return (
    <>
      <DataTable
        head={
          <>
            <th className={thCls}>Order</th>
            <th className={thCls}>Buyer</th>
            {showEvent && <th className={thCls}>Event</th>}
            <th className={thCls}>Tickets</th>
            <th className={thCls}>Paid</th>
            <th className={thCls}>Status</th>
            <th className={thCls}>Date</th>
            {actions && <th className={thCls}></th>}
          </>
        }
      >
        {orders.map((o) => (
          <tr key={o.id} className="hover:bg-[#fafafa]">
            <td className={`${tdCls} font-mono text-xs whitespace-nowrap`}>{o.id}</td>
            <td className={tdCls}>
              <p className="font-bold">{o.buyerName || "—"}</p>
              {o.buyerEmail && (
                <a href={`mailto:${o.buyerEmail}`} className="text-[11px] text-[#8a8a8a] hover:text-black">
                  {o.buyerEmail}
                </a>
              )}
            </td>
            {showEvent && <td className={`${tdCls} max-w-[220px] truncate`}>{o.eventTitle}</td>}
            <td className={`${tdCls} whitespace-nowrap`}>
              {o.quantity} × {o.tierName}
            </td>
            <td className={`${tdCls} font-bold whitespace-nowrap`}>
              {o.complimentary ? "Free" : show(o.amountUsd)}
              {(o.refundedUsd || 0) > 0 && <span className="block text-[11px] font-medium text-[#8a8a8a]">Refunded {show(o.refundedUsd || 0)}</span>}
            </td>
            <td className={tdCls}>
              {o.status === "paid" ? (
                <Badge tone="positive">
                  {o.complimentary ? "Free" : o.source === "door" ? `Door · ${o.doorPayment === "card" ? "card" : "cash"}` : o.source === "admin" || o.source === "organizer" ? "Issued" : "Paid"}
                </Badge>
              ) : (
                <Badge tone={o.status === "cancelled" || o.status === "failed" ? "negative" : "warning"}>{o.status}</Badge>
              )}
            </td>
            <td className={`${tdCls} whitespace-nowrap text-xs`}>{fmtDateTime(o.createdAt)}</td>
            {actions && (
              <td className={`${tdCls} text-right`}>
                <span className="inline-flex flex-col items-end gap-1">
                  {onResend && o.buyerEmail && o.status !== "cancelled" && (
                    <button type="button" className="text-[11px] font-bold underline cursor-pointer whitespace-nowrap" onClick={() => onResend(o.id)} title="Email the ticket again">
                      Resend ticket
                    </button>
                  )}
                  {onRefund && o.canRefund && (
                    <button type="button" className="text-[11px] font-bold underline cursor-pointer whitespace-nowrap text-[#7a2f2f]" onClick={() => onRefund(o)} title="Refund this order">
                      Refund
                    </button>
                  )}
                </span>
              </td>
            )}
          </tr>
        ))}
        {orders.length === 0 && (
          <EmptyRow colSpan={(showEvent ? 7 : 6) + (actions ? 1 : 0)} title={loading ? "Loading orders…" : total ? "No orders match" : "No orders yet"} sub={total || loading ? undefined : "Orders appear here as soon as tickets sell."} />
        )}
      </DataTable>
      <TableFooter shown={orders.length} total={total} noun="orders" />
    </>
  );
}
