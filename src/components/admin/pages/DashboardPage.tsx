import React, { useEffect, useState } from "react";
import { Building2, CalendarCheck, CheckCircle2, ChevronRight, Clock, FileEdit, Inbox, PlusCircle, ScanLine, Send } from "lucide-react";
import { countOpenRequests } from "../../../services/adminOrdersService";
import { useAdmin, byNewest } from "../AdminContext";
import SecurityRulesCard from "../SecurityRulesCard";
import { DateBlock, Panel, SoldBar, StatTile, btnOutline, btnPrimary, money, timeAgo } from "../ui";
import { OrderStatus } from "./OrdersPage";
import SalesChart from "./SalesChart";
import { eventPhase, plural, revenueIn, soldOf, ticketLimit, useEventStats } from "./eventStats";

const DAY = 86_400_000;

/** Home: what needs doing, what's coming up, and how sales are going. */
export default function DashboardPage() {
  const { data, allEvents, eventInfo, customerFor, tierName, amountLabel, navigate, openBooking, admin, currency, clients } = useAdmin();
  const { stats, statsFor } = useEventStats();
  const [openRequests, setOpenRequests] = useState(0);
  useEffect(() => {
    let live = true;
    countOpenRequests()
      .then((n) => live && setOpenRequests(n))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const events = allEvents.map((e) => ({ e, info: eventInfo(e.id) })).map((x) => ({ ...x, phase: eventPhase(x.e, x.info).id }));
  const upcoming = events.filter((x) => x.phase === "live").sort((a, b) => (a.info.timestamp ?? Infinity) - (b.info.timestamp ?? Infinity));
  const total = stats.reduce((s, e) => ({ sold: s.sold + soldOf(e.total), gross: s.gross + revenueIn(e.total.revenue, currency) }), { sold: 0, gross: 0 });
  const soon = upcoming.filter((x) => x.info.timestamp && x.info.timestamp < Date.now() + 7 * DAY);
  const review = events.filter((x) => x.phase === "review").length;
  const drafts = events.filter((x) => x.phase === "draft").length;
  const applications = data.organizers.filter((o) => o.status === "pending").length;
  const waiting = data.bookings.filter((b) => b.bookingStatus !== "cancelled" && (b.paymentStatus || "pending") === "pending").length;
  const recent = [...data.bookings].sort(byNewest).slice(0, 6);

  const todo: { icon: React.ElementType; title: string; note: string; to: string }[] = [
    ...soon.map((x) => ({ icon: ScanLine, title: `Get ready for ${x.e.title}`, note: `${x.info.date}${x.info.time ? `, ${x.info.time}` : ""}. Check the guest list and the scanner.`, to: `/admin/events/manage/${encodeURIComponent(x.e.id)}?tab=attendees` })),
    ...(review ? [{ icon: CalendarCheck, title: `Review ${plural(review, "event")}`, note: "Organisers are waiting to go on sale.", to: "/admin/events/review" }] : []),
    ...(applications ? [{ icon: Building2, title: `Review ${plural(applications, "organiser application")}`, note: "New organisers want to sell with you.", to: "/admin/organizers/applications" }] : []),
    ...(openRequests ? [{ icon: Inbox, title: `Answer ${plural(openRequests, "request")}`, note: "Organisers asked for a change, guest tickets or a refund.", to: "/admin/requests" }] : []),
    ...(waiting ? [{ icon: Clock, title: `Check ${plural(waiting, "unpaid order")}`, note: "These orders are still waiting for payment.", to: "/admin/orders?status=pending" }] : []),
    ...(drafts ? [{ icon: FileEdit, title: `Finish ${plural(drafts, "draft event")}`, note: "Drafts aren’t on the site yet.", to: "/admin/events?status=draft" }] : []),
  ];

  const link = "text-[13px] font-bold underline underline-offset-4 cursor-pointer shrink-0";

  return (
    <div className="space-y-6">
      <SecurityRulesCard />

      <div className="flex flex-col md:flex-row md:items-end justify-between gap-5">
        <h1 className="font-display font-bold text-[32px] sm:text-[44px] leading-[1.05]">Hello, {admin.name.split(" ")[0]}</h1>
        <div className="flex flex-wrap gap-3">
          <button type="button" className={`${btnOutline} h-12 px-5 !text-sm`} onClick={() => navigate("/admin/tickets/new")}>
            <Send className="w-4 h-4" /> Issue a ticket
          </button>
          <button type="button" className={`${btnPrimary} h-12 px-5 !text-sm`} onClick={() => navigate("/admin/events/new")}>
            <PlusCircle className="w-4 h-4" /> Create event
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        <Panel title="To do" bodyClassName="">
          {todo.length === 0 ? (
            <p className="flex items-center gap-3 px-5 py-8 text-[15px]"><CheckCircle2 className="w-5 h-5 text-[#3f7a26] shrink-0" /> You’re all caught up.</p>
          ) : (
            <ul className="divide-y divide-[#ececec]">
              {todo.map((t) => (
                <li key={t.title}>
                  <button type="button" onClick={() => navigate(t.to)} className="w-full flex items-center gap-4 px-5 py-4 text-left hover:bg-[#fafafa] cursor-pointer">
                    <span className="w-10 h-10 bg-[#ffed00] flex items-center justify-center shrink-0"><t.icon className="w-5 h-5" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-bold text-[15px]">{t.title}</span>
                      <span className="block text-[13px] text-[#555] mt-0.5">{t.note}</span>
                    </span>
                    <ChevronRight className="w-5 h-5 shrink-0" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Upcoming events" bodyClassName="" action={<button type="button" onClick={() => navigate("/admin/events")} className={link}>All events</button>}>
          {upcoming.length === 0 ? (
            <p className="px-5 py-8 text-[15px]">Nothing on sale right now.</p>
          ) : (
            <ul className="divide-y divide-[#ececec]">
              {upcoming.slice(0, 5).map(({ e, info }) => (
                <li key={e.id}>
                  <button type="button" onClick={() => navigate(`/admin/events/manage/${encodeURIComponent(e.id)}`)} className="w-full flex items-center gap-4 px-4 py-3.5 text-left hover:bg-[#fafafa] cursor-pointer text-sm">
                    <DateBlock timestamp={info.timestamp} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-bold text-[15px] line-clamp-2">{e.title}</span>
                      <span className="block text-[13px] text-[#555] truncate">{info.venue || "Venue to be announced"}</span>
                    </span>
                    <span className="shrink-0 w-24"><SoldBar sold={soldOf(statsFor(e.id).total)} limit={ticketLimit(e)} /><span className="block text-[13px] text-[#555] mt-0.5">sold</span></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatTile dark label="Gross sales" value={money(total.gross, currency)} sub="All time, paid orders" onClick={() => navigate("/admin/reports")} />
        <StatTile label="Tickets sold" value={total.sold.toLocaleString()} sub="Paid and free" onClick={() => navigate("/admin/reports")} />
        <StatTile label="Customers" value={clients.filter((c) => c.orders.length).length.toLocaleString()} sub={`${plural(data.users.length, "account")} on the site`} onClick={() => navigate("/admin/clients")} />
      </div>

      <SalesChart bookings={data.bookings} />

      <Panel title="Recent orders" bodyClassName="" action={<button type="button" onClick={() => navigate("/admin/orders")} className={link}>All orders</button>}>
        {recent.length === 0 ? (
          <p className="px-5 py-8 text-[15px]">No orders yet.</p>
        ) : (
          <ul className="divide-y divide-[#ececec]">
            {recent.map((b) => (
              <li key={b.id}>
                <button type="button" onClick={() => openBooking(b.id!)} className="w-full flex items-center gap-4 px-5 py-3.5 text-left text-sm hover:bg-[#fafafa] cursor-pointer">
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold truncate">{customerFor(b).name}</span>
                    <span className="block text-[13px] text-[#555] truncate">{b.quantity || 1} × {tierName(b)}, {eventInfo(b.eventId, b).title}</span>
                  </span>
                  <span className="hidden md:block text-[13px] text-[#555] whitespace-nowrap">{timeAgo(b.createdAt)}</span>
                  <span className="hidden sm:block"><OrderStatus b={b} /></span>
                  <span className="font-bold whitespace-nowrap">{amountLabel(b)}</span>
                  <ChevronRight className="w-4 h-4 shrink-0" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
