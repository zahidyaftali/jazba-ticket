import React from "react";
import { ArrowRight, BellRing, CalendarPlus, Check, CheckCircle2, ChevronRight, Eye, FileEdit, PlusCircle, ScanLine, TriangleAlert } from "lucide-react";
import type { EventItem } from "../../../types";
import { DateBlock, EmptyState, Panel, SoldBar, StatTile, btnOutline, btnPrimary, plural } from "../../admin/ui";
import { ticketLimit } from "../../admin/pages/EventPackages";
import SalesTrend from "../../admin/pages/SalesTrend";
import { useOrg } from "../OrganizerContext";
import { eventInfoOf, phaseOf, useMoney } from "../orgUi";
import { useSalePoints } from "../orgStats";
import { RecentOrders } from "./OrgManageEventPage";

const DAY = 86_400_000;
const NO_ORDERS: never[] = [];
const enc = encodeURIComponent;

/** Home: what needs doing, what's coming up, and how sales are going. */
export default function OrgDashboardPage() {
  const { org, me, events: all, eventsLoading, report, reportError, reportLoading, navigate, priv, currency } = useOrg();
  const show = useMoney();
  const orders = report?.orders || NO_ORDERS;
  const points = useSalePoints(orders);
  const t = report?.totals;
  const firstName = (org.contactName || me?.name || "").split(" ")[0];
  const statsFor = (id: string) => report?.events.find((e) => e.id === id);

  const events = all.map((e) => ({ e, info: eventInfoOf(e), phase: phaseOf(e).id }));
  const upcoming = events.filter((x) => x.phase === "live").sort((a, b) => (a.info.timestamp ?? Infinity) - (b.info.timestamp ?? Infinity) || 0);
  const soon = upcoming.filter((x) => x.info.timestamp && x.info.timestamp < Date.now() + 7 * DAY);
  const declined = events.filter((x) => x.phase === "draft" && x.e.reviewNote);
  const drafts = events.filter((x) => x.phase === "draft" && !x.e.reviewNote);
  const inReview = events.filter((x) => x.phase === "review").length;
  const linkOnly = upcoming.filter((x) => x.e.visibility === "link");
  const waiting = (report?.waitlist || []).filter((w) => w.status !== "notified").length;

  const todo: { icon: React.ElementType; title: string; note: string; to: string }[] = [
    ...declined.map((x) => ({ icon: TriangleAlert, title: `Changes needed: ${x.e.title}`, note: String(x.e.reviewNote), to: `/organizer/events/edit/${enc(x.e.id)}` })),
    ...soon.map((x) => ({ icon: ScanLine, title: `Get ready for ${x.e.title}`, note: `${[x.info.date, x.info.time].filter(Boolean).join(", ")}. Check the guest list and the scanner.`, to: `/organizer/events/view/${enc(x.e.id)}?tab=attendees` })),
    ...linkOnly.map((x) => ({ icon: Eye, title: `Make ${x.e.title} public`, note: "Only people with the link can find it now.", to: `/organizer/events/view/${enc(x.e.id)}` })),
    ...(waiting ? [{ icon: BellRing, title: "Answer the waitlist", note: `${waiting} ${waiting === 1 ? "person is" : "people are"} waiting for tickets.`, to: "/organizer/waitlist" }] : []),
    ...(drafts.length ? [{ icon: FileEdit, title: `Finish ${plural(drafts.length, "draft event")}`, note: "Send it for review to go on sale.", to: drafts.length === 1 ? `/organizer/events/edit/${enc(drafts[0].e.id)}` : "/organizer/events?status=draft" }] : []),
  ];
  const link = "text-[13px] font-bold underline underline-offset-4 cursor-pointer shrink-0";

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-5">
        <div className="min-w-0">
          <h1 className="font-display font-bold text-[32px] sm:text-[44px] leading-[1.05]">{firstName ? `Hello, ${firstName}` : "Hello"}</h1>
          <p className="text-[15px] text-[#555] mt-2">{org.companyName}</p>
        </div>
        <button type="button" className={`${btnPrimary} h-12 px-5 !text-sm self-start md:self-auto`} onClick={() => navigate("/organizer/events/new")}>
          <PlusCircle className="w-4 h-4" /> Create event
        </button>
      </div>

      {/* Once the events are in, so nothing done already shows as still to do. */}
      {!(eventsLoading && !all.length) && (
        <SetupChecklist
          steps={[
            { done: !!org.logoUrl && String(org.description || "").length > 20, label: "Add your logo and a short story", to: "/organizer/profile" },
            { done: all.length > 0, label: "Create your first event", to: "/organizer/events/new" },
            { done: all.some((e) => e.status === "published" || e.everPublished), label: "Get an event approved and on sale", to: "/organizer/events" },
            { done: !!priv?.payout?.accountName, label: "Add your payout details", to: "/organizer/payouts" },
            { done: false, optional: true, label: "Set up door scanning for your team", to: "/organizer/door-staff" },
          ]}
          onGo={navigate}
        />
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        <Panel title="To do" bodyClassName="">
          {todo.length === 0 ? (
            <p className="flex items-center gap-3 px-5 py-8 text-[15px]"><CheckCircle2 className="w-5 h-5 text-[#3f7a26] shrink-0" /> You’re all caught up.</p>
          ) : (
            <ul className="divide-y divide-[#ececec]">
              {todo.map((x) => (
                <li key={x.title + x.to}>
                  <button type="button" onClick={() => navigate(x.to)} className="w-full flex items-center gap-4 px-5 py-4 text-left hover:bg-[#fafafa] cursor-pointer">
                    <span className="w-10 h-10 bg-[#ffed00] flex items-center justify-center shrink-0"><x.icon className="w-5 h-5" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-bold text-[15px]">{x.title}</span>
                      <span className="block text-[13px] text-[#555] mt-0.5 line-clamp-2">{x.note}</span>
                    </span>
                    <ChevronRight className="w-5 h-5 shrink-0" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {inReview > 0 && <p className="px-5 py-4 border-t border-[#ececec] text-[13px] text-[#555]">{plural(inReview, "event")} with the Jazba team for review. We’ll email you.</p>}
        </Panel>

        <Panel title="Upcoming events" bodyClassName="" action={all.length > 0 ? <button type="button" onClick={() => navigate("/organizer/events")} className={link}>All events</button> : undefined}>
          {upcoming.length === 0 ? (
            all.length || eventsLoading ? (
              <p className="px-5 py-8 text-[15px]">{eventsLoading ? "Loading your events…" : "Nothing on sale right now."}</p>
            ) : (
              <div className="py-10 px-4">
                <EmptyState
                  icon={CalendarPlus}
                  title="Create your first event"
                  sub="Add the details and your tickets, then send it. Our team checks it and puts it on sale."
                  action={<button type="button" className={btnOutline} onClick={() => navigate("/organizer/events/new")}>Create event</button>}
                />
              </div>
            )
          ) : (
            <ul className="divide-y divide-[#ececec]">
              {upcoming.slice(0, 5).map(({ e, info }) => (
                <li key={e.id}>
                  <button type="button" onClick={() => navigate(`/organizer/events/view/${enc(e.id)}`)} className="w-full flex items-center gap-4 px-4 py-3.5 text-left hover:bg-[#fafafa] cursor-pointer text-sm">
                    <DateBlock timestamp={info.timestamp} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-bold text-[15px] line-clamp-2">{e.title}</span>
                      <span className="block text-[13px] text-[#555] truncate">{info.venue || "No venue yet"}</span>
                    </span>
                    <span className="shrink-0 w-24"><SoldBar sold={statsFor(e.id)?.ticketsSold || 0} limit={ticketLimit(e as EventItem)} /><span className="block text-[13px] text-[#555] mt-0.5">sold</span></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {reportError && <p className="text-sm font-bold text-[#7a2f2f] bg-[#f7ecec] px-4 py-3">{reportError}</p>}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatTile dark label="Ticket sales" value={t ? show(t.revenueUsd) : reportLoading ? "…" : "—"} sub="Paid orders, before the Jazba fee" onClick={() => navigate("/organizer/payouts")} />
        <StatTile label="Tickets sold" value={t ? t.ticketsSold.toLocaleString() : reportLoading ? "…" : "—"} sub={t ? `${t.checkedIn.toLocaleString()} checked in` : undefined} onClick={() => navigate("/organizer/reports")} />
        <StatTile label="Followers" value={t ? t.followers.toLocaleString() : reportLoading ? "…" : "—"} sub="People following your page" />
      </div>

      <SalesTrend points={points} currency={currency} note="Paid and free orders, less refunds." />

      <Panel title="Recent orders" bodyClassName="" action={orders.length > 0 ? <button type="button" onClick={() => navigate("/organizer/orders")} className={link}>All orders</button> : undefined}>
        <RecentOrders orders={orders.slice(0, 6)} loading={reportLoading && !report} showEvent onOpen={() => navigate("/organizer/orders")} />
      </Panel>

      <p className="text-[13px] text-[#555]">
        Buyers pay Jazba Tickets securely, and we settle your earnings after the event.{" "}
        <button type="button" className="font-bold text-black underline underline-offset-4 cursor-pointer" onClick={() => navigate("/organizer/payouts")}>See your payouts</button>
      </p>
    </div>
  );
}

/** "Get set up" — the few things a new organiser needs, ticked off as they go.
 *  Hidden once the required steps are done. */
function SetupChecklist({
  steps,
  onGo,
}: {
  steps: { done: boolean; label: string; to: string; optional?: boolean }[];
  onGo: (to: string) => void;
}) {
  const required = steps.filter((s) => !s.optional);
  const doneCount = required.filter((s) => s.done).length;
  if (doneCount === required.length) return null;
  const pct = Math.round((doneCount / required.length) * 100);
  return (
    <section className="bg-white border border-black">
      <div className="px-5 py-4 border-b border-[#f2f2f2] flex items-center justify-between gap-4">
        <div>
          <h3 className="font-display font-bold text-sm">Get set up</h3>
          <p className="text-[11px] text-[#8a8a8a] font-medium mt-0.5">
            {doneCount} of {required.length} done — most organisers finish in under 15 minutes.
          </p>
        </div>
        <div className="w-28 h-1.5 bg-[#efefef] shrink-0">
          <div className="h-full bg-black transition-all duration-700" style={{ width: `${pct}%` }} />
        </div>
      </div>
      <ul className="divide-y divide-[#f2f2f2]">
        {steps.map((step) => (
          <li key={step.label}>
            <button
              type="button"
              onClick={() => onGo(step.to)}
              className="w-full flex items-center gap-3 px-5 py-3 text-left text-sm hover:bg-[#fafafa] cursor-pointer"
            >
              <span className={`w-6 h-6 flex items-center justify-center shrink-0 ${step.done ? "bg-black text-[#ffed00]" : "border border-[#c4c4c4]"}`}>
                {step.done && <Check className="w-3.5 h-3.5" />}
              </span>
              <span className={`flex-1 ${step.done ? "text-[#8a8a8a] line-through" : "font-bold"}`}>
                {step.label}
                {step.optional && <span className="text-[11px] font-medium text-[#8a8a8a] no-underline ml-2">(optional)</span>}
              </span>
              {!step.done && <ArrowRight className="w-4 h-4 shrink-0" />}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
