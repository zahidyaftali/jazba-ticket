import React, { useMemo, useState } from "react";
import {
  CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Download, Edit3, ExternalLink, History, LayoutDashboard, Link2, List, Loader2, PlusCircle, Send, Trash2, X,
} from "lucide-react";
import { createEvent, deleteEvent, purgeCollection, updateEvent } from "../../../services/backendService";
import { reviewEvent } from "../../../services/organizerService";
import { fetchSeating, saveSeating } from "../../../services/seatingService";
import { SEED_PAST_EVENTS } from "../../../seedPastEvents";
import { eventPath } from "../../../types";
import { auth } from "../../../firebase";
import { useAdmin, type AdminEvent, type EventInfo } from "../AdminContext";
import {
  ActionMenu, Badge, BoxSearch, BoxSelect, DataTable, DateBlock, EmptyRow, PageHeader, Pagination, SoldBar, btnDark, btnOutline, btnPrimary, downloadCsv, money, selectCls, tdCls, thCls, usePaged,
} from "../ui";
import { eventPhase, revenueIn, soldOf, ticketLimit, useEventStats, type EventPhase, type EventStats } from "./eventStats";
import { eventUrl } from "./EventLinkBar";

type Filter = EventPhase | "all";
const FILTERS: { id: Filter; label: string }[] = [
  { id: "live", label: "Upcoming" },
  { id: "review", label: "In review" },
  { id: "draft", label: "Drafts" },
  { id: "past", label: "Past" },
  { id: "cancelled", label: "Cancelled" },
  { id: "all", label: "All events" },
];

interface Row {
  e: AdminEvent;
  info: EventInfo;
  phase: ReturnType<typeof eventPhase>;
  stats: EventStats;
}

const enc = encodeURIComponent;

/** Every event: a list or a calendar, one status filter and one ⋮ menu a row. */
export default function EventsListPage() {
  const { data, allEvents, eventInfo, navigate, notify, fail, reload, wpLoading, route, currency, can } = useAdmin();
  const { statsFor } = useEventStats();
  // Only people who may see orders see sales; the numbers would read 0 otherwise.
  const seesSales = can("tickets");
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"list" | "calendar">("list");
  const [picked, setPicked] = useState<Filter | null>(
    route.sub === "review" || route.query.get("status") === "pending" ? "review" : (FILTERS.find((f) => f.id === route.query.get("status"))?.id ?? null),
  );
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState("");
  const [working, setWorking] = useState("");

  const rows = useMemo<Row[]>(
    () =>
      allEvents
        .map((e) => {
          const info = eventInfo(e.id);
          return { e, info, phase: eventPhase(e, info), stats: statsFor(e.id) };
        })
        // Coming up: soonest first. Everything else: newest first.
        .sort((a, b) => {
          const live = (r: Row) => (r.phase.id === "live" ? 0 : 1);
          if (live(a) !== live(b)) return live(a) - live(b);
          return live(a) === 0 ? (a.info.timestamp ?? Infinity) - (b.info.timestamp ?? Infinity) : (b.info.timestamp ?? 0) - (a.info.timestamp ?? 0);
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allEvents, eventInfo, data.bookings, data.tickets],
  );
  const count = (f: Filter) => rows.filter((r) => f === "all" || r.phase.id === f).length;
  const filter: Filter = picked ?? (count("live") ? "live" : "all");
  const q = query.trim().toLowerCase();
  const filtered = rows.filter(
    ({ e, info, phase }) =>
      (filter === "all" || phase.id === filter) && (!q || [e.title, info.venue, info.date, e.category, e.organizerName].some((v) => (v || "").toLowerCase().includes(q))),
  );
  const paged = usePaged(filtered, [q, filter]);
  const organizerOf = (e: AdminEvent) => data.organizers.find((o) => o.status && o.userId === e.organizerId);

  const run = async (id: string, job: () => Promise<void>, problem: string) => {
    setWorking(id);
    try {
      await job();
      await reload();
    } catch (err) {
      console.error(err);
      fail(problem);
    } finally {
      setWorking("");
    }
  };

  const review = (evt: AdminEvent, decision: "publish" | "decline") => {
    let note = "";
    if (decision === "decline") {
      const typed = window.prompt(`What should the organiser change before “${evt.title}” can go on sale? (They’ll get this by email.)`);
      if (typed === null) return;
      note = typed.trim();
    } else if (
      !window.confirm(
        evt.visibility === "link"
          ? `Publish “${evt.title}” by link only? Anyone with the link can book; it isn’t listed on the site and followers aren’t told until it’s made public. The organiser gets an email.`
          : `Publish “${evt.title}”? It goes on sale straight away and the organiser gets an email.`,
      )
    )
      return;
    void run(
      evt.id,
      async () => {
        await reviewEvent(evt.id, decision, note);
        notify(decision === "publish" ? "Event published. The organiser has been emailed." : "Sent back to the organiser with your note.");
      },
      "Couldn’t update the event.",
    );
  };

  const remove = (evt: AdminEvent) => {
    const sold = statsFor(evt.id).total.tickets;
    if (!window.confirm(`Delete “${evt.title}”? This can’t be undone.${sold ? `\n\n${sold} ticket${sold === 1 ? " has" : "s have"} been sold or given for it. The orders stay, but its page is removed.` : ""}`)) return;
    void run(
      evt.id,
      async () => {
        await deleteEvent(evt.id);
        notify("Event deleted.");
      },
      "Couldn’t delete the event.",
    );
  };

  const duplicate = (evt: AdminEvent) =>
    void run(
      evt.id,
      async () => {
        // Seat selection is switched on by the server, with the layout.
        const { id: _id, source: _s, slug: _slug, location: _l, time: _t, savedStatus: _ss, seating, ...rest } = evt as any;
        const copy = await createEvent({ ...rest, title: `${evt.title} (copy)`, status: "draft", organizerId: auth.currentUser?.uid || "admin" });
        if (seating) {
          try {
            const { map } = await fetchSeating(evt.id);
            await saveSeating(copy.id, { map: { ...map, holds: [] }, enabled: true, revision: 0 });
          } catch {
            fail("Event duplicated as a draft, but its seating layout couldn’t be copied. Add it under Seating.");
            return;
          }
        }
        notify("Event duplicated. The copy is under Drafts.");
      },
      "Couldn’t duplicate the event.",
    );

  const copyLink = async (evt: AdminEvent) => {
    try {
      await navigator.clipboard.writeText(eventUrl(evt));
      notify("Event link copied.");
    } catch {
      fail("Couldn’t copy the link.");
    }
  };

  const applyBulk = async () => {
    const ids = [...selected];
    if (!bulk || !ids.length) return;
    if (!window.confirm(bulk === "delete" ? `Delete ${ids.length} event(s)? This can’t be undone.` : `Change ${ids.length} event(s) to “${bulk}”?`)) return;
    setWorking("bulk");
    let failed = 0;
    for (const id of ids) {
      try {
        if (bulk === "delete") await deleteEvent(id);
        else await updateEvent(id, { status: bulk, ...(bulk === "published" ? { everPublished: true } : {}) });
      } catch {
        failed++;
      }
    }
    setWorking("");
    setSelected(new Set());
    setBulk("");
    setSelecting(false);
    if (failed) fail(`${failed} event(s) could not be updated.`);
    else notify(bulk === "delete" ? `${ids.length} event(s) deleted.` : `${ids.length} event(s) updated.`);
    reload();
  };

  // The organiser's real past events; ones whose title is already here are skipped.
  const importPast = async () => {
    if (!window.confirm(`Import ${SEED_PAST_EVENTS.length} past events from the Jazba Entertainment Eventbrite profile? Events with the same title are skipped.`)) return;
    setWorking("import");
    const titles = new Set(data.events.map((e) => (e.title || "").trim().toLowerCase()));
    let added = 0;
    let skipped = 0;
    let failed = 0;
    for (const seed of SEED_PAST_EVENTS) {
      if (titles.has(seed.title.trim().toLowerCase())) {
        skipped++;
        continue;
      }
      try {
        await createEvent({
          ...seed,
          image: seed.bannerImage,
          tierPrices: { general: seed.price },
          highlights: [],
          gallery: [],
          agenda: [],
          lineup: [],
          faqs: [],
          venueInfo: { mapUrl: `${seed.venue}, ${seed.city}`, transport: [], parking: [] },
          organizerName: "Jazba Entertainment Ltd.",
          organizerBio: "",
          organizerImage: "",
          organizerId: auth.currentUser?.uid || "admin",
          status: "completed",
        });
        added++;
      } catch (err) {
        console.error(`Failed to import event ${seed.title}:`, err);
        failed++;
      }
    }
    setWorking("");
    if (failed) fail(`${failed} event(s) could not be imported. Try again.`);
    notify(`Past events: ${added} added, ${skipped} were already here.`);
    reload();
  };

  const deleteAll = async () => {
    const typed = window.prompt(`This permanently deletes ALL ${data.events.length} events, past and upcoming, and removes their pages from the site. It can’t be undone.\n\nType DELETE to go ahead.`);
    if (typed === null) return;
    if (typed.trim() !== "DELETE") return fail("Nothing was deleted: the word didn’t match.");
    setWorking("purge");
    try {
      notify(`Deleted ${await purgeCollection("events")} event(s).`);
    } catch (err) {
      console.error("Purge failed:", err);
      fail("Couldn’t delete the events.");
    } finally {
      setWorking("");
      reload();
    }
  };

  const exportCsv = () =>
    downloadCsv(`jazba-events-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Event", "Status", "Date", "Time", "Venue", "Category", "From", "Price from (USD)", "Tickets sold", "Tickets for sale", `Gross (${currency})`],
      ...filtered.map(({ e, info, phase, stats }) => [
        e.title, phase.label, info.date, info.time, info.venue, e.category, e.source === "wordpress" ? "jazbaentertainment.com" : "Jazba Tickets", e.price,
        seesSales ? soldOf(stats.total) : "", ticketLimit(e) || "", seesSales ? revenueIn(stats.total.revenue, currency).toFixed(2) : "",
      ]),
    ]);

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });

  const manage = (e: AdminEvent) => navigate(`/admin/events/manage/${enc(e.id)}`);
  const saved = (e: AdminEvent) => data.events.some((x) => x.id === e.id);
  const actions = ({ e, phase }: Row) => {
    const wp = e.source === "wordpress";
    return [
      { label: "Manage event", icon: LayoutDashboard, onClick: () => manage(e) },
      phase.id === "review" && { label: "Approve and publish", icon: Check, onClick: () => review(e, "publish") },
      phase.id === "review" && { label: "Send back with a note", icon: X, onClick: () => review(e, "decline") },
      wp
        ? { label: "Edit in WordPress", icon: Edit3, href: `https://jazbaentertainment.com/wp-admin/post.php?post=${enc(e.id.replace(/^wp-/, ""))}&action=edit` }
        : { label: "Edit", icon: Edit3, onClick: () => navigate(`/admin/events/edit/${enc(e.id)}`) },
      { label: phase.id === "live" || phase.id === "past" ? "View" : "Preview", icon: ExternalLink, href: eventPath(e) },
      { label: "Copy link", icon: Link2, onClick: () => void copyLink(e) },
      seesSales && phase.id !== "past" && { label: "Issue a ticket", icon: Send, onClick: () => navigate(`/admin/tickets/new?event=${enc(e.id)}`) },
      !wp && { label: "Duplicate", icon: Copy, onClick: () => duplicate(e) },
      !wp && saved(e) && { label: "Delete", icon: Trash2, danger: true, onClick: () => remove(e) },
    ];
  };

  const seg = (on: boolean) => `h-14 px-4 sm:px-5 inline-flex items-center gap-2 text-sm font-bold cursor-pointer ${on ? "bg-black text-white" : "bg-white text-black hover:bg-[#f2f2f2]"}`;
  const cols = 3 + (seesSales ? 2 : 0) + (selecting ? 1 : 0);

  return (
    <div>
      <PageHeader title="Events" />

      <div className="flex flex-wrap items-center gap-3 mb-6">
        <BoxSearch value={query} onChange={setQuery} placeholder="Search events" className="w-full sm:w-72" />
        <div className="flex border border-black" role="group" aria-label="How to show events">
          <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")} className={seg(view === "list")}>
            <List className="w-4 h-4" /> List
          </button>
          <button type="button" aria-pressed={view === "calendar"} onClick={() => setView("calendar")} className={seg(view === "calendar")}>
            <CalendarDays className="w-4 h-4" /> Calendar
          </button>
        </div>
        <BoxSelect label="Show" value={filter} onChange={setPicked} options={FILTERS.map((f) => ({ id: f.id, label: `${f.label} (${count(f.id)})` }))} className="w-48 grow sm:grow-0" />
        <button type="button" onClick={() => navigate("/admin/events/new")} className={`${btnPrimary} h-14 px-7 !text-[15px] w-full sm:w-auto sm:ml-auto`}>
          <PlusCircle className="w-5 h-5" /> Create event
        </button>
      </div>

      {selecting && view === "list" && (
        <div className="flex flex-wrap items-center gap-3 bg-[#fffbd1] border border-black border-b-0 px-4 py-3 text-sm">
          <span className="font-bold">{selected.size} selected</span>
          <select value={bulk} onChange={(e) => setBulk(e.target.value)} className={`${selectCls} !text-sm`} aria-label="What to do with them">
            <option value="">Choose what to do…</option>
            <option value="published">Publish</option>
            <option value="draft">Move to drafts</option>
            <option value="cancelled">Mark as cancelled</option>
            <option value="completed">Mark as ended</option>
            <option value="delete">Delete</option>
          </select>
          <button type="button" onClick={() => void applyBulk()} disabled={!bulk || !selected.size || !!working} className={btnDark}>
            {working === "bulk" && <Loader2 className="w-4 h-4 animate-spin" />} Apply
          </button>
          <button type="button" onClick={() => { setSelecting(false); setSelected(new Set()); }} className="ml-auto font-bold underline underline-offset-4 cursor-pointer">
            Done
          </button>
        </div>
      )}

      {view === "calendar" ? (
        <EventCalendar rows={filtered} onOpen={manage} />
      ) : (
        <div className="bg-white border border-[#e4e4e4]">
          <DataTable
            head={
              <>
                {selecting && <th className={`${thCls} w-10`} aria-label="Select" />}
                <th className={`${thCls} !pl-5`}>Event</th>
                {seesSales && <th className={`${thCls} hidden sm:table-cell`}>Sold</th>}
                {seesSales && <th className={`${thCls} hidden md:table-cell`}>Gross</th>}
                <th className={`${thCls} hidden md:table-cell`}>Status</th>
                <th className={thCls}>
                  <span className="sr-only">Actions</span>
                </th>
              </>
            }
          >
            {paged.items.map((row) => {
              const { e, info, phase, stats } = row;
              const sold = soldOf(stats.total);
              const limit = ticketLimit(e);
              const gross = revenueIn(stats.total.revenue, currency);
              const by = organizerOf(e);
              const label = phase.id === "live" && limit > 0 && sold >= limit ? "Sold out" : phase.label;
              const canPick = e.source === "site" && saved(e);
              return (
                <tr key={e.id} className={`hover:bg-[#fafafa] ${selected.has(e.id) ? "bg-[#fffde6]" : ""}`}>
                  {selecting && (
                    <td className={`${tdCls} !pr-0`}>
                      <input type="checkbox" className="w-5 h-5" disabled={!canPick} checked={selected.has(e.id)} onChange={() => toggle(e.id)} aria-label={`Select ${e.title}`} />
                    </td>
                  )}
                  <td className={`${tdCls} !pl-3 sm:!pl-5`}>
                    <div className="flex items-center gap-3 sm:gap-4">
                      <DateBlock timestamp={info.timestamp} />
                      <img src={info.image} alt="" className="hidden sm:block w-[72px] h-[72px] object-cover shrink-0 bg-[#f2f2f2]" />
                      <div className="min-w-0">
                        <button type="button" onClick={() => manage(e)} className="font-bold text-[15px] leading-snug text-left hover:underline underline-offset-4 cursor-pointer line-clamp-2">
                          {e.title}
                        </button>
                        <span className="block text-[13px] text-[#555] mt-0.5">{info.venue || "Venue to be announced"}</span>
                        <span className="block text-[13px] text-[#555]">{[info.date || "Date to be announced", /announced|tba/i.test(info.time) ? "" : info.time].filter(Boolean).join(", ")}</span>
                        {(by || e.source === "wordpress") && <span className="block text-xs text-[#6b6b6b] mt-0.5">{by ? `By ${by.companyName}` : "From jazbaentertainment.com"}</span>}
                        <span className="md:hidden flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 text-[13px]">
                          <Badge tone={phase.tone}>{label}</Badge>
                          {seesSales && <span className="sm:hidden">{sold}{limit ? ` / ${limit}` : ""} sold</span>}
                          {seesSales && gross > 0 && <span className="font-bold">{money(gross, currency)}</span>}
                        </span>
                      </div>
                    </div>
                  </td>
                  {seesSales && (
                    <td className={`${tdCls} hidden sm:table-cell`}>
                      <SoldBar sold={sold} limit={limit} />
                      {stats.total.unpaid > 0 && <span className="block text-xs text-[#7a4f0e] mt-1">{stats.total.unpaid} unpaid</span>}
                    </td>
                  )}
                  {seesSales && <td className={`${tdCls} hidden md:table-cell whitespace-nowrap`}>{money(gross, currency)}</td>}
                  <td className={`${tdCls} hidden md:table-cell`}>
                    <Badge tone={phase.tone}>{label}</Badge>
                    {e.visibility === "link" && <span className="block text-xs text-[#555] mt-1">Link only</span>}
                    {phase.id === "review" && (
                      <button type="button" onClick={() => review(e, "publish")} disabled={!!working} className={`${btnDark} !py-2 mt-2`}>
                        Approve
                      </button>
                    )}
                  </td>
                  <td className={`${tdCls} text-right !pl-0 w-12`}>
                    {working === e.id ? <Loader2 className="w-5 h-5 animate-spin inline mx-2.5" /> : <ActionMenu label={`Actions for ${e.title}`} items={actions(row)} />}
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && (
              <EmptyRow
                colSpan={cols}
                title={q ? `No events match “${query.trim()}”` : filter === "all" ? "No events yet" : `Nothing under “${FILTERS.find((f) => f.id === filter)!.label}”`}
                sub={filter !== "all" ? "Choose “All events” to see the rest." : undefined}
                action={
                  <button type="button" onClick={() => (filter === "all" && !q ? navigate("/admin/events/new") : (setPicked("all"), setQuery("")))} className={btnOutline}>
                    {filter === "all" && !q ? "Create event" : "Show all events"}
                  </button>
                }
              />
            )}
          </DataTable>
          <Pagination paged={paged} total={rows.length} noun="events" />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 mt-5 text-sm font-bold">
        <button type="button" onClick={exportCsv} className="inline-flex items-center gap-2 underline underline-offset-4 cursor-pointer">
          <Download className="w-4 h-4" /> Download as a spreadsheet
        </button>
        {view === "list" && !selecting && (
          <button type="button" onClick={() => setSelecting(true)} className="underline underline-offset-4 cursor-pointer">
            Select several
          </button>
        )}
        <ActionMenu
          label="More tools"
          className="inline-flex items-center gap-1.5 underline underline-offset-4 cursor-pointer"
          items={[
            { label: `Import past events (${SEED_PAST_EVENTS.length})`, icon: History, onClick: () => void importPast(), disabled: !!working },
            data.events.length > 0 && { label: "Delete all events…", icon: Trash2, danger: true, onClick: () => void deleteAll(), disabled: !!working },
          ]}
        >
          {working === "import" || working === "purge" ? <Loader2 className="w-4 h-4 animate-spin" /> : null} More tools <ChevronDown className="w-4 h-4" />
        </ActionMenu>
        {wpLoading && (
          <span className="text-[#6b6b6b] font-normal inline-flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading events from jazbaentertainment.com
          </span>
        )}
      </div>
    </div>
  );
}

// ── Calendar ───────────────────────────────────────────────────────────────

const dayOf = (ts: number) => new Date(ts).toDateString();

function EventCalendar({ rows, onOpen }: { rows: Row[]; onOpen: (e: AdminEvent) => void }) {
  const dated = rows.filter((r) => r.info.timestamp !== null);
  const [offset, setOffset] = useState(0);
  // Opens on this month, or on the month of the first event in the list.
  const now = new Date();
  const thisMonth = dated.some((r) => { const d = new Date(r.info.timestamp!); return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth(); });
  const base = thisMonth || !dated.length ? now : new Date(dated[0].info.timestamp!);
  const first = new Date(base.getFullYear(), base.getMonth() + offset, 1);
  const lead = (first.getDay() + 6) % 7; // weeks start on Monday
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const cells = Array.from({ length: Math.ceil((lead + last) / 7) * 7 }, (_, i) => new Date(first.getFullYear(), first.getMonth(), i - lead + 1));
  const month = dated
    .filter((r) => { const d = new Date(r.info.timestamp!); return d.getFullYear() === first.getFullYear() && d.getMonth() === first.getMonth(); })
    .sort((a, b) => a.info.timestamp! - b.info.timestamp!);
  const undated = rows.length - dated.length;
  const arrow = "w-11 h-11 inline-flex items-center justify-center border border-[#b5b5b5] hover:border-black cursor-pointer";

  return (
    <div className="bg-white border border-[#e4e4e4]">
      <div className="flex items-center gap-3 p-4 border-b border-[#e4e4e4]">
        <h2 className="font-display font-bold text-xl mr-auto" aria-live="polite">{first.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</h2>
        <button type="button" onClick={() => setOffset((now.getFullYear() - base.getFullYear()) * 12 + now.getMonth() - base.getMonth())} className={btnOutline}>Today</button>
        <button type="button" onClick={() => setOffset(offset - 1)} className={arrow} aria-label="Previous month"><ChevronLeft className="w-5 h-5" /></button>
        <button type="button" onClick={() => setOffset(offset + 1)} className={arrow} aria-label="Next month"><ChevronRight className="w-5 h-5" /></button>
      </div>
      <div className="hidden md:grid grid-cols-7">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
          <div key={d} className="px-3 py-2.5 text-[13px] font-bold text-[#444] bg-[#f7f7f7] border-b border-[#e4e4e4]">{d}</div>
        ))}
        {cells.map((d, i) => {
          const inMonth = d.getMonth() === first.getMonth();
          const today = d.toDateString() === now.toDateString();
          const items = dated.filter((r) => dayOf(r.info.timestamp!) === d.toDateString());
          return (
            <div key={d.toISOString()} className={`min-h-[112px] p-2 border-b border-[#ececec] ${i % 7 ? "border-l" : ""} ${inMonth ? "" : "bg-[#fafafa]"}`}>
              <span className={`inline-flex w-7 h-7 items-center justify-center text-[13px] ${today ? "bg-black text-[#ffed00] font-bold" : inMonth ? "text-black" : "text-[#767676]"}`}>{d.getDate()}</span>
              {items.map((r) => (
                <button key={r.e.id} type="button" onClick={() => onOpen(r.e)} title={r.e.title} className={`block w-full text-left px-2 py-1.5 mt-1 text-xs font-bold leading-snug cursor-pointer hover:underline ${r.phase.id === "live" ? "bg-[#ffed00]" : "bg-[#ececec]"}`}>
                  <span className="line-clamp-2">{r.e.title}</span>
                </button>
              ))}
            </div>
          );
        })}
      </div>
      <ul className="md:hidden divide-y divide-[#ececec]">
        {month.map((r) => (
          <li key={r.e.id}>
            <button type="button" onClick={() => onOpen(r.e)} className="w-full flex items-center gap-4 p-4 text-left cursor-pointer">
              <DateBlock timestamp={r.info.timestamp} />
              <span className="min-w-0">
                <span className="block font-bold text-[15px]">{r.e.title}</span>
                <span className="block text-[13px] text-[#555]">{r.info.venue}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {!month.length && <p className="p-6 text-center text-sm text-[#555]">No events this month.</p>}
      {undated > 0 && <p className="px-4 py-3 border-t border-[#e4e4e4] text-[13px] text-[#555]">{undated} event{undated === 1 ? " has" : "s have"} no date yet. See {undated === 1 ? "it" : "them"} in the list.</p>}
    </div>
  );
}
