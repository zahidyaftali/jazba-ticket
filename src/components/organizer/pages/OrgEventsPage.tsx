import React, { useMemo, useState } from "react";
import { CalendarDays, Edit3, ExternalLink, EyeOff, LayoutDashboard, Link2, List, Loader2, PlusCircle, TicketPlus, Trash2, Undo2 } from "lucide-react";
import { eventPath, type EventItem } from "../../../types";
import {
  ActionMenu, Badge, BoxSearch, BoxSelect, DataTable, DateBlock, EmptyRow, PageHeader, Pagination, SoldBar, btnOutline, btnPrimary, tdCls, thCls, usePaged,
} from "../../admin/ui";
import EventCalendar from "../../admin/pages/EventCalendar";
import { ticketLimit } from "../../admin/pages/EventPackages";
import { useOrg } from "../OrganizerContext";
import { canDelete, canEdit, eventInfoOf, phaseOf, useMoney, type OrgPhase } from "../orgUi";
import { useEventActions } from "../useEventActions";

type Filter = OrgPhase | "all";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "live", label: "Upcoming" },
  { id: "review", label: "In review" },
  { id: "draft", label: "Drafts" },
  { id: "past", label: "Past" },
  { id: "cancelled", label: "Cancelled" },
  { id: "all", label: "All events" },
];
const enc = encodeURIComponent;

/** The organiser's events: a list or a calendar, one status filter and one ⋮
 *  menu a row, holding only what an organiser may do. */
export default function OrgEventsPage() {
  const { events, eventsLoading, report, reportLoading, navigate } = useOrg();
  const show = useMoney();
  const act = useEventActions();
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"list" | "calendar">("list");
  const [picked, setPicked] = useState<Filter | null>(() => FILTERS.find((f) => f.id === new URLSearchParams(window.location.search).get("status"))?.id ?? null);

  const rows = useMemo(
    () =>
      events
        .map((e) => ({ e, info: eventInfoOf(e), phase: phaseOf(e), stats: report?.events.find((x) => x.id === e.id) }))
        // On sale: soonest first. Everything else: newest first.
        .sort((a, b) => {
          const live = (r: { phase: { id: string } }) => (r.phase.id === "live" ? 0 : 1);
          if (live(a) !== live(b)) return live(a) - live(b);
          return live(a) === 0 ? (a.info.timestamp ?? Infinity) - (b.info.timestamp ?? Infinity) || 0 : (b.info.timestamp ?? Infinity) - (a.info.timestamp ?? Infinity) || 0;
        }),
    [events, report],
  );
  const count = (f: Filter) => rows.filter((r) => f === "all" || r.phase.id === f).length;
  const filter: Filter = picked ?? (count("live") ? "live" : "all");
  const q = query.trim().toLowerCase();
  const filtered = rows.filter(({ e, info, phase }) => (filter === "all" || phase.id === filter) && (!q || [e.title, info.venue, info.date].some((v) => String(v || "").toLowerCase().includes(q))));
  const paged = usePaged(filtered, [q, filter]);
  const manage = (e: any) => navigate(`/organizer/events/view/${enc(e.id)}`);

  const actions = ({ e, phase }: (typeof rows)[number]) => [
    { label: "Manage event", icon: LayoutDashboard, onClick: () => manage(e) },
    canEdit(e) && { label: "Edit", icon: Edit3, onClick: () => navigate(`/organizer/events/edit/${enc(e.id)}`) },
    { label: phase.id === "live" || phase.id === "past" ? "View" : "Preview", icon: ExternalLink, href: eventPath(e as EventItem) },
    phase.id === "live" && { label: "Copy link", icon: Link2, onClick: () => void act.copyLink(e) },
    phase.id === "live" && { label: "Guest tickets", icon: TicketPlus, onClick: () => navigate(`/organizer/issue?event=${enc(e.id)}`) },
    phase.id === "review" && { label: "Withdraw from review", icon: Undo2, onClick: () => void act.withdraw(e) },
    e.status === "published" && { label: "Take off sale", icon: EyeOff, danger: true, onClick: () => act.takeOffSale(e) },
    canDelete(e) && { label: "Delete", icon: Trash2, danger: true, onClick: () => void act.remove(e) },
  ];
  const seg = (on: boolean) => `h-14 px-4 sm:px-5 inline-flex items-center gap-2 text-sm font-bold cursor-pointer ${on ? "bg-black text-white" : "bg-white text-black hover:bg-[#f2f2f2]"}`;

  return (
    <div>
      <PageHeader title="Events" />
      <div className="flex flex-wrap items-center gap-3 mb-6">
        <BoxSearch value={query} onChange={setQuery} placeholder="Search events" className="w-full sm:w-72" />
        <div className="flex border border-black" role="group" aria-label="How to show events">
          <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")} className={seg(view === "list")}><List className="w-4 h-4" /> List</button>
          <button type="button" aria-pressed={view === "calendar"} onClick={() => setView("calendar")} className={seg(view === "calendar")}><CalendarDays className="w-4 h-4" /> Calendar</button>
        </div>
        <BoxSelect label="Show" value={filter} onChange={setPicked} options={FILTERS.map((f) => ({ id: f.id, label: `${f.label} (${count(f.id)})` }))} className="w-48 grow sm:grow-0" />
        <button type="button" onClick={() => navigate("/organizer/events/new")} className={`${btnPrimary} h-14 px-7 !text-[15px] w-full sm:w-auto sm:ml-auto`}>
          <PlusCircle className="w-5 h-5" /> Create event
        </button>
      </div>

      {view === "calendar" ? (
        <EventCalendar rows={filtered} onOpen={manage} />
      ) : (
        <div className="bg-white border border-[#e4e4e4]">
          <DataTable
            head={
              <>
                <th className={`${thCls} !pl-5`}>Event</th>
                <th className={`${thCls} hidden sm:table-cell`}>Sold</th>
                <th className={`${thCls} hidden md:table-cell`}>Sales</th>
                <th className={`${thCls} hidden md:table-cell`}>Status</th>
                <th className={thCls}><span className="sr-only">Actions</span></th>
              </>
            }
          >
            {paged.items.map((row) => {
              const { e, info, phase, stats } = row;
              const sold = stats?.ticketsSold || 0;
              const limit = ticketLimit(e as EventItem);
              const label = phase.id === "live" && limit > 0 && sold >= limit ? "Sold out" : phase.label;
              const sales = reportLoading && !stats ? "…" : show(stats?.revenueUsd || 0);
              return (
                <tr key={e.id} className="hover:bg-[#fafafa]">
                  <td className={`${tdCls} !pl-3 sm:!pl-5`}>
                    <div className="flex items-center gap-3 sm:gap-4">
                      <DateBlock timestamp={info.timestamp} />
                      {info.image ? <img src={info.image} alt="" referrerPolicy="no-referrer" className="hidden sm:block w-[72px] h-[72px] object-cover shrink-0 bg-[#f2f2f2]" /> : <span className="hidden sm:block w-[72px] h-[72px] shrink-0 bg-[#f2f2f2]" />}
                      <div className="min-w-0">
                        <button type="button" onClick={() => manage(e)} className="font-bold text-[15px] leading-snug text-left hover:underline underline-offset-4 cursor-pointer line-clamp-2">{e.title}</button>
                        <span className="block text-[13px] text-[#555] mt-0.5">{info.venue || "No venue yet"}</span>
                        <span className="block text-[13px] text-[#555]">{[info.date, info.time].filter(Boolean).join(", ")}</span>
                        <span className="md:hidden flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 text-[13px]">
                          <Badge tone={phase.tone}>{label}</Badge>
                          <span className="sm:hidden">{sold}{limit ? ` / ${limit}` : ""} sold</span>
                          {(stats?.revenueUsd || 0) > 0 && <span className="font-bold">{sales}</span>}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td className={`${tdCls} hidden sm:table-cell`}><SoldBar sold={sold} limit={limit} /></td>
                  <td className={`${tdCls} hidden md:table-cell whitespace-nowrap`}>{sales}</td>
                  <td className={`${tdCls} hidden md:table-cell`}>
                    <Badge tone={phase.tone}>{label}</Badge>
                    {e.visibility === "link" && <span className="block text-xs text-[#555] mt-1">Link only</span>}
                  </td>
                  <td className={`${tdCls} text-right !pl-0 w-12`}>
                    {act.working === e.id ? <Loader2 className="w-5 h-5 animate-spin inline mx-2.5" /> : <ActionMenu label={`Actions for ${e.title}`} items={actions(row)} />}
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <EmptyRow
                colSpan={5}
                title={eventsLoading ? "Loading your events…" : q ? `No events match “${query.trim()}”` : filter === "all" ? "No events yet" : `Nothing under “${FILTERS.find((f) => f.id === filter)!.label}”`}
                sub={eventsLoading ? undefined : events.length ? (filter !== "all" ? "Choose “All events” to see the rest." : undefined) : "Create your first event. It goes on sale once our team approves it."}
                action={
                  eventsLoading ? undefined : (
                    <button type="button" onClick={() => (filter === "all" && !q ? navigate("/organizer/events/new") : (setPicked("all"), setQuery("")))} className={btnOutline}>
                      {filter === "all" && !q ? "Create event" : "Show all events"}
                    </button>
                  )
                }
              />
            )}
          </DataTable>
          <Pagination paged={paged} total={rows.length} noun="events" />
        </div>
      )}
    </div>
  );
}
