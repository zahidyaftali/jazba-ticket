import React, { useEffect, useMemo, useState } from "react";
import { PlusCircle, Trash2, Edit3, Calendar, Loader2, ExternalLink, Copy, Send, Download, Globe, Check, X, Eye, Lock, TriangleAlert } from "lucide-react";
import { isSelfRegistered, notifyOrganizerEmail, reviewEvent } from "../../../services/organizerService";
import { SEED_LIVE_EVENTS } from "../../../seedLiveEvents";
import { createEvent, updateEvent, deleteEvent, purgeCollection } from "../../../services/backendService";
import { categories } from "../../../data";
import { SEED_PAST_EVENTS } from "../../../seedPastEvents";
import { AgendaEntry, LineupEntry, EventFaq, eventPath } from "../../../types";
import { auth } from "../../../firebase";
import { useAdmin, AdminEvent } from "../AdminContext";
import {
  DataTable,
  EditorHeader,
  EditorPanel,
  EmptyRow,
  EVENT_STATUS,
  Field,
  FilterTabs,
  IconButton,
  PageHeader,
  SearchInput,
  Switch,
  StatusBadge,
  Pagination,
  usePaged,
  Toolbar,
  addRowBtnCls,
  btnDark,
  btnOutline,
  btnPrimary,
  downloadCsv,
  fromUsd,
  inputCls,
  money,
  selectCls,
  tdCls,
  thCls,
} from "../ui";
import { ImageUrlField, MediaPickButton } from "../media/ImageField";
import {
  EventPackagesPanel,
  convertRows,
  packageRows,
  packagesError,
  packagesFromRows,
  priceCurrencyOf,
  savedPackages,
  type PackageRow,
} from "./EventPackages";
import { EventPromoCodesPanel } from "./EventPromoCodes";
import LayoutEditor from "../seating/LayoutEditor";
import { layoutIssues, useLayout } from "../seating/useLayout";
import { fetchSeating, saveSeating } from "../../../services/seatingService";

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const BLANK_EVENT_FORM = {
  title: "",
  description: "",
  category: "music",
  venue: "",
  city: "London",
  country: "United Kingdom",
  date: "20 Jul",
  year: "",
  fullDate: "",
  startTime: "19:30",
  endTime: "22:30",
  bannerImage: "https://images.unsplash.com/photo-1470225620780-dba8ba36b745?q=80&w=800&auto=crop",
  layoutImage: "",
  /** Tickets for sale in total; 0 = no overall limit (ticket types can still have their own). */
  capacity: 0,
  type: "upcoming" as "top" | "for-you" | "near-by" | "upcoming",
  status: "draft" as "draft" | "published" | "cancelled" | "completed",
  /** "link": on sale to people with the link, but not listed on the site. */
  visibility: "public" as "public" | "link",

  // ---- Event page content (each hides its section when left empty) ----
  highlightsText: "",
  agenda: [] as AgendaEntry[],
  lineup: [] as LineupEntry[],
  organizerName: "",
  organizerBio: "",
  organizerImage: "",
  mapUrl: "",
  transportText: "",
  parkingText: "",
  galleryText: "",
  faqs: [] as EventFaq[],
  /** Organiser account that runs this event in their portal ("" = Jazba admins). */
  managedBy: "",
  /** Other presenters shown beside the organiser, one name per line. */
  coPresentersText: "",
};
type EventForm = typeof BLANK_EVENT_FORM;

/** The steps of creating or editing an event. */
const STEPS = [
  { id: "page", label: "Event page" },
  { id: "tickets", label: "Tickets" },
  { id: "seating", label: "Seating" },
  { id: "publish", label: "Publish" },
] as const;
type Step = (typeof STEPS)[number]["id"];

const parseLines = (text: string) =>
  text
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);

/** "20 Jul" + "2026" → "2026-07-20" for the date picker ('' if unparseable). */
function isoFromForm(date: string, year: string): string {
  const m = (date || "").match(/(\d{1,2})\s+([A-Za-z]{3})/);
  if (!m) return "";
  const mo = MONTHS_SHORT.findIndex((x) => x.toLowerCase() === m[2].toLowerCase());
  if (mo < 0) return "";
  const y = /^\d{4}$/.test(year) ? year : String(new Date().getFullYear());
  return `${y}-${String(mo + 1).padStart(2, "0")}-${String(Number(m[1])).padStart(2, "0")}`;
}

export default function EventsPage() {
  const { route } = useAdmin();
  // Keyed so switching between "new" and an edit (or two edits) starts a fresh form.
  if (route.sub === "new" || route.sub === "edit") {
    return (
      <React.Fragment key={`${route.sub}:${route.id}`}>
        <EventEditor eventId={route.sub === "edit" ? route.id : undefined} />
      </React.Fragment>
    );
  }
  return (
    <React.Fragment key={route.sub}>
      <EventsList />
    </React.Fragment>
  );
}

// ── List ───────────────────────────────────────────────────────────────────

function EventsList() {
  const { data, allEvents, eventInfo, navigate, notify, fail, reload, wpLoading, route, bookingValue, currency, fmt } = useAdmin();
  const [source, setSource] = useState<"site" | "wordpress">(route.query.get("source") === "wordpress" ? "wordpress" : "site");
  const [status, setStatus] = useState<"all" | "pending" | "published" | "draft" | "cancelled" | "completed">(
    route.sub === "review" || route.query.get("status") === "pending" ? "pending" : "all",
  );
  const [reviewing, setReviewing] = useState<string | null>(null);
  // Who's behind an event an organiser created themselves.
  const organizerOf = (e: AdminEvent) => data.organizers.find((o) => o.status && o.userId === e.organizerId);

  const review = async (evt: AdminEvent, decision: "publish" | "decline") => {
    let note = "";
    if (decision === "decline") {
      const typed = window.prompt(`What should the organiser change before “${evt.title}” can go on sale? (They’ll get this by email.)`);
      if (typed === null) return;
      note = typed.trim();
    } else if (
      !window.confirm(
        (evt as any).visibility === "link"
          ? `Publish “${evt.title}” by link only? Anyone with the link can book; it isn’t listed on the site and followers aren’t told until it’s made public. The organiser gets an email.`
          : `Publish “${evt.title}”? It goes on sale straight away and the organiser gets an email.`,
      )
    ) {
      return;
    }
    setReviewing(evt.id);
    try {
      await reviewEvent(evt.id, decision, note);
      notify(decision === "publish" ? "Event published — the organiser has been emailed." : "Sent back to the organiser with your note.");
      await reload();
    } catch {
      fail("Couldn’t update the event.");
    } finally {
      setReviewing(null);
    }
  };
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState("");
  const [working, setWorking] = useState(false);
  const [importingEvents, setImportingEvents] = useState(false);
  const [purging, setPurging] = useState(false);

  const sales = useMemo(() => {
    const m = new Map<string, { sold: number; revenue: number }>();
    for (const b of data.bookings) {
      const cur = m.get(b.eventId) || { sold: 0, revenue: 0 };
      if (b.bookingStatus !== "cancelled") cur.sold += Number(b.quantity) || 1;
      if (b.paymentStatus === "paid") cur.revenue += bookingValue(b);
      m.set(b.eventId, cur);
    }
    return m;
  }, [data.bookings, bookingValue]);

  const siteEvents = allEvents.filter((e) => e.source === "site");
  const wpEvents = allEvents.filter((e) => e.source === "wordpress");
  const sorted = (list: AdminEvent[]) =>
    [...list].sort((a, b) => (eventInfo(b.id).timestamp ?? 0) - (eventInfo(a.id).timestamp ?? 0));

  const q = query.trim().toLowerCase();
  const matches = (e: AdminEvent) =>
    !q || [e.title, e.venue, e.city, e.location, e.category].some((v) => (v || "").toLowerCase().includes(q));
  const siteFiltered = sorted(siteEvents).filter((e) => (status === "all" || (e.status || "draft") === status) && matches(e));
  const wpFiltered = sorted(wpEvents).filter(matches);
  const sitePaged = usePaged(siteFiltered, [q, status]);
  const wpPaged = usePaged(wpFiltered, [q]);
  const count = (s: typeof status) => siteEvents.filter((e) => s === "all" || (e.status || "draft") === s).length;

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  const allSelected = sitePaged.items.length > 0 && sitePaged.items.every((e) => selected.has(e.id));

  const handleDelete = async (id: string) => {
    if (!window.confirm("Delete this event? This action cannot be undone.")) return;
    try {
      await deleteEvent(id);
      notify("Event deleted.");
      reload();
    } catch {
      fail("Failed to delete event listing.");
    }
  };

  const handleDuplicate = async (evt: AdminEvent) => {
    // Seat selection is switched on by the server, with the layout.
    const { id: _id, source: _s, slug: _slug, location: _l, time: _t, savedStatus: _ss, seating, ...rest } = evt as any;
    try {
      const copy = await createEvent({ ...rest, title: `${evt.title} (copy)`, status: "draft", organizerId: auth.currentUser?.uid || "admin" });
      let layoutCopied = true;
      if (seating) {
        try {
          const { map } = await fetchSeating(evt.id);
          await saveSeating(copy.id, { map: { ...map, holds: [] }, enabled: true, revision: 0 });
        } catch {
          layoutCopied = false;
        }
      }
      if (layoutCopied) notify("Event duplicated as a draft.");
      else fail("Event duplicated as a draft, but its seating layout couldn’t be copied. Add it under Seating.");
      reload();
    } catch {
      fail("Failed to duplicate the event.");
    }
  };

  const applyBulk = async () => {
    const ids = [...selected];
    if (!bulk || ids.length === 0) return;
    if (bulk === "delete" && !window.confirm(`Delete ${ids.length} event(s)? This cannot be undone.`)) return;
    setWorking(true);
    let failed = 0;
    for (const id of ids) {
      try {
        if (bulk === "delete") await deleteEvent(id);
        else await updateEvent(id, { status: bulk, ...(bulk === "published" ? { everPublished: true } : {}) });
      } catch {
        failed++;
      }
    }
    setWorking(false);
    setSelected(new Set());
    setBulk("");
    if (failed) fail(`${failed} event(s) could not be updated.`);
    else notify(bulk === "delete" ? `${ids.length} event(s) deleted.` : `${ids.length} event(s) updated.`);
    reload();
  };

  // One-click import of the organiser's real past events (scraped from
  // Eventbrite). Skips events whose title already exists.
  const handleImportPastEvents = async () => {
    if (
      !window.confirm(
        `Import ${SEED_PAST_EVENTS.length} past events from the Jazba Entertainment Eventbrite profile? Events with the same title are skipped.`,
      )
    )
      return;
    setImportingEvents(true);
    const existingTitles = new Set(data.events.map((e) => (e.title || "").trim().toLowerCase()));
    let added = 0;
    let skipped = 0;
    let failed = 0;
    for (const seed of SEED_PAST_EVENTS) {
      if (existingTitles.has(seed.title.trim().toLowerCase())) {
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
    setImportingEvents(false);
    if (failed > 0) fail(`${failed} event(s) failed to import — try again.`);
    notify(`Past events import finished: ${added} added, ${skipped} already existed.`);
    reload();
  };

  const handlePurge = async () => {
    if (!window.confirm("Delete ALL events? This permanently removes them from the database and cannot be undone.")) return;
    setPurging(true);
    try {
      const removed = await purgeCollection("events");
      notify(`Deleted ${removed} record(s).`);
    } catch (err) {
      console.error("Purge failed:", err);
      fail("Failed to delete — make sure you are signed in as an admin.");
    } finally {
      setPurging(false);
      reload();
    }
  };

  const exportCsv = () =>
    downloadCsv(`jazba-events-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Title", "Source", "Status", "Date", "Time", "Venue", "Category", "Base price (USD)", "Tickets sold", `Revenue (${currency})`],
      ...[...siteFiltered, ...wpFiltered].map((e) => {
        const i = eventInfo(e.id);
        const s = sales.get(e.id);
        return [e.title, e.source === "site" ? "Site" : "jazbaentertainment.com", e.source === "site" ? e.status || "draft" : "published", i.date, i.time, i.venue, e.category, e.price, s?.sold || 0, (s?.revenue || 0).toFixed(2)];
      }),
    ]);

  return (
    <div>
      <PageHeader
        title="Events"
        sub="Events created here, plus the shows published on jazbaentertainment.com."
        actions={
          <>
            {data.events.length > 0 && (
              <button type="button" onClick={handlePurge} disabled={purging} className={btnOutline} title="Remove every event from the database">
                <Trash2 className="w-4 h-4" />
                {purging ? "Deleting…" : `Delete all events (${data.events.length})`}
              </button>
            )}
            <button
              type="button"
              onClick={handleImportPastEvents}
              disabled={importingEvents}
              className={btnDark}
              title="Adds the organiser's real past events from the Jazba Entertainment Eventbrite profile"
            >
              {importingEvents ? <Loader2 className="w-4 h-4 animate-spin" /> : <Calendar className="w-4 h-4" />}
              {importingEvents ? "Importing…" : `Import past events (${SEED_PAST_EVENTS.length})`}
            </button>
            <button type="button" onClick={() => navigate("/admin/events/new")} className={btnPrimary}>
              <PlusCircle className="w-4 h-4" /> Create event
            </button>
          </>
        }
      />

      <div className="flex border-b border-[#e4e4e4] mb-5">
        {[
          { id: "site" as const, label: "Site events", count: siteEvents.length },
          { id: "wordpress" as const, label: "jazbaentertainment.com", count: wpEvents.length },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSource(t.id)}
            className={`relative px-4 py-3 text-sm font-bold cursor-pointer flex items-center gap-2 ${
              source === t.id ? "text-black" : "text-[#8a8a8a] hover:text-black"
            }`}
          >
            {t.id === "wordpress" && <Globe className="w-4 h-4" />}
            {t.label}
            <span className={`text-[10px] px-1.5 py-0.5 ${source === t.id ? "bg-black text-white" : "bg-[#e9e9e9] text-[#555]"}`}>
              {t.id === "wordpress" && wpLoading ? "…" : t.count}
            </span>
            {source === t.id && <span className="absolute left-0 right-0 -bottom-px h-[3px] bg-black" />}
          </button>
        ))}
      </div>

      {source === "site" ? (
        <div className="bg-white border border-[#e4e4e4]">
          <FilterTabs
            tabs={[
              { id: "all" as const, label: "All", count: count("all") },
              { id: "pending" as const, label: "In review", count: count("pending") },
              { id: "published" as const, label: "Published", count: count("published") },
              { id: "draft" as const, label: "Draft", count: count("draft") },
              { id: "cancelled" as const, label: "Cancelled", count: count("cancelled") },
              { id: "completed" as const, label: "Completed", count: count("completed") },
            ]}
            value={status}
            onChange={setStatus}
          />
          <Toolbar>
            <div className="flex items-center gap-2">
              <select value={bulk} onChange={(e) => setBulk(e.target.value)} className={selectCls} aria-label="Bulk actions">
                <option value="">Bulk actions</option>
                <option value="published">Publish</option>
                <option value="draft">Move to draft</option>
                <option value="cancelled">Mark cancelled</option>
                <option value="completed">Mark completed</option>
                <option value="delete">Delete</option>
              </select>
              <button type="button" onClick={applyBulk} disabled={!bulk || selected.size === 0 || working} className={`${btnOutline} py-1.5`}>
                {working ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Apply{selected.size ? ` (${selected.size})` : ""}
              </button>
            </div>
            <SearchInput value={query} onChange={setQuery} placeholder="Search title, venue, city…" />
            <button type="button" onClick={exportCsv} className="ml-auto text-xs font-bold flex items-center gap-1.5 hover:underline cursor-pointer">
              <Download className="w-3.5 h-3.5" /> Export CSV
            </button>
          </Toolbar>
          <DataTable
            head={
              <>
                <th className={`${thCls} w-10`}>
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={() => setSelected(allSelected ? new Set() : new Set(sitePaged.items.map((e) => e.id)))}
                    aria-label="Select all"
                  />
                </th>
                <th className={thCls}>Event</th>
                <th className={thCls}>Date</th>
                <th className={thCls}>Venue &amp; city</th>
                <th className={thCls}>Sold</th>
                <th className={thCls}>Revenue</th>
                <th className={thCls}>Status</th>
                <th className={`${thCls} text-right`}>Actions</th>
              </>
            }
          >
            {sitePaged.items.map((evt) => {
              const i = eventInfo(evt.id);
              const s = sales.get(evt.id);
              return (
                <tr key={evt.id} className={`hover:bg-[#fafafa] ${selected.has(evt.id) ? "bg-[#fffde6]" : ""}`}>
                  <td className={tdCls}>
                    <input type="checkbox" checked={selected.has(evt.id)} onChange={() => toggle(evt.id)} aria-label={`Select ${evt.title}`} />
                  </td>
                  <td className={tdCls}>
                    <div className="flex items-center gap-3 min-w-[240px]">
                      <img src={evt.image} alt="" className="w-14 h-10 object-cover shrink-0 bg-[#f2f2f2]" />
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => navigate(`/admin/events/edit/${encodeURIComponent(evt.id)}`)}
                          className="font-bold text-left hover:underline cursor-pointer line-clamp-2"
                        >
                          {evt.title}
                        </button>
                        <span className="block text-[11px] text-[#8a8a8a] capitalize">
                          {categories.find((c) => c.id === evt.category)?.name || evt.category} · from {fmt(evt.price)}
                        </span>
                        {organizerOf(evt) && (
                          <button
                            type="button"
                            onClick={() => navigate(`/admin/organizers/view/${encodeURIComponent(organizerOf(evt)!.id!)}`)}
                            className="block text-[11px] font-bold text-black hover:underline cursor-pointer"
                          >
                            by {organizerOf(evt)!.companyName}
                          </button>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className={`${tdCls} whitespace-nowrap`}>
                    <span className="font-bold">{i.date}</span>
                    {i.time && <span className="block text-[11px] text-[#8a8a8a]">{i.time}</span>}
                  </td>
                  <td className={tdCls}>
                    {evt.venue}, {evt.city}
                  </td>
                  <td className={`${tdCls} whitespace-nowrap`}>
                    <SoldLink id={evt.id} sold={s?.sold || 0} />
                    {evt.capacity ? <span className="text-[11px] text-[#8a8a8a]"> / {evt.capacity}</span> : null}
                  </td>
                  <td className={`${tdCls} font-bold whitespace-nowrap`}>{money(s?.revenue || 0, currency)}</td>
                  <td className={tdCls}>
                    <StatusBadge map={EVENT_STATUS} value={evt.status || "draft"} />
                    {(evt as any).visibility === "link" && <span className="block text-[10px] font-bold text-[#666] mt-1">Link only</span>}
                  </td>
                  <td className={`${tdCls} text-right`}>
                    <div className="flex items-center justify-end">
                      {evt.status === "pending" &&
                        (reviewing === evt.id ? (
                          <Loader2 className="w-4 h-4 animate-spin mx-2" />
                        ) : (
                          <>
                            <IconButton title="Approve & publish" onClick={() => review(evt, "publish")}>
                              <Check className="w-4 h-4 text-[#15803d]" />
                            </IconButton>
                            <IconButton title="Send back with a note" onClick={() => review(evt, "decline")} danger>
                              <X className="w-4 h-4" />
                            </IconButton>
                          </>
                        ))}
                      <IconButton title="Edit event" onClick={() => navigate(`/admin/events/edit/${encodeURIComponent(evt.id)}`)}>
                        <Edit3 className="w-4 h-4" />
                      </IconButton>
                      <IconButton title="Issue a ticket" onClick={() => navigate(`/admin/tickets/new?event=${encodeURIComponent(evt.id)}`)}>
                        <Send className="w-4 h-4" />
                      </IconButton>
                      <IconButton title="View on site" href={eventPath(evt)}>
                        <ExternalLink className="w-4 h-4" />
                      </IconButton>
                      <IconButton title="Duplicate" onClick={() => handleDuplicate(evt)}>
                        <Copy className="w-4 h-4" />
                      </IconButton>
                      <IconButton title="Delete event" onClick={() => handleDelete(evt.id)} danger>
                        <Trash2 className="w-4 h-4" />
                      </IconButton>
                    </div>
                  </td>
                </tr>
              );
            })}
            {siteFiltered.length === 0 && (
              <EmptyRow
                colSpan={8}
                title={siteEvents.length ? "No events match your filters" : "No events found."}
                action={
                  siteEvents.length ? undefined : (
                    <button type="button" onClick={() => navigate("/admin/events/new")} className={btnPrimary}>
                      <PlusCircle className="w-4 h-4" /> Create event
                    </button>
                  )
                }
              />
            )}
          </DataTable>
          <Pagination paged={sitePaged} total={siteEvents.length} noun="events" />
        </div>
      ) : (
        <div className="bg-white border border-[#e4e4e4]">
          <div className="px-4 py-3 border-b border-[#efefef] bg-[#fafafa] text-xs text-[#555]">
            These events are published on <span className="font-bold text-black">jazbaentertainment.com</span> and sold through the same
            checkout. Edit them in WordPress — changes show here within about 5 minutes.
          </div>
          <Toolbar>
            <SearchInput value={query} onChange={setQuery} placeholder="Search title or venue…" />
          </Toolbar>
          <DataTable
            head={
              <>
                <th className={thCls}>Event</th>
                <th className={thCls}>Date</th>
                <th className={thCls}>Venue</th>
                <th className={thCls}>Tickets</th>
                <th className={thCls}>Sold</th>
                <th className={thCls}>Revenue</th>
                <th className={`${thCls} text-right`}>Actions</th>
              </>
            }
          >
            {wpLoading && wpEvents.length === 0 && (
              <tr>
                <td colSpan={7} className="py-14 text-center text-xs font-bold text-[#8a8a8a]">
                  <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2" /> Loading events from jazbaentertainment.com…
                </td>
              </tr>
            )}
            {wpPaged.items.map((evt) => {
              const i = eventInfo(evt.id);
              const s = sales.get(evt.id);
              const wpId = evt.id.replace(/^wp-/, "");
              return (
                <tr key={evt.id} className="hover:bg-[#fafafa]">
                  <td className={tdCls}>
                    <div className="flex items-center gap-3 min-w-[240px]">
                      <img src={evt.image} alt="" className="w-14 h-10 object-cover shrink-0 bg-[#f2f2f2]" />
                      <span className="font-bold line-clamp-2">{evt.title}</span>
                    </div>
                  </td>
                  <td className={`${tdCls} whitespace-nowrap`}>
                    <span className="font-bold">{i.date}</span>
                    {!i.upcoming && i.timestamp !== null && <span className="block text-[11px] text-[#8a8a8a]">Ended</span>}
                  </td>
                  <td className={tdCls}>{i.venue || "—"}</td>
                  <td className={tdCls}>
                    {evt.externalTicketUrl ? (
                      <span className="text-[11px] font-bold text-[#7a4f0e]">Sold by partner</span>
                    ) : (
                      <span className="text-[11px] font-bold">{evt.ticketOptions?.length || 0} packages</span>
                    )}
                  </td>
                  <td className={`${tdCls} whitespace-nowrap`}>
                    <SoldLink id={evt.id} sold={s?.sold || 0} />
                  </td>
                  <td className={`${tdCls} font-bold whitespace-nowrap`}>{money(s?.revenue || 0, currency)}</td>
                  <td className={`${tdCls} text-right`}>
                    <div className="flex items-center justify-end">
                      <IconButton title="Issue a ticket" onClick={() => navigate(`/admin/tickets/new?event=${encodeURIComponent(evt.id)}`)}>
                        <Send className="w-4 h-4" />
                      </IconButton>
                      <IconButton title="View on site" href={eventPath(evt)}>
                        <ExternalLink className="w-4 h-4" />
                      </IconButton>
                      <IconButton
                        title="Edit in WordPress"
                        href={`https://jazbaentertainment.com/wp-admin/post.php?post=${encodeURIComponent(wpId)}&action=edit`}
                      >
                        <Edit3 className="w-4 h-4" />
                      </IconButton>
                    </div>
                  </td>
                </tr>
              );
            })}
            {!wpLoading && wpFiltered.length === 0 && (
              <EmptyRow colSpan={7} title={wpEvents.length ? "No events match your search" : "No events from jazbaentertainment.com"} />
            )}
          </DataTable>
          <Pagination paged={wpPaged} total={wpEvents.length} noun="events" />
        </div>
      )}
    </div>
  );
}

// ── Editor ─────────────────────────────────────────────────────────────────

/** "6:30 PM" → "18:30"; "" when it isn't a time. */
function to24h(text: string): string {
  const m = String(text).trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!m) return "";
  let h = Number(m[1]);
  const min = m[2] || "00";
  const ap = (m[3] || "").toLowerCase();
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  return h < 24 ? `${String(h).padStart(2, "0")}:${min}` : "";
}

function EventEditor({ eventId }: { eventId?: string }) {
  const { data, allEvents, loading, navigate, notify, fail, reload, access, currency, route } = useAdmin();
  const [step, setStepState] = useState<Step>(() => STEPS.find((s) => s.id === route.query.get("step"))?.id || "page");
  const setStep = (next: Step) => {
    setStepState(next);
    window.scrollTo({ top: 0 });
  };
  const layout = useLayout(eventId);
  const editing = allEvents.find((e) => e.source === "site" && e.id === eventId);
  // Approved organisers with their own login: an event can be handed to one
  // of them, and they then run it (and see its tickets) in their portal.
  const organizerLogins = useMemo(
    () => data.organizers.filter((o) => isSelfRegistered(o) && o.status === "approved"),
    [data.organizers],
  );
  const [eventForm, setEventForm] = useState<EventForm>(BLANK_EVENT_FORM);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  // Who runs the event changes only when the admin picks it in "Managed by";
  // until then the event keeps its current organiser (even if the organiser
  // list was still loading when the form opened).
  const [managedByTouched, setManagedByTouched] = useState(false);
  const currentOwner = (editing as any)?.organizerId as string | undefined;
  const managedByValue = managedByTouched
    ? eventForm.managedBy
    : organizerLogins.some((o) => o.userId === currentOwner)
      ? currentOwner || ""
      : "";
  // Ticket packages are only written when they were changed here, so saving
  // anything else leaves an event's prices exactly as they are.
  const [packages, setPackages] = useState<PackageRow[]>([]);
  const [priceCurrency, setPriceCurrency] = useState<string>(currency);
  const [packagesTouched, setPackagesTouched] = useState(false);
  const soldByPackage = useMemo(() => {
    const sold: Record<string, number> = {};
    for (const b of data.bookings) {
      if (b.eventId !== eventId || b.bookingStatus === "cancelled") continue;
      if (b.paymentStatus !== "paid" && b.paymentMethod !== "complimentary") continue;
      const id = b.tier || b.ticketType || "general";
      sold[id] = (sold[id] || 0) + (Number(b.quantity) || 1);
    }
    return sold;
  }, [data.bookings, eventId]);
  const [lineupArtistPick, setLineupArtistPick] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const artists = data.artists;

  // Fill the form once the event to edit has loaded.
  useEffect(() => {
    if (!eventId || !editing || loadedId === eventId) return;
    const evt: any = editing;
    // Events defined in code have one 'location' line and a 'time' range
    // instead of venue / city / start / end: split those, rather than
    // falling back to the London defaults.
    const locParts = !evt.venue && !evt.city && evt.location ? String(evt.location).split(',').map((p: string) => p.trim()).filter(Boolean) : [];
    const times = !evt.startTime && evt.time ? String(evt.time).split(/\s+to\s+|\s*[-–]\s*/i).map(to24h) : [];
    setEventForm({
      title: evt.title || "",
      description: evt.description || "",
      category: evt.category || "music",
      venue: evt.venue || (locParts.length > 1 ? locParts.slice(0, -1).join(", ") : ""),
      city: evt.city || locParts[locParts.length - 1] || "London",
      country: evt.country || (locParts.length ? "" : "United Kingdom"),
      date: evt.date || "20 Jul",
      year: evt.year || "",
      fullDate: evt.fullDate && evt.fullDate !== evt.date ? evt.fullDate : "",
      startTime: evt.startTime || times[0] || "19:30",
      endTime: evt.endTime || times[1] || (evt.startTime ? "" : "22:30"),
      bannerImage: evt.bannerImage || evt.image || BLANK_EVENT_FORM.bannerImage,
      layoutImage: evt.layoutImage || "",
      capacity: Math.max(0, Math.floor(Number(evt.capacity) || 0)),
      type: evt.type || "upcoming",
      visibility: evt.visibility === "link" ? "link" : "public",
      // Events defined in code are live on the site, so their first save keeps them published.
      // The stored status: a past event stays published, or its page would leave the site.
      status: evt.savedStatus || evt.status || (SEED_LIVE_EVENTS.some((s) => s.id === evt.id) ? "published" : "draft"),

      highlightsText: (evt.highlights || []).join("\n"),
      agenda: evt.agenda || [],
      lineup: evt.lineup || [],
      organizerName: evt.organizerName || "",
      organizerBio: evt.organizerBio || "",
      organizerImage: evt.organizerImage || "",
      mapUrl: evt.venueInfo?.mapUrl || "",
      transportText: (evt.venueInfo?.transport || []).join("\n"),
      parkingText: (evt.venueInfo?.parking || []).join("\n"),
      galleryText: (evt.gallery || []).join("\n"),
      faqs: evt.faqs || [],
      managedBy: organizerLogins.some((o) => o.userId === evt.organizerId) ? evt.organizerId : "",
      coPresentersText: (evt.coPresenters || []).map((p: { name: string }) => p.name).join("\n"),
    });
    const pricedIn = priceCurrencyOf(evt, currency);
    setPriceCurrency(pricedIn);
    setPackages(packageRows(savedPackages(evt), pricedIn));
    setLoadedId(eventId);
  }, [eventId, editing, loadedId, organizerLogins, currency]);

  if (eventId && !editing) {
    return (
      <div className="py-24 text-center">
        {loading ? (
          <Loader2 className="w-6 h-6 animate-spin mx-auto" />
        ) : (
          <>
            <p className="font-bold">This event could not be found.</p>
            <button type="button" className={`${btnOutline} mt-4`} onClick={() => navigate("/admin/events")}>
              Back to events
            </button>
          </>
        )}
      </div>
    );
  }

  const set = <K extends keyof EventForm>(key: K, value: EventForm[K]) => setEventForm((f) => ({ ...f, [key]: value }));

  // ---- Dynamic list editors (running order / performers / FAQs) ----
  const addListRow = (key: "agenda" | "lineup" | "faqs") => {
    const blank =
      key === "agenda" ? { time: "", title: "", desc: "" } : key === "lineup" ? { name: "", role: "", avatar: "", bio: "" } : { question: "", answer: "" };
    setEventForm((f) => ({ ...f, [key]: [...(f[key] as any[]), blank] }) as typeof f);
  };
  const updateListRow = (key: "agenda" | "lineup" | "faqs", idx: number, field: string, value: string) => {
    setEventForm((f) => ({ ...f, [key]: (f[key] as any[]).map((row, i) => (i === idx ? { ...row, [field]: value } : row)) }) as typeof f);
  };
  const removeListRow = (key: "agenda" | "lineup" | "faqs", idx: number) => {
    setEventForm((f) => ({ ...f, [key]: (f[key] as any[]).filter((_, i) => i !== idx) }) as typeof f);
  };

  // Pull an existing artist profile straight into the event lineup
  const addArtistToLineup = () => {
    const artist = artists.find((a) => a.id === lineupArtistPick);
    setLineupArtistPick("");
    if (!artist) return;
    if (eventForm.lineup.some((l) => l.name.trim().toLowerCase() === artist.stageName.trim().toLowerCase())) return;
    setEventForm((f) => ({
      ...f,
      lineup: [
        ...f.lineup,
        {
          name: artist.stageName,
          role: artist.subCategory || artist.category || "Performer",
          avatar: artist.profileImage || "",
          bio: (artist.bio || "").split("\n")[0].slice(0, 140),
        },
      ],
    }));
  };

  const onPickDate = (iso: string) => {
    if (!iso) {
      setEventForm((f) => ({ ...f, date: "TBA", year: "", fullDate: "" }));
      return;
    }
    const [y, m, d] = iso.split("-").map(Number);
    setEventForm((f) => ({
      ...f,
      date: `${d} ${MONTHS_SHORT[m - 1]}`,
      year: String(y),
      fullDate: `${d} ${MONTHS_LONG[m - 1]} ${y}`,
    }));
  };

  /** Saves the event and its seating layout. `next`: the step to go to
   *  afterwards; `status`: publish, or take back to draft, in the same go. */
  const save = async (next?: Step, status: EventForm["status"] = eventForm.status): Promise<boolean> => {
    setFormError("");
    const stop = (message: string, at: Step) => {
      setFormError(message);
      fail(message);
      setStep(at);
      return false;
    };
    if (!eventForm.title.trim() || !eventForm.venue.trim()) return stop("Event title and venue are required.", "page");
    const codeOptions = SEED_LIVE_EVENTS.find((s) => s.id === eventId)?.ticketOptions;
    const writePackages = !eventId || packagesTouched;
    if (status === "published") {
      const { blocking } = layoutIssues(layout, savedPackages(editing));
      if (blocking.length) return stop(blocking[0], "seating");
    }
    const ticketOptions = packagesFromRows(packages, priceCurrency);
    const packageProblem = !writePackages
      ? ""
      : packagesError(packages, priceCurrency) ||
        // With none saved, the event page would go back to the ones in code.
        (!ticketOptions.length && codeOptions?.length ? "This event needs at least one ticket package." : "");
    if (packageProblem) return stop(packageProblem, "tickets");

    // Assemble the event page content — empty fields save as empty
    // arrays/strings so their sections stay hidden on the event page.
    const {
      highlightsText: _h,
      transportText: _t,
      parkingText: _p,
      galleryText: _g,
      mapUrl: _m,
      managedBy: _mb,
      coPresentersText: _cp,
      ...baseForm
    } = eventForm;
    // Keep any logo / bio already saved for a co-presenter that stays listed.
    const previousCo: { name: string }[] = Array.isArray((editing as any)?.coPresenters) ? (editing as any).coPresenters : [];
    const coPresenters = parseLines(eventForm.coPresentersText).map(
      (name) => previousCo.find((p) => p.name.trim().toLowerCase() === name.toLowerCase()) || { name },
    );
    // Who runs the event: the chosen organiser, else whoever ran it before
    // (an organiser's own event stays theirs), else this admin.
    const previousOwner = (editing as any)?.organizerId as string | undefined;
    const organizerId = managedByTouched
      ? eventForm.managedBy || auth.currentUser?.uid || "admin"
      : previousOwner || auth.currentUser?.uid || "admin";
    const payload = {
      ...baseForm,
      status,
      image: eventForm.bannerImage,
      highlights: parseLines(eventForm.highlightsText),
      gallery: parseLines(eventForm.galleryText),
      venueInfo: {
        mapUrl: eventForm.mapUrl.trim(),
        transport: parseLines(eventForm.transportText),
        parking: parseLines(eventForm.parkingText),
      },
      organizerName: eventForm.organizerName.trim(),
      organizerBio: eventForm.organizerBio.trim(),
      organizerImage: eventForm.organizerImage.trim(),
      coPresenters,
      organizerId,
      agenda: eventForm.agenda.filter((a) => a.time.trim() || a.title.trim()),
      lineup: eventForm.lineup.filter((l) => l.name.trim()),
      faqs: eventForm.faqs.filter((f) => f.question.trim()),
    };

    const fromPrice = ticketOptions.length ? Math.min(...ticketOptions.map((o) => o.price)) : 0;
    const before = editing as any;
    const tickets = writePackages
      ? // Older screens read price and tierPrices; ticketOptions is what's sold.
        { ticketOptions, price: fromPrice, tierPrices: { general: fromPrice }, priceCurrency }
      : {
          price: before.price || 0,
          tierPrices: before.tierPrices || { general: before.price || 0 },
          // A saved copy of an event defined in code that lacks its packages
          // takes the code's, so checkout (which reads the saved copy) sells
          // the same ones the event page shows.
          ...(before.ticketOptions?.length
            ? { ticketOptions: before.ticketOptions }
            : codeOptions?.length
              ? { ticketOptions: JSON.parse(JSON.stringify(codeOptions)) }
              : {}),
        };

    setSaving(true);
    // The layout first: an event must never go on sale without its seats.
    if (layout.dirty) {
      try {
        await layout.save();
      } catch (err: any) {
        setSaving(false);
        return stop(err?.message || "The seating layout couldn’t be saved.", "seating");
      }
    }
    try {
      if (eventId) {
        const publishing = payload.status === "published";
        await updateEvent(eventId, { ...payload, ...tickets, ...(publishing ? { everPublished: true } : {}) });
        // An organiser's event approved from the editor: tell them it's live.
        if (publishing && editing?.status === "pending") notifyOrganizerEmail("event-decision", { eventId });
        // A live link-only event made public: its organiser's followers hear about it now.
        else if (publishing && (editing as any)?.visibility === "link" && payload.visibility === "public") {
          notifyOrganizerEmail("event-public", { eventId });
        }
        if (status !== eventForm.status) set("status", status);
        // Saved packages keep their ids from now on, whatever they're renamed to.
        if (writePackages) {
          setPackages(packageRows(ticketOptions, priceCurrency));
          setPackagesTouched(false);
        }
        notify(publishing && !isLive ? "Your event is live." : "Changes saved.");
        await reload();
        if (next) setStep(next);
      } else {
        const created = await createEvent({ ...payload, ...tickets });
        notify("Event saved as a draft.");
        await reload();
        navigate(`/admin/events/edit/${encodeURIComponent(created.id)}?step=tickets`);
      }
      return true;
    } catch {
      setFormError("Failed to save event.");
      fail("Failed to save event.");
      return false;
    } finally {
      setSaving(false);
    }
  };
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!saving) void save();
  };

  const listRowCls = "grid grid-cols-12 gap-2 items-start bg-[#f7f7f7] p-2.5 border border-[#e4e4e4]";
  const rowInput = "bg-white p-2 text-sm outline-none border border-[#e4e4e4] focus:border-black transition-colors";
  const removeBtn = "col-span-1 p-2 text-[#7a2f2f] hover:bg-[#f7ecec] cursor-pointer flex items-center justify-center";

  // ---- Where the event stands ----
  const saved = savedPackages(editing);
  const isLive = ((editing as any)?.savedStatus || editing?.status) === "published";
  const isPast = isLive && editing?.status === "completed";
  const seatIssues = layoutIssues(layout, saved);
  const hasDate = !!isoFromForm(eventForm.date, eventForm.year) && !!eventForm.year;
  const done: Record<Step, boolean> = {
    page: !!eventId && !!eventForm.title.trim() && !!eventForm.venue.trim() && hasDate,
    tickets: saved.length > 0 && !packagesTouched,
    seating: layout.state === "ready" && !layout.dirty && layout.enabled && !seatIssues.blocking.length,
    publish: isLive,
  };
  const checks: Array<{ ok: boolean; blocking?: boolean; text: string; step: Step }> = [
    { ok: hasDate, text: hasDate ? `${eventForm.fullDate || `${eventForm.date} ${eventForm.year}`}, ${eventForm.startTime}` : `No date yet: the page shows “${eventForm.date || "TBA"}”.`, step: "page" },
    { ok: eventForm.bannerImage !== BLANK_EVENT_FORM.bannerImage && !!eventForm.bannerImage, text: eventForm.bannerImage !== BLANK_EVENT_FORM.bannerImage && eventForm.bannerImage ? "Cover image added" : "The cover is still the stock photo.", step: "page" },
    { ok: !!eventForm.description.trim(), text: eventForm.description.trim() ? "Description added" : "No description yet.", step: "page" },
    { ok: saved.length > 0, text: saved.length ? `${saved.length} ticket package${saved.length === 1 ? "" : "s"}` : "No ticket packages: the page shows “On sale soon”.", step: "tickets" },
    ...(packagesTouched ? [{ ok: false, text: "Your package changes are saved when you publish.", step: "tickets" as Step }] : []),
    ...(layout.enabled ? (seatIssues.blocking.length ? [] : [{ ok: true, text: "Buyers choose their seats", step: "seating" as Step }]) : [{ ok: true, text: "No seat selection: tickets are sold by number", step: "seating" as Step }]),
    ...seatIssues.blocking.map((text) => ({ ok: false, blocking: true, text, step: "seating" as Step })),
    ...seatIssues.notes.map((text) => ({ ok: false, text, step: "seating" as Step })),
  ];
  const leave = () => {
    if (layout.dirty && !window.confirm("Leave without saving the seating layout?")) return;
    navigate("/admin/events");
  };
  const soldSeats = layout.orders.filter((o) => o.s === "sold").length;

  return (
    <div className="space-y-6 text-left">
      <EditorHeader
        crumb={eventId ? `Events · ${isPast ? "Past event" : isLive ? "On sale" : eventForm.status === "draft" ? "Draft" : "Edit event"}` : "Events · Create new"}
        title={eventForm.title || "Untitled event"}
        onBack={leave}
        formId="admin-event-form"
        saveLabel={eventId ? (eventForm.status === "draft" ? "Save draft" : "Save changes") : "Save draft"}
        saving={saving}
      />
      {formError && <div className="bg-[#f7ecec] text-[#7a2f2f] text-sm font-bold px-4 py-3">{formError}</div>}

      {/* ── The steps ── */}
      <nav aria-label="Steps" className="bg-white border border-[#e4e4e4] flex items-stretch overflow-x-auto">
        {STEPS.map((s, i) => {
          const isLocked = !eventId && s.id !== "page";
          return (
            <button
              key={s.id}
              type="button"
              disabled={isLocked}
              aria-current={step === s.id ? "step" : undefined}
              title={isLocked ? "Save the event page first" : undefined}
              onClick={() => setStep(s.id)}
              className={`flex-1 min-w-[120px] flex items-center gap-2.5 px-4 py-3.5 text-left border-b-4 ${step === s.id ? "border-black" : "border-transparent"} ${isLocked ? "opacity-40 cursor-not-allowed" : "cursor-pointer hover:bg-[#f7f7f7]"}`}
            >
              <span className={`w-6 h-6 shrink-0 rounded-full flex items-center justify-center text-[11px] font-bold ${done[s.id] ? "bg-[#ffed00] text-black" : step === s.id ? "bg-black text-white" : "bg-[#f2f2f2] text-[#666]"}`}>
                {done[s.id] ? <Check className="w-3.5 h-3.5" /> : isLocked ? <Lock className="w-3 h-3" /> : i + 1}
              </span>
              <span className="text-sm font-bold whitespace-nowrap">{s.label}</span>
            </button>
          );
        })}
        {eventId && (
          <a href={`/events/${encodeURIComponent(eventId)}`} target="_blank" rel="noopener noreferrer" className="shrink-0 flex items-center gap-2 px-4 text-sm font-bold border-l border-[#e4e4e4] hover:bg-[#f7f7f7]" title="Opens the saved version of the page">
            <Eye className="w-4 h-4" /> {isLive ? "View" : "Preview"}
          </a>
        )}
      </nav>

      <form id="admin-event-form" onSubmit={handleSubmit} className="text-sm space-y-6">
        <div className={step === "page" ? "space-y-6" : "hidden"}>
          <EditorPanel title="Event details" sub="The core listing — shown on event cards and the event page hero.">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Event title">
                <input className={inputCls} value={eventForm.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Symphony of the Opera" />
              </Field>
              <Field label="Venue name">
                <input className={inputCls} value={eventForm.venue} onChange={(e) => set("venue", e.target.value)} placeholder="e.g. Royal Albert Hall" />
              </Field>
            </div>

            <ImageUrlField label="Cover banner image" folder="events" value={eventForm.bannerImage} onChange={(v) => set("bannerImage", v)} wide hint="Use 1600 × 900 px (16:9). Event cards show it in exactly that shape on mobile and desktop. Keep text away from the edges." />
            <ImageUrlField label="Stage & venue layout image" folder="events" value={eventForm.layoutImage} onChange={(v) => set("layoutImage", v)} wide hint="Optional. Shown in full on the event page, under its own heading. Leave empty to hide it." />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="City">
                <input className={inputCls} value={eventForm.city} onChange={(e) => set("city", e.target.value)} />
              </Field>
              <Field label="Date" hint={eventForm.date && !isoFromForm(eventForm.date, eventForm.year) ? `Currently “${eventForm.date}”` : undefined}>
                <input type="date" className={inputCls} value={isoFromForm(eventForm.date, eventForm.year)} onChange={(e) => onPickDate(e.target.value)} />
              </Field>
            </div>

            <Field label="Description">
              <textarea className={`${inputCls} h-28`} value={eventForm.description} onChange={(e) => set("description", e.target.value)} />
            </Field>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Start time">
                <input type="time" className={inputCls} value={eventForm.startTime} onChange={(e) => set("startTime", e.target.value)} />
              </Field>
              <Field label="End time">
                <input type="time" className={inputCls} value={eventForm.endTime} onChange={(e) => set("endTime", e.target.value)} />
              </Field>
            </div>
          </EditorPanel>

          {/* Everything below is optional — empty content keeps its section hidden on the public event page. */}

          <EditorPanel title="Event highlights" sub="Shown as ticks under the description — one per line. Leave empty to hide.">
            <textarea
              className={`${inputCls} h-24`}
              value={eventForm.highlightsText}
              onChange={(e) => set("highlightsText", e.target.value)}
              placeholder={"Two full 45-minute acts\nFull stage and light production"}
            />
          </EditorPanel>

          <EditorPanel
            title="Running order"
            sub="The schedule accordion on the event page. No entries = section hidden."
            action={
              <button type="button" onClick={() => addListRow("agenda")} className={addRowBtnCls}>
                <PlusCircle className="w-3.5 h-3.5" /> Add entry
              </button>
            }
          >
            {eventForm.agenda.length === 0 && (
              <p className="text-[11px] text-[#8a8a8a] font-medium">No entries yet — this section stays hidden on the event page.</p>
            )}
            {eventForm.agenda.map((row, idx) => (
              <div key={idx} className={listRowCls}>
                <input className={`col-span-3 ${rowInput}`} value={row.time} onChange={(e) => updateListRow("agenda", idx, "time", e.target.value)} placeholder="7:30 PM" />
                <input className={`col-span-4 ${rowInput}`} value={row.title} onChange={(e) => updateListRow("agenda", idx, "title", e.target.value)} placeholder="Act one" />
                <input className={`col-span-4 ${rowInput}`} value={row.desc} onChange={(e) => updateListRow("agenda", idx, "desc", e.target.value)} placeholder="What happens in this slot" />
                <button type="button" onClick={() => removeListRow("agenda", idx)} className={removeBtn} title="Remove">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </EditorPanel>

          <EditorPanel
            title="Performers on stage"
            sub="Pick artists already added to the site, or add one manually. No performers = section hidden."
            action={
              <button type="button" onClick={() => addListRow("lineup")} className={addRowBtnCls}>
                <PlusCircle className="w-3.5 h-3.5" /> Add manually
              </button>
            }
          >
            {artists.length > 0 ? (
              <div className="flex flex-col sm:flex-row gap-2 bg-[#f7f7f7] p-3 border border-[#e4e4e4]">
                <select
                  value={lineupArtistPick}
                  onChange={(e) => setLineupArtistPick(e.target.value)}
                  className="flex-1 bg-white px-3 py-2.5 text-sm font-medium text-black outline-none"
                >
                  <option value="">Choose from your artists…</option>
                  {artists.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.stageName}
                      {a.subCategory ? ` — ${a.subCategory}` : ""}
                    </option>
                  ))}
                </select>
                <button type="button" onClick={addArtistToLineup} disabled={!lineupArtistPick} className={btnPrimary}>
                  <PlusCircle className="w-3.5 h-3.5" /> Add to lineup
                </button>
              </div>
            ) : (
              <p className="text-[11px] text-[#8a8a8a] font-medium">
                No artists on the site yet — create one under Artists and you'll be able to pick them here.
              </p>
            )}
            {eventForm.lineup.map((row, idx) => (
              <div key={idx} className="space-y-2 bg-[#f7f7f7] p-2.5 border border-[#e4e4e4]">
                <div className="grid grid-cols-12 gap-2">
                  <input className={`col-span-4 ${rowInput}`} value={row.name} onChange={(e) => updateListRow("lineup", idx, "name", e.target.value)} placeholder="Performer name" />
                  <input className={`col-span-3 ${rowInput}`} value={row.role} onChange={(e) => updateListRow("lineup", idx, "role", e.target.value)} placeholder="Role (e.g. Lead vocalist)" />
                  <div className="col-span-4 flex gap-1.5 min-w-0">
                    <input className={`flex-1 min-w-0 ${rowInput}`} value={row.avatar} onChange={(e) => updateListRow("lineup", idx, "avatar", e.target.value)} placeholder="Photo (optional)" />
                    <MediaPickButton folder="artists" onSelect={(urls) => updateListRow("lineup", idx, "avatar", urls[0])} />
                  </div>
                  <button type="button" onClick={() => removeListRow("lineup", idx)} className={removeBtn} title="Remove">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <input className={`w-full ${rowInput}`} value={row.bio} onChange={(e) => updateListRow("lineup", idx, "bio", e.target.value)} placeholder="Short bio line" />
              </div>
            ))}
          </EditorPanel>

          <EditorPanel title="Event organiser (presented by)" sub='Leave the name empty to hide the "Presented by" card.'>
            <Field
              label="Managed by (organiser login)"
              hint={
                managedByValue
                  ? "This organiser can edit the event and see its tickets and sales in their portal. Their profile is shown as the presenter."
                  : "Only Jazba admins manage this event. Pick an organiser to let them run it from their own portal."
              }
            >
              <select
                className={selectCls}
                value={managedByValue}
                onChange={(e) => {
                  setManagedByTouched(true);
                  set("managedBy", e.target.value);
                }}
              >
                <option value="">Jazba admins only</option>
                {organizerLogins.map((o) => (
                  <option key={o.userId} value={o.userId}>{o.companyName}</option>
                ))}
              </select>
            </Field>
            <Field label="Also presented by" hint="One name per line, e.g. Jazba Entertainment. Shown with the organiser on the event page.">
              <textarea
                className={`${inputCls} h-16`}
                value={eventForm.coPresentersText}
                onChange={(e) => set("coPresentersText", e.target.value)}
                placeholder="Jazba Entertainment"
              />
            </Field>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Organiser name">
                <input className={inputCls} value={eventForm.organizerName} onChange={(e) => set("organizerName", e.target.value)} placeholder="e.g. Jazba Entertainment" />
              </Field>
              <ImageUrlField label="Organiser logo / image" folder="organisers" value={eventForm.organizerImage} onChange={(v) => set("organizerImage", v)} />
            </div>
            <Field label="Organiser bio">
              <textarea className={`${inputCls} h-16`} value={eventForm.organizerBio} onChange={(e) => set("organizerBio", e.target.value)} placeholder="A line or two about the organiser" />
            </Field>
          </EditorPanel>

          <EditorPanel
            title="Getting there (live map & directions)"
            sub="Paste any Google Maps link or just type the venue address — the live map renders automatically. All empty = section hidden."
          >
            <Field label="Google Maps URL or venue address">
              <input
                className={inputCls}
                value={eventForm.mapUrl}
                onChange={(e) => set("mapUrl", e.target.value)}
                placeholder="e.g. Utilita Arena Birmingham  —  or  https://www.google.com/maps/embed?pb=…"
              />
            </Field>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="By public transport (one line each)">
                <textarea
                  className={`${inputCls} h-20`}
                  value={eventForm.transportText}
                  onChange={(e) => set("transportText", e.target.value)}
                  placeholder={"Underground: Westminster — 4-minute walk\nBus: Routes 24 & 88 stop at the gates"}
                />
              </Field>
              <Field label="By car (one line each)">
                <textarea
                  className={`${inputCls} h-20`}
                  value={eventForm.parkingText}
                  onChange={(e) => set("parkingText", e.target.value)}
                  placeholder={"Parking: On-site Deck G — pre-book\nDrop-off: Lay-by at the main entrance"}
                />
              </Field>
            </div>
          </EditorPanel>

          <EditorPanel
            title="From past shows (photo gallery)"
            sub="Add photos from the media library (or upload new ones there), or paste image links one per line. Leave empty to hide the gallery."
            action={
              <MediaPickButton
                multiple
                folder="events"
                label="Add photos"
                onSelect={(urls) => {
                  const current = parseLines(eventForm.galleryText);
                  set("galleryText", [...current, ...urls.filter((u) => !current.includes(u))].join("\n"));
                }}
              />
            }
          >
            <textarea
              className={`${inputCls} h-24`}
              value={eventForm.galleryText}
              onChange={(e) => set("galleryText", e.target.value)}
              placeholder={"https://…/photo-1.jpg\nhttps://…/photo-2.jpg"}
            />
            {parseLines(eventForm.galleryText).length > 0 && (
              <div className="flex flex-wrap gap-2">
                {parseLines(eventForm.galleryText).map((src, i) => (
                  <div key={`${i}-${src}`} className="relative">
                    <img src={src} alt="" className="w-16 h-16 object-cover bg-[#f2f2f2]" referrerPolicy="no-referrer" />
                    <button
                      type="button"
                      title="Remove from gallery"
                      aria-label="Remove from gallery"
                      onClick={() => set("galleryText", parseLines(eventForm.galleryText).filter((_, j) => j !== i).join("\n"))}
                      className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-black text-white text-xs leading-none flex items-center justify-center cursor-pointer"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </EditorPanel>

          <EditorPanel
            title="FAQs (good to know)"
            sub="No questions = section hidden."
            action={
              <button type="button" onClick={() => addListRow("faqs")} className={addRowBtnCls}>
                <PlusCircle className="w-3.5 h-3.5" /> Add FAQ
              </button>
            }
          >
            {eventForm.faqs.length === 0 && (
              <p className="text-[11px] text-[#8a8a8a] font-medium">No questions yet — this section stays hidden on the event page.</p>
            )}
            {eventForm.faqs.map((row, idx) => (
              <div key={idx} className={listRowCls}>
                <input className={`col-span-5 ${rowInput}`} value={row.question} onChange={(e) => updateListRow("faqs", idx, "question", e.target.value)} placeholder="Question" />
                <input className={`col-span-6 ${rowInput}`} value={row.answer} onChange={(e) => updateListRow("faqs", idx, "answer", e.target.value)} placeholder="Answer" />
                <button type="button" onClick={() => removeListRow("faqs", idx)} className={removeBtn} title="Remove">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </EditorPanel>
        </div>

        <div className={step === "tickets" ? "space-y-6" : "hidden"}>
          <EventPackagesPanel
            rows={packages}
            currency={priceCurrency}
            capacity={Number(eventForm.capacity) || 0}
            soldByPackage={soldByPackage}
            onRows={(rows) => {
              setPackages(rows);
              setPackagesTouched(true);
            }}
            onCurrency={(next) => {
              setPackages(convertRows(packages, priceCurrency, next));
              setPriceCurrency(next);
            }}
          />

          {access?.full && (
            <EventPromoCodesPanel eventId={eventId} packages={savedPackages(editing)} currency={priceCurrency} unsavedPackages={packagesTouched} />
          )}

          <EditorPanel title="Tickets in total" sub="Sales stop at this number, whichever packages are sold.">
            <div className="max-w-xs">
              <Field label="Capacity (tickets in total)">
                <input
                  type="number"
                  min={0}
                  className={inputCls}
                  value={eventForm.capacity || ""}
                  placeholder="No limit"
                  onChange={(e) => set("capacity", Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                />
              </Field>
            </div>
          </EditorPanel>
        </div>

        {step === "seating" && eventId && (
          <EditorPanel title="Seating" sub="Draw your venue, choose which package each part is sold with, and let buyers pick their own seats.">
            {layout.state === "failed" ? (
              <div className="py-6 text-sm">
                <p className="font-bold text-[#7a2f2f]">{layout.error}</p>
                <button type="button" className={`${btnOutline} mt-4`} onClick={() => void layout.reload()}>Try again</button>
              </div>
            ) : layout.state !== "ready" ? (
              <div className="py-16 flex justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>
            ) : !layout.eventSaved ? (
              <div className="py-6 text-sm">
                <p>Save this event once, then add its seating.</p>
                <button type="button" disabled={saving} className={`${btnPrimary} mt-4`} onClick={() => void save("seating").then((ok) => { if (ok) void layout.reload(); })}>{saving ? "Saving…" : "Save the event"}</button>
              </div>
            ) : (
              <>
                <div className="flex items-start gap-4 bg-[#f7f7f7] p-4">
                  <Switch
                    checked={layout.enabled}
                    label="Buyers choose their seats"
                    onChange={() => {
                      if (layout.enabled && soldSeats && !window.confirm(`${soldSeats} order${soldSeats === 1 ? " has" : "s have"} seats already. Turn seat selection off? New buyers then get no seat number. The layout is kept.`)) return;
                      layout.setEnabled(!layout.enabled);
                    }}
                  />
                  <div>
                    <span className="font-bold block">Buyers choose their seats</span>
                    <span className="text-xs text-[#666] block mt-0.5">
                      {layout.enabled ? "Buyers pick seats on this plan before they pay. Each seat is sold once." : "Off: tickets are sold by number, with no seats."}
                    </span>
                  </div>
                </div>
                {layout.enabled && (
                  <>
                    {packagesTouched && (
                      <p className="bg-[#fdf6d8] text-[#5c4a00] px-4 py-3 text-sm font-bold flex items-center justify-between gap-4">
                        Your ticket packages have unsaved changes. Save them to use them on the plan.
                        <button type="button" disabled={saving} onClick={() => void save()} className="underline cursor-pointer shrink-0">{saving ? "Saving…" : "Save"}</button>
                      </p>
                    )}
                    <LayoutEditor
                      map={layout.map}
                      onChange={layout.setMap}
                      orders={layout.orders}
                      tiers={saved.map((p) => ({ id: p.id, name: p.name, price: money(fromUsd(p.price, priceCurrency), priceCurrency), groupSize: p.groupSize }))}
                      otherEvents={allEvents.filter((e) => e.source === "site" && e.id !== eventId && e.seating).map((e) => ({ id: e.id, title: e.title }))}
                      onRelease={(id) => layout.release(id).catch((err) => fail(err?.message || "Those seats couldn’t be released."))}
                    />
                    {[...seatIssues.blocking, ...seatIssues.notes].map((t) => (
                      <p key={t} className="text-xs font-bold text-[#7a4f0e] flex items-start gap-2"><TriangleAlert className="w-3.5 h-3.5 shrink-0" /> {t}</p>
                    ))}
                  </>
                )}
              </>
            )}
          </EditorPanel>
        )}

        {step === "publish" && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            <div className="space-y-6">
              <EditorPanel title={isPast ? "This event has finished" : isLive ? "Your event is on sale" : "Ready to publish?"} sub="Anything marked here can still be changed after publishing.">
                <ul className="space-y-1">
                  {checks.map((c) => (
                    <li key={c.text}>
                      <button type="button" onClick={() => setStep(c.step)} className="w-full flex items-start gap-3 py-1.5 text-left cursor-pointer group">
                        {c.ok ? <Check className="w-4 h-4 shrink-0 mt-0.5 text-[#2f5d1f]" /> : <TriangleAlert className={`w-4 h-4 shrink-0 mt-0.5 ${c.blocking ? "text-[#7a2f2f]" : "text-[#7a4f0e]"}`} />}
                        <span className={`group-hover:underline ${c.blocking ? "font-bold text-[#7a2f2f]" : ""}`}>{c.text}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap gap-2 pt-2">
                  {isLive ? (
                    <button type="button" disabled={saving} onClick={() => void save()} className={`${btnPrimary} py-3 px-6`}>{saving ? "Saving…" : "Save changes"}</button>
                  ) : (
                    <>
                      <button type="button" disabled={saving || checks.some((c) => c.blocking)} onClick={() => void save(undefined, "published")} className={`${btnPrimary} py-3 px-6`}>{saving ? "Saving…" : "Publish now"}</button>
                      <button type="button" disabled={saving} onClick={() => void save()} className={`${btnOutline} py-3 px-6`}>Save without publishing</button>
                    </>
                  )}
                </div>
              </EditorPanel>
          <EditorPanel title="Publishing" sub="Where and whether this event appears on the site.">
            <Field label="Publication status">
              <select value={eventForm.status} onChange={(e: any) => set("status", e.target.value)} className={inputCls}>
                <option value="draft">Draft (hidden from public)</option>
                <option value="pending">In review (submitted by an organiser)</option>
                <option value="published">Published (live on site)</option>
                <option value="cancelled">Cancelled</option>
                <option value="completed">Completed</option>
              </select>
            </Field>
            <Field
              label="Who can find it"
              hint={
                eventForm.visibility === "link"
                  ? "On sale to anyone with the link, but not listed on the site and kept out of search engines. Followers aren’t told until it’s made public."
                  : "Listed on the home page, in search and on the organiser’s page."
              }
            >
              <select value={eventForm.visibility} onChange={(e) => set("visibility", e.target.value === "link" ? "link" : "public")} className={inputCls}>
                <option value="public">Public — listed on the site</option>
                <option value="link">Link only — not listed (test or private sale)</option>
              </select>
            </Field>
            <Field label="Homepage section">
              <select value={eventForm.type} onChange={(e: any) => set("type", e.target.value)} className={inputCls}>
                <option value="top">Top Events</option>
                <option value="for-you">Tonight's Best Offers (yellow band)</option>
                <option value="near-by">Events Near You</option>
                <option value="upcoming">Upcoming Shows</option>
              </select>
            </Field>
            <Field label="Category">
              <select value={eventForm.category} onChange={(e) => set("category", e.target.value)} className={inputCls}>
                {categories
                  .filter((c) => c.id !== "all")
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </Field>
          </EditorPanel>
            </div>
            <div className="bg-white border border-[#e4e4e4]">
              <img src={eventForm.bannerImage} alt="" referrerPolicy="no-referrer" className="w-full aspect-video object-cover bg-[#f2f2f2]" />
              <div className="p-5">
                <span className="text-[10px] font-bold tracking-[0.18em] uppercase text-[#666]">{eventForm.fullDate || eventForm.date}, {eventForm.startTime}</span>
                <h3 className="font-display font-bold text-xl leading-tight mt-1.5">{eventForm.title || "Untitled event"}</h3>
                <p className="text-[#666] mt-1">{[eventForm.venue, eventForm.city].filter(Boolean).join(", ")}</p>
                {saved.length > 0 && <p className="font-bold mt-3">From {money(fromUsd(Math.min(...saved.map((p) => p.price)), priceCurrency), priceCurrency)}</p>}
              </div>
            </div>
          </div>
        )}

        {step !== "publish" && (
          <div className="flex items-center justify-between gap-3 border-t border-[#e4e4e4] pt-5">
            {step === "page" ? <span /> : (
              <button type="button" className={btnOutline} onClick={() => setStep(STEPS[STEPS.findIndex((s) => s.id === step) - 1].id)}>Back</button>
            )}
            <button type="button" disabled={saving} onClick={() => void save(STEPS[STEPS.findIndex((s) => s.id === step) + 1].id)} className={`${btnPrimary} py-3.5 px-8 text-sm`}>
              {saving ? "Saving…" : "Save and continue"}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}

/** Tickets sold — opens the event's package breakdown. */
function SoldLink({ id, sold }: { id: string; sold: number }) {
  const { navigate } = useAdmin();
  if (!sold) return <span className="font-bold">0</span>;
  return (
    <button
      type="button"
      title="See tickets by package"
      onClick={() => navigate(`/admin/tickets/by-event?event=${encodeURIComponent(id)}`)}
      className="font-bold underline decoration-[#cfcfcf] underline-offset-2 hover:decoration-black cursor-pointer"
    >
      {sold}
    </button>
  );
}
