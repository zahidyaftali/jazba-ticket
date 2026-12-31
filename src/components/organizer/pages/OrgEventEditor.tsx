import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Calendar, Check, Clock, EyeOff, Globe, HelpCircle, Image as ImageIcon, LayoutTemplate, Link2, ListChecks, Loader2, MapPin, Mic2, Plus, Send, Trash2, TriangleAlert, Undo2, X,
} from "lucide-react";
import { categories } from "../../../data";
import { looseName } from "../../../organizerLookup";
import { eventPath, type AgendaEntry, type EventItem } from "../../../types";
import { notifyOrganizerEmail, saveOrganizerEvent } from "../../../services/organizerService";
import { listOrgRequests, saveEventTickets, type OrgRequest } from "../../../services/organizerToolsService";
import { btnOutline, btnPrimary, fmtDateTime, fromUsd, money } from "../../admin/ui";
import { ImageUrlField, MediaPickButton } from "../../admin/media/ImageField";
import {
  EventPackagesPanel, convertRows, packageRows, packagesError, packagesFromRows, priceCurrencyOf, savedPackages, type PackageRow,
} from "../../admin/pages/EventPackages";
import { ChoiceCard, CoverCard, EditCard, F, OptionalSection, SaveBar, StepRail, StepTitle, editInput, useUnsavedWarning } from "../../admin/pages/eventEditorUi";
import SeatingStep from "../../admin/seating/SeatingStep";
import { layoutIssues, useLayout } from "../../admin/seating/useLayout";
import { useOrg } from "../OrganizerContext";
import { canDelete, canEdit, phaseOf } from "../orgUi";
import { useEventActions } from "../useEventActions";
import { hasFormattedDescription } from "../../../../api/_lib/codeEvents";
import { descriptionText } from "../../../../api/_lib/descriptionText";
import { DescriptionView } from "../../../descriptionHtml";
import DescriptionField from "../../admin/DescriptionField";

// An organiser's event editor: the same steps and cards as the Jazba team's
// (admin/pages/EventsPage.tsx), with an organiser's limits. They can't publish
// (they send the event for review). Tickets and seating of their own events
// are theirs to change, unless the Jazba team asked to approve ticket changes
// first (Admin → Organisers).

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const BLANK = {
  title: "",
  category: "music",
  description: "",
  highlightsText: "",
  bannerImage: "",
  layoutImage: "",
  gallery: [] as string[],
  isoDate: "",
  startTime: "19:00",
  endTime: "23:00",
  venue: "",
  city: "",
  country: "Pakistan",
  mapUrl: "",
  transportText: "",
  parkingText: "",
  accessText: "",
  agenda: [] as AgendaEntry[],
  lineup: [] as { name: string; role: string; avatar: string; bio: string }[],
  faqs: [] as { question: string; answer: string }[],
  /** "link": on sale to people with the link only: not listed, followers not told. */
  visibility: "public" as "public" | "link",
};
type Form = typeof BLANK;
type ListKey = "agenda" | "lineup" | "faqs";

type Step = "page" | "tickets" | "seating" | "review";

const lines = (t: string) =>
  t
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);

/** "20 Jul" + "2026" → "2026-07-20" (blank when it can't be read). */
function isoFrom(date?: string, year?: string): string {
  const m = String(date || "").match(/(\d{1,2})\s+([A-Za-z]{3})/);
  if (!m) return "";
  const mo = MONTHS_SHORT.findIndex((x) => x.toLowerCase() === m[2].toLowerCase());
  if (mo < 0 || !/^\d{4}$/.test(String(year || ""))) return "";
  return `${year}-${String(mo + 1).padStart(2, "0")}-${String(Number(m[1])).padStart(2, "0")}`;
}

function formFrom(e: any): Form {
  return {
    title: e.title || "",
    category: e.category || "music",
    description: e.description || "",
    highlightsText: (e.highlights || []).join("\n"),
    bannerImage: e.bannerImage || e.image || "",
    layoutImage: e.layoutImage || "",
    gallery: e.gallery || [],
    isoDate: isoFrom(e.date, e.year),
    startTime: e.startTime || "19:00",
    endTime: e.endTime || "",
    venue: e.venue || "",
    city: e.city || "",
    country: e.country || "",
    mapUrl: e.venueInfo?.mapUrl || "",
    transportText: (e.venueInfo?.transport || []).join("\n"),
    parkingText: (e.venueInfo?.parking || []).join("\n"),
    accessText: (e.venueInfo?.access || []).join("\n"),
    agenda: e.agenda || [],
    lineup: e.lineup || [],
    faqs: e.faqs || [],
    visibility: e.visibility === "link" ? "link" : "public",
  };
}

/** The tickets as typed: packages, their currency and the event's limit. */
interface TicketForm {
  rows: PackageRow[];
  currency: string;
  capacity: number;
}
function ticketsFrom(e?: any): TicketForm {
  const currency = priceCurrencyOf(e, "GBP");
  return { rows: packageRows(savedPackages(e as EventItem | undefined), currency), currency, capacity: Math.max(0, Math.floor(Number(e?.capacity) || 0)) };
}

export default function OrgEventEditor({ eventId }: { eventId?: string }) {
  const { events, eventsLoading, org, orgUid, navigate, notify, fail, reload, report, actingAsAdmin, access, toolOrgId } = useOrg();
  // Organisers set their own ticket types, prices and capacity, saved by the
  // server. If the Jazba team set this organiser to ask first, a change on
  // an event that has been on sale waits for their approval
  // (api/_lib/organizerAccess.ts). An admin in this portal saves them
  // with the rest of the event.
  const ticketsViaServer = !actingAsAdmin;
  const existing = eventId ? events.find((e) => e.id === eventId) : undefined;
  const wasOnSale = !!existing && (existing.status === "published" || existing.everPublished === true);
  const needsApproval = ticketsViaServer && wasOnSale && access.tickets !== "direct";
  const soldByPackage = useMemo(() => {
    const sold: Record<string, number> = {};
    for (const [id, t] of Object.entries(report?.events.find((e) => e.id === eventId)?.availability?.tiers || {})) sold[id] = t.sold;
    return sold;
  }, [report, eventId]);

  const [step, setStepState] = useState<Step>(() => (eventId && (["page", "tickets", "seating", "review"] as Step[]).find((s) => s === new URLSearchParams(window.location.search).get("step"))) || "page");
  const [form, setForm] = useState<Form>(() => (existing ? formFrom(existing) : { ...BLANK, city: org.location?.split(",")[0] || "" }));
  /** The form as last saved, to tell whether anything changed. */
  const [baseline, setBaseline] = useState(() => JSON.stringify(form));
  // Tickets are only written when they were changed here, so saving anything
  // else leaves an event's prices exactly as they are.
  const [tickets, setTickets] = useState<TicketForm>(() => ticketsFrom(existing));
  const [ticketsTouched, setTicketsTouched] = useState(false);
  const [loadedFor, setLoadedFor] = useState(existing ? eventId : "");
  const [openCards, setOpenCards] = useState<string[]>(eventId ? [] : ["name", "when", "about"]);
  const [saving, setSaving] = useState<"" | "save" | "submit">("");
  const [error, setError] = useState("");
  /** A ticket change for this event still waiting for the Jazba team. */
  const [ticketRequest, setTicketRequest] = useState<OrgRequest | null>(null);
  const act = useEventActions();
  const layout = useLayout(existing && canEdit(existing) ? eventId : undefined);

  const loadRequest = useCallback(async () => {
    if (!eventId || !ticketsViaServer) return;
    const list = await listOrgRequests(toolOrgId).catch(() => null);
    if (list) setTicketRequest(list.find((r) => r.type === "tickets" && r.eventId === eventId && (r.status === "open" || r.status === "processing")) || null);
  }, [eventId, ticketsViaServer, toolOrgId]);
  useEffect(() => {
    void loadRequest();
  }, [loadRequest]);

  // The event list may still be loading when the editor opens.
  if (eventId && existing && loadedFor !== eventId) {
    const f = formFrom(existing);
    setForm(f);
    setBaseline(JSON.stringify(f));
    setTickets(ticketsFrom(existing));
    setLoadedFor(eventId);
  }

  const isDirty = JSON.stringify(form) !== baseline || ticketsTouched || layout.dirty;
  useUnsavedWarning(isDirty);

  if (eventId && !existing) {
    return (
      <div className="py-24 text-center">
        {eventsLoading ? (
          <Loader2 className="w-6 h-6 animate-spin mx-auto" />
        ) : (
          <>
            <p className="font-bold">This event could not be found.</p>
            <button type="button" className={`${btnOutline} mt-4`} onClick={() => navigate("/organizer/events")}>Back to events</button>
          </>
        )}
      </div>
    );
  }
  if (existing && !canEdit(existing)) {
    return (
      <div className="py-24 text-center text-[15px]">
        <p className="font-bold">This event is {existing.status} and can’t be edited.</p>
        <p className="text-[#666] mt-1">Email info@jazbatickets.com if something needs changing.</p>
        <button type="button" className={`${btnOutline} mt-4`} onClick={() => navigate(`/organizer/events/view/${encodeURIComponent(existing.id)}`)}>Event dashboard</button>
      </div>
    );
  }

  const status: string = existing?.status || "draft";
  const isDraft = status === "draft";
  const isLive = status === "published";
  const isPast = !!existing && phaseOf(existing).id === "past";
  const steps: { id: Step; label: string }[] = [
    { id: "page", label: "Event page" },
    { id: "tickets", label: "Tickets" },
    { id: "seating", label: "Seating" },
    { id: "review", label: isDraft ? "Send for review" : isLive ? "On sale" : "In review" },
  ];
  const stepAfter = steps[steps.findIndex((s) => s.id === step) + 1];
  const setStep = (next: Step) => {
    setStepState(next);
    window.scrollTo({ top: 0 });
  };

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const addRow = (k: ListKey) =>
    setForm((f) => ({ ...f, [k]: [...(f[k] as any[]), k === "agenda" ? { time: "", title: "", desc: "" } : k === "lineup" ? { name: "", role: "", avatar: "", bio: "" } : { question: "", answer: "" }] }) as Form);
  const setRow = (k: ListKey, i: number, field: string, value: string) => setForm((f) => ({ ...f, [k]: (f[k] as any[]).map((r, j) => (j === i ? { ...r, [field]: value } : r)) }) as Form);
  const removeRow = (k: ListKey, i: number) => setForm((f) => ({ ...f, [k]: (f[k] as any[]).filter((_, j) => j !== i) }) as Form);
  const changeTickets = (patch: Partial<TicketForm>) => {
    setTickets((t) => ({ ...t, ...patch }));
    setTicketsTouched(true);
  };

  const saved = savedPackages(existing as EventItem | undefined);
  const seatIssues = layoutIssues(layout, saved);

  // ---- What the event still needs before it can be reviewed ----
  const missing: { text: string; step: Step; card?: string; blocking: boolean }[] = [
    { ok: !!form.title.trim(), text: "Add the event name.", step: "page" as Step, card: "name", blocking: true },
    { ok: descriptionText(form.description).trim().length >= 20, text: "Add a description, at least a couple of sentences.", step: "page" as Step, card: "about", blocking: true },
    { ok: !!form.bannerImage.trim(), text: "Add a cover picture.", step: "page" as Step, blocking: true },
    { ok: !!form.isoDate, text: "Add the date.", step: "page" as Step, card: "when", blocking: true },
    { ok: !!form.startTime, text: "Add the start time.", step: "page" as Step, card: "when", blocking: true },
    { ok: !!form.venue.trim(), text: "Add the venue.", step: "page" as Step, card: "when", blocking: true },
    { ok: !!form.city.trim(), text: "Add the city.", step: "page" as Step, card: "when", blocking: true },
    // Organisers may leave the ticket types to the Jazba team's review.
    { ok: tickets.rows.length > 0, text: actingAsAdmin ? "Add at least one ticket package." : "No tickets yet. Add them, or leave them to the Jazba team’s review.", step: "tickets" as Step, blocking: actingAsAdmin },
    {
      ok: !tickets.rows.length || tickets.capacity > 0 || tickets.rows.every((r) => Number(r.quantity) > 0),
      text: "No ticket limit yet. Set how many you’ll sell in total, or for every package.",
      step: "tickets" as Step,
      blocking: actingAsAdmin,
    },
    ...seatIssues.blocking.map((text) => ({ ok: false, text, step: "seating" as Step, blocking: true })),
    ...seatIssues.notes.map((text) => ({ ok: false, text, step: "seating" as Step, blocking: false })),
  ].filter((m) => !m.ok);

  const payload = (ticketOptions: ReturnType<typeof packagesFromRows>) => {
    const [y, m, d] = form.isoDate ? form.isoDate.split("-").map(Number) : [0, 0, 0];
    const fromPrice = ticketOptions.length ? Math.min(...ticketOptions.map((o) => o.price)) : 0;
    // Organisers' ticket changes go through the server (see above).
    const ticketFields =
      ticketsViaServer || !ticketsTouched
        ? {}
        : {
            capacity: tickets.capacity,
            price: fromPrice,
            ticketOptions,
            // Older screens read these; the ticket types above are what's sold.
            tierPrices: { general: fromPrice },
            priceCurrency: tickets.currency,
          };
    // An event can be presented under another name than the organiser's
    // (e.g. co-presented and billed as Jazba Entertainment): keep that name,
    // logo and bio as they are. New events and events already under this
    // organiser's own name take the profile's current details.
    // Where / when changed in this editor: the display texts follow, and the
    // site then shows these values even for an event that is also in code.
    const fullDateText = form.isoDate ? `${d} ${MONTHS_LONG[m - 1]} ${y}` : "";
    const whereWhen = {
      fullDate: fullDateText,
      startTime: form.startTime,
      endTime: form.endTime,
      venue: form.venue.trim(),
      city: form.city.trim(),
      country: form.country.trim(),
    };
    const movedOrRetimed =
      !!existing && (Object.keys(whereWhen) as (keyof typeof whereWhen)[]).some((k) => String(existing[k] ?? "") !== String(whereWhen[k] ?? ""));
    const display = movedOrRetimed
      ? {
          location: [whereWhen.venue, whereWhen.city].filter(Boolean).join(", "),
          time: whereWhen.startTime ? (whereWhen.endTime ? `${whereWhen.startTime} to ${whereWhen.endTime}` : whereWhen.startTime) : "",
          whereWhenEditedAt: new Date().toISOString(),
        }
      : {};
    const ownName = !existing?.organizerName || looseName(existing.organizerName) === looseName(org.companyName);
    const presenter = ownName
      ? { organizerName: org.companyName, organizerImage: org.logoUrl || "", organizerBio: String(org.description || "").slice(0, 400) }
      : {};
    return {
      title: form.title.trim().slice(0, 200),
      category: form.category,
      description: form.description.trim(),
      highlights: lines(form.highlightsText),
      bannerImage: form.bannerImage.trim(),
      image: form.bannerImage.trim(),
      layoutImage: form.layoutImage.trim(),
      gallery: form.gallery,
      date: form.isoDate ? `${d} ${MONTHS_SHORT[m - 1]}` : "TBA",
      year: form.isoDate ? String(y) : "",
      fullDate: fullDateText,
      startTime: form.startTime,
      endTime: form.endTime,
      venue: form.venue.trim(),
      city: form.city.trim(),
      country: form.country.trim(),
      venueInfo: { mapUrl: form.mapUrl.trim(), transport: lines(form.transportText), parking: lines(form.parkingText), access: lines(form.accessText) },
      ...ticketFields,
      ...display,
      agenda: form.agenda.filter((a) => a.time.trim() || a.title.trim()),
      lineup: form.lineup.filter((l) => l.name.trim()),
      faqs: form.faqs.filter((f) => f.question.trim()),
      visibility: form.visibility,
      organizerId: orgUid,
      ...presenter,
    };
  };

  /** Saves the event and its tickets. `next`: the step to go to afterwards;
   *  `submit`: send it to the Jazba team in the same go. */
  const save = async (next?: Step, submit = false) => {
    setError("");
    const stop = (message: string, at: Step, card?: string) => {
      setError(message);
      fail(message);
      if (card) setOpenCards((l) => [...new Set([...l, card])]);
      setStep(at);
    };
    if (!form.title.trim()) return stop("Add the event name first.", "page", "name");
    if (submit || !isDraft) {
      const first = missing.find((m) => m.blocking);
      if (first) return stop(first.text, first.step, first.card);
    }
    const ticketOptions = packagesFromRows(tickets.rows, tickets.currency);
    if (ticketsTouched) {
      const problem = packagesError(tickets.rows, tickets.currency);
      if (problem) return stop(problem, "tickets");
      // Quantities can't go below what's sold (the server checks this too).
      for (const o of ticketOptions) {
        const sold = soldByPackage[o.id] || 0;
        if (o.capacity && o.capacity < sold) return stop(`${o.name}: ${sold} are sold already, so the quantity can’t be lower than that.`, "tickets");
      }
      const soldTotal = (Object.values(soldByPackage) as number[]).reduce((s, n) => s + n, 0);
      if (tickets.capacity > 0 && tickets.capacity < soldTotal) return stop(`${soldTotal} tickets are sold already, so the total can’t be lower than that.`, "tickets");
      if (ticketsViaServer && !ticketOptions.length) return stop(savedPackages(existing as EventItem | undefined).length ? "An event needs at least one ticket package." : "Add a ticket package first. The total is saved with it.", "tickets");
    }

    const nextStatus = submit ? "pending" : status;
    const pageChanged = JSON.stringify(form) !== baseline || layout.dirty;
    setSaving(submit ? "submit" : "save");
    let id = eventId || "";
    // The map first: an event must never go on sale without its seats.
    const layoutChanged = layout.dirty;
    if (layoutChanged) {
      try {
        await layout.save();
      } catch (err: any) {
        setSaving("");
        return stop(err?.message || "The seating map couldn’t be saved.", "seating");
      }
    }
    try {
      id = await saveOrganizerEvent(eventId || null, {
        ...payload(ticketOptions),
        status: nextStatus,
        ...(submit ? { submittedAt: new Date().toISOString() } : {}),
      });
    } catch (err) {
      console.error("Saving event failed:", err);
      setError("Couldn’t save the event. Please check the details and try again.");
      fail("Couldn’t save the event.");
      setSaving("");
      return;
    }
    setBaseline(JSON.stringify(form));

    // An organiser's ticket types: saved by the server, at once or as a
    // request for the Jazba team (see ticketsViaServer above).
    let ticketNote = "";
    let ticketError = "";
    let asked = false;
    if (ticketsTouched && ticketsViaServer) {
      try {
        const r = await saveEventTickets({ eventId: id, ticketOptions: ticketOptions.map((o) => ({ ...o })), capacity: tickets.capacity, priceCurrency: tickets.currency }, toolOrgId);
        if (r.changed && !r.applied) {
          asked = true;
          ticketNote = " Your ticket changes were sent to the Jazba team for approval. We’ll email you.";
        }
      } catch (err: any) {
        ticketError = err?.message || "Please try again.";
      }
    }

    if (submit) notifyOrganizerEmail("event-submitted", { eventId: id });
    // A live link-only event made public: followers hear about it now.
    if (nextStatus === "published" && existing?.visibility === "link" && form.visibility === "public") {
      notifyOrganizerEmail("event-public", { eventId: id });
    }
    await reload();
    setSaving("");
    if (ticketError) return stop(`The event was saved, but not the ticket changes: ${ticketError}`, "tickets");
    if (ticketsTouched) {
      // Waiting for approval: show what's on sale now. Otherwise saved
      // packages keep their ids from now on, whatever they're renamed to.
      setTickets(asked ? ticketsFrom(existing) : { ...tickets, rows: packageRows(ticketOptions, tickets.currency) });
      setTicketsTouched(false);
      if (asked) void loadRequest();
    }
    notify(
      (submit
        ? "Sent for review. We’ll email you as soon as it’s live."
        : !eventId
          ? "Event saved as a draft."
          : asked && !pageChanged
            ? ""
            : isLive
              ? "Changes saved. They’re live on your event page."
              : "Changes saved.") + (asked && !pageChanged && !submit ? ticketNote.trim() : ticketNote),
    );
    if (submit) navigate(`/organizer/events/view/${encodeURIComponent(id)}`);
    else if (!eventId) navigate(`/organizer/events/edit/${encodeURIComponent(id)}?step=tickets`);
    else if (next) setStep(next);
  };

  // ---- How the page reads ----
  const busy = !!saving || !!act.working;
  const [iy, im, id_] = form.isoDate ? form.isoDate.split("-").map(Number) : [0, 0, 0];
  const dateText = form.isoDate ? `${id_} ${MONTHS_LONG[im - 1]} ${iy}` : "";
  const whenText = dateText ? [dateText, form.startTime].filter(Boolean).join(", ") : "No date yet";
  const place = [form.venue, form.city].filter(Boolean).join(", ");
  const pageDone = !!eventId && !missing.some((m) => m.step === "page");
  const countOf = (n: number, one: string, many = `${one}s`) => (n ? `${n} ${n === 1 ? one : many}` : "");
  const railNotes: Record<Step, string> = {
    page: pageDone ? "Name, date and place added" : "Name, date and place",
    tickets: countOf(tickets.rows.length, "package") || "Packages and prices",
    seating: layout.enabled ? "Buyers choose their seats" : "No seat numbers",
    review: isDraft ? "Jazba checks it first" : isLive ? "On the site" : "With the Jazba team",
  };
  const toggleCard = (id: string, on?: boolean) => setOpenCards((l) => ((on ?? !l.includes(id)) ? [...l.filter((x) => x !== id), id] : l.filter((x) => x !== id)));
  const card = (id: string) => ({ open: openCards.includes(id), onOpen: () => toggleCard(id, true), onDone: eventId ? () => toggleCard(id, false) : undefined });
  const section = (id: string) => ({ open: openCards.includes(id), onToggle: () => toggleCard(id) });
  const leave = () => {
    if (isDirty && !window.confirm("Leave without saving your changes?")) return;
    navigate(eventId ? `/organizer/events/view/${encodeURIComponent(eventId)}` : "/organizer/events");
  };
  const cover = <CoverCard value={form.bannerImage} folder="partners" onChange={(v) => set("bannerImage", v)} />;
  const smallAdd = "inline-flex items-center gap-2 h-10 px-4 bg-white border border-black text-[13px] font-bold cursor-pointer hover:bg-[#f7f7f7]";
  const rowRemove = "w-10 h-10 shrink-0 flex items-center justify-center text-[#7a2f2f] hover:bg-[#f7ecec] cursor-pointer";
  const dangerLink = "inline-flex items-center gap-2 h-11 px-4 text-sm font-bold text-[#7a2f2f] hover:bg-[#f7ecec] cursor-pointer disabled:opacity-50";

  return (
    <div className="flex flex-col text-left min-h-[calc(100vh-88px)] lg:min-h-[calc(100vh-96px)]">
      <div className="flex-1 flex flex-col lg:flex-row lg:items-start gap-6 lg:gap-8 pb-8">
        <StepRail
          title={form.title || "Untitled event"}
          when={whenText}
          status={!existing ? "New event" : isLive && !isPast && existing.visibility === "link" ? "On sale, link only" : phaseOf(existing).label}
          live={isLive && !isPast}
          viewHref={existing ? eventPath(existing as EventItem) : ""}
          steps={steps.map((s) => ({ ...s, note: railNotes[s.id], done: s.id === "page" ? pageDone : s.id === "tickets" ? saved.length > 0 && !ticketsTouched : s.id === "seating" ? layout.state === "ready" && !layout.dirty && (layout.enabled ? !seatIssues.blocking.length : isLive) : isLive, locked: !eventId && s.id !== "page" }))}
          current={step}
          onStep={(id) => setStep(id as Step)}
          onBack={leave}
          backLabel={eventId ? "Event dashboard" : "All events"}
        />

        <form
          id="org-event-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void save();
          }}
          className={`min-w-0 flex-1 text-sm space-y-5 ${step === "seating" ? "" : "max-w-[800px]"}`}
        >
          {error && <div role="alert" className="bg-[#f7ecec] text-[#7a2f2f] text-[15px] font-bold px-5 py-4">{error}</div>}
          {existing?.reviewNote && isDraft && (
            <div className="bg-[#fff8c2] border border-[#e6d200] px-5 py-4 flex items-start gap-3 text-[15px]">
              <TriangleAlert className="w-5 h-5 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">The Jazba team asked for changes</p>
                <p className="mt-0.5 whitespace-pre-line">{existing.reviewNote}</p>
              </div>
            </div>
          )}

          {/* ── 1. The event page ── */}
          {step === "page" && (
            <>
              <StepTitle title="Event page" note={eventId ? "This is what buyers see. Click any part to change it." : "Start with the basics. You can change everything later."} />
              {eventId && cover}

              <EditCard
                title="Name and type"
                {...card("name")}
                summary={
                  <>
                    <span className="block text-[13px] text-[#666]">{categories.find((c) => c.id === form.category)?.name || form.category}</span>
                    <span className="block font-display font-bold text-[26px] leading-tight mt-1 break-words">{form.title || "Add the event name"}</span>
                  </>
                }
              >
                <F label="Event name"><input className={editInput} value={form.title} maxLength={200} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Sufi Night with Abida Parveen" /></F>
                <F label="Type of event" className="max-w-sm">
                  <select value={form.category} onChange={(e) => set("category", e.target.value)} className={editInput}>
                    {categories.filter((c) => c.id !== "all").map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </F>
              </EditCard>

              <EditCard
                title="Date and place"
                {...card("when")}
                summary={
                  <span className="grid sm:grid-cols-2 gap-5">
                    <span className="flex items-start gap-3">
                      <Calendar className="w-5 h-5 shrink-0 mt-0.5" />
                      <span>
                        <span className="block text-[15px] font-bold">{dateText || "Add the date"}</span>
                        <span className="block text-[13px] text-[#666] mt-0.5">{[form.startTime, form.endTime].filter(Boolean).join(" to ")}</span>
                      </span>
                    </span>
                    <span className="flex items-start gap-3">
                      <MapPin className="w-5 h-5 shrink-0 mt-0.5" />
                      <span>
                        <span className="block text-[15px] font-bold">{form.venue || "Add the venue"}</span>
                        <span className="block text-[13px] text-[#666] mt-0.5">{[form.city, form.country].filter(Boolean).join(", ")}</span>
                      </span>
                    </span>
                  </span>
                }
              >
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  <F label="Date" className="col-span-2 sm:col-span-1"><input type="date" className={editInput} value={form.isoDate} onChange={(e) => set("isoDate", e.target.value)} /></F>
                  <F label="Starts"><input type="time" className={editInput} value={form.startTime} onChange={(e) => set("startTime", e.target.value)} /></F>
                  <F label="Ends"><input type="time" className={editInput} value={form.endTime} onChange={(e) => set("endTime", e.target.value)} /></F>
                </div>
                <div className="grid sm:grid-cols-3 gap-4">
                  <F label="Venue"><input className={editInput} value={form.venue} onChange={(e) => set("venue", e.target.value)} placeholder="e.g. Alhamra Hall" /></F>
                  <F label="City"><input className={editInput} value={form.city} onChange={(e) => set("city", e.target.value)} placeholder="e.g. Lahore" /></F>
                  <F label="Country"><input className={editInput} value={form.country} onChange={(e) => set("country", e.target.value)} /></F>
                </div>
              </EditCard>

              <EditCard
                title="About this event"
                {...card("about")}
                summary={
                  <>
                    <span className="block font-display font-bold text-lg">About this event</span>
                    <span className={`block text-[15px] mt-1.5 leading-relaxed line-clamp-4 ${form.description ? "text-[#333]" : "text-[#666]"}`}>{form.description ? <DescriptionView inline value={form.description} formatted={hasFormattedDescription(eventId || "")} /> : "Tell people what to expect."}</span>
                  </>
                }
              >
                <F label="Description" group><DescriptionField value={form.description} onChange={(html) => set("description", html)} formatted={hasFormattedDescription(eventId || "")} placeholder="What’s the event, who’s performing, and why should people come?" /></F>
              </EditCard>

              {!eventId && cover}

              <section aria-label="More sections" className="bg-white border border-[#e4e4e4]">
                <div className="px-6 py-5">
                  <h3 className="font-display font-bold text-lg">Add more to your page</h3>
                  <p className="text-[13px] text-[#666] mt-1">All optional. A section shows on the page only once you fill it in.</p>
                </div>
                <div className="divide-y divide-[#e4e4e4] border-t border-[#e4e4e4]">
                  <OptionalSection icon={Mic2} title="Performers" note="Who is on stage" count={countOf(form.lineup.length, "performer")} {...section("lineup")}>
                    {form.lineup.map((row, i) => (
                      <div key={i} className="bg-white border border-[#e4e4e4] p-4 flex items-start gap-3">
                        <div className="w-16 shrink-0 text-center">
                          {row.avatar ? <img src={row.avatar} alt="" referrerPolicy="no-referrer" className="w-16 h-16 object-cover bg-[#f2f2f2] mb-1.5" /> : <div className="w-16 h-16 bg-[#f2f2f2] mb-1.5" />}
                          <MediaPickButton folder="partners" label="Photo" className="text-xs font-bold underline cursor-pointer inline-flex items-center gap-1" onSelect={(urls) => setRow("lineup", i, "avatar", urls[0])} />
                        </div>
                        <div className="min-w-0 flex-1 grid sm:grid-cols-2 gap-3">
                          <input aria-label="Performer name" className={editInput} value={row.name} onChange={(e) => setRow("lineup", i, "name", e.target.value)} placeholder="Name" />
                          <input aria-label="What they do" className={editInput} value={row.role} onChange={(e) => setRow("lineup", i, "role", e.target.value)} placeholder="e.g. Singer" />
                          <input aria-label="A line about them" className={`${editInput} sm:col-span-2`} value={row.bio} onChange={(e) => setRow("lineup", i, "bio", e.target.value)} placeholder="A line about them (optional)" />
                        </div>
                        <button type="button" onClick={() => removeRow("lineup", i)} className={rowRemove} title="Remove" aria-label={`Remove ${row.name || "performer"}`}><Trash2 className="w-4 h-4" /></button>
                      </div>
                    ))}
                    <button type="button" onClick={() => addRow("lineup")} className={smallAdd}><Plus className="w-4 h-4" /> Add a performer</button>
                  </OptionalSection>

                  <OptionalSection icon={Clock} title="Running order" note="What happens when" count={countOf(form.agenda.length, "entry", "entries")} {...section("agenda")}>
                    {form.agenda.map((row, i) => (
                      <div key={i} className="flex items-start gap-3 bg-white border border-[#e4e4e4] p-4">
                        <div className="min-w-0 flex-1 grid sm:grid-cols-3 gap-3">
                          <input aria-label="Time" className={editInput} value={row.time} onChange={(e) => setRow("agenda", i, "time", e.target.value)} placeholder="7:30 PM" />
                          <input aria-label="What happens" className={`${editInput} sm:col-span-2`} value={row.title} onChange={(e) => setRow("agenda", i, "title", e.target.value)} placeholder="e.g. Doors open" />
                          <input aria-label="Details" className={`${editInput} sm:col-span-3`} value={row.desc} onChange={(e) => setRow("agenda", i, "desc", e.target.value)} placeholder="Details (optional)" />
                        </div>
                        <button type="button" onClick={() => removeRow("agenda", i)} className={rowRemove} title="Remove" aria-label="Remove entry"><Trash2 className="w-4 h-4" /></button>
                      </div>
                    ))}
                    <button type="button" onClick={() => addRow("agenda")} className={smallAdd}><Plus className="w-4 h-4" /> Add a time</button>
                  </OptionalSection>

                  <OptionalSection icon={ListChecks} title="Highlights" note="Short points shown with ticks" count={countOf(lines(form.highlightsText).length, "highlight")} {...section("highlights")}>
                    <F label="Highlights" hint="One on each line."><textarea className={`${editInput} h-32`} value={form.highlightsText} onChange={(e) => set("highlightsText", e.target.value)} placeholder={"Live band\nFood stalls\nFamily friendly"} /></F>
                  </OptionalSection>

                  <OptionalSection icon={ImageIcon} title="Photos" note="Pictures from past shows" count={countOf(form.gallery.length, "photo")} {...section("gallery")}>
                    {form.gallery.length > 0 && (
                      <div className="grid grid-cols-3 sm:grid-cols-5 gap-3">
                        {form.gallery.map((src, i) => (
                          <div key={`${i}-${src}`} className="relative aspect-square">
                            <img src={src} alt="" className="w-full h-full object-cover bg-[#f2f2f2]" referrerPolicy="no-referrer" />
                            <button type="button" title="Remove photo" aria-label="Remove photo" onClick={() => set("gallery", form.gallery.filter((_, j) => j !== i))} className="absolute top-1 right-1 w-7 h-7 bg-black text-white flex items-center justify-center cursor-pointer"><X className="w-4 h-4" /></button>
                          </div>
                        ))}
                      </div>
                    )}
                    <MediaPickButton multiple folder="partners" label="Add photos" className={smallAdd} onSelect={(urls) => set("gallery", [...form.gallery, ...urls.filter((u) => !form.gallery.includes(u))])} />
                  </OptionalSection>

                  <OptionalSection icon={HelpCircle} title="Questions and answers" note="Age limit, parking, food, dress code" count={countOf(form.faqs.length, "question")} {...section("faqs")}>
                    {form.faqs.map((row, i) => (
                      <div key={i} className="flex items-start gap-3 bg-white border border-[#e4e4e4] p-4">
                        <div className="min-w-0 flex-1 space-y-3">
                          <input aria-label="Question" className={editInput} value={row.question} onChange={(e) => setRow("faqs", i, "question", e.target.value)} placeholder="e.g. Is there parking?" />
                          <textarea aria-label="Answer" className={`${editInput} h-20`} value={row.answer} onChange={(e) => setRow("faqs", i, "answer", e.target.value)} placeholder="Answer" />
                        </div>
                        <button type="button" onClick={() => removeRow("faqs", i)} className={rowRemove} title="Remove" aria-label="Remove question"><Trash2 className="w-4 h-4" /></button>
                      </div>
                    ))}
                    <button type="button" onClick={() => addRow("faqs")} className={smallAdd}><Plus className="w-4 h-4" /> Add a question</button>
                  </OptionalSection>

                  <OptionalSection icon={MapPin} title="Map, directions and access" note="A live map, how to get there and step-free access" count={form.mapUrl.trim() || form.transportText.trim() || form.parkingText.trim() || form.accessText.trim() ? "Added" : ""} {...section("map")}>
                    <F label="Venue address or Google Maps link"><input className={editInput} value={form.mapUrl} onChange={(e) => set("mapUrl", e.target.value)} placeholder="e.g. Alhamra Arts Council, Mall Road, Lahore" /></F>
                    <div className="grid sm:grid-cols-2 gap-4">
                      <F label="By bus or train" hint="One on each line."><textarea className={`${editInput} h-24`} value={form.transportText} onChange={(e) => set("transportText", e.target.value)} placeholder="Bus: routes 24 and 88 stop at the gates" /></F>
                      <F label="By car" hint="One on each line."><textarea className={`${editInput} h-24`} value={form.parkingText} onChange={(e) => set("parkingText", e.target.value)} placeholder="Parking: on site, opens at 6 PM" /></F>
                    </div>
                    <F label="Access" hint="One on each line. Only what the venue has confirmed."><textarea className={`${editInput} h-24`} value={form.accessText} onChange={(e) => set("accessText", e.target.value)} placeholder={"Step-free entrance on the main road\nWheelchair spaces: email us to book one"} /></F>
                  </OptionalSection>

                  <OptionalSection icon={LayoutTemplate} title="Picture of the venue layout" note="Shows buyers where each area is" count={form.layoutImage ? "Added" : ""} {...section("layout")}>
                    <ImageUrlField label="Layout picture" folder="partners" value={form.layoutImage} onChange={(v) => set("layoutImage", v)} wide />
                  </OptionalSection>
                </div>
              </section>
            </>
          )}

          {/* ── 2. Tickets ── */}
          {step === "tickets" && (
            <>
              <StepTitle title="Tickets" note="Add a package for each kind of ticket you sell. Click one to change it." />
              {needsApproval && !ticketRequest && (
                <p className="bg-[#fffbd6] border border-[#e6d200] px-5 py-4 text-[15px]">
                  <b>The Jazba team approves ticket changes on this event.</b> It has been on sale, so buyers see your changes once they’re approved. We’ll email you.
                </p>
              )}
              {ticketRequest && (
                <div className="bg-[#fffbd6] border border-[#e6d200] px-5 py-4 text-[15px]">
                  <p className="font-bold">A ticket change is waiting for approval</p>
                  <p className="text-[13px] text-[#555] mt-0.5">Sent {fmtDateTime(ticketRequest.createdAt)}</p>
                  {!!ticketRequest.lines?.length && (
                    <ul className="list-disc pl-5 mt-2 text-sm space-y-0.5">
                      {ticketRequest.lines.map((l, i) => <li key={i}>{l}</li>)}
                    </ul>
                  )}
                  <p className="text-[13px] mt-2">Below are the tickets on sale now. {needsApproval ? "Saving new changes replaces this request." : "You can change them yourself here now. If you do, withdraw this request under Requests."}</p>
                </div>
              )}
              <EventPackagesPanel
                rows={tickets.rows}
                currency={tickets.currency}
                capacity={tickets.capacity}
                soldByPackage={soldByPackage}
                onRows={(rows) => changeTickets({ rows })}
                // Switching the currency converts the prices already typed, so they keep their value.
                onCurrency={(next) => changeTickets({ currency: next, rows: convertRows(tickets.rows, tickets.currency, next) })}
                onCapacity={(capacity) => changeTickets({ capacity })}
              />
              <p className="text-[13px] text-[#666]">When a package sells out or closes, your event page shows a waitlist for it.</p>
            </>
          )}

          {/* ── 3. Seating ── */}
          {step === "seating" && eventId && (
            <SeatingStep
              layout={layout}
              packages={saved}
              currency={tickets.currency}
              packagesTouched={ticketsTouched}
              saving={!!saving}
              otherEvents={events.filter((e) => e.id !== eventId && e.seating).map((e) => ({ id: e.id, title: e.title }))}
              onSave={() => void save()}
              onSaveFirst={() => void save("seating").then(() => layout.reload())}
            />
          )}

          {/* ── 4. Review ── */}
          {step === "review" && (
            <>
              <StepTitle
                title={isPast ? "This event has finished" : isLive ? "Your event is on sale" : isDraft ? "Send it for review" : "Your event is in review"}
                note={
                  isPast
                    ? "Its page stays on the site under past events."
                    : isLive
                      ? "Changes you save show on the site straight away."
                      : isDraft
                        ? "The Jazba team checks every event before it goes on sale, usually within a day."
                        : "We’ll email you as soon as it’s live. You can still make changes."
                }
              />
              <div className="bg-white border border-[#e4e4e4] sm:flex">
                {form.bannerImage ? <img src={form.bannerImage} alt="" referrerPolicy="no-referrer" className="w-full sm:w-72 aspect-video object-cover bg-[#f2f2f2] shrink-0 self-start" /> : <div className="w-full sm:w-72 aspect-video bg-[#f2f2f2] shrink-0" />}
                <div className="p-5 min-w-0">
                  <h3 className="font-display font-bold text-xl leading-tight break-words">{form.title || "Untitled event"}</h3>
                  <p className="text-[13px] text-[#666] mt-2">{whenText}</p>
                  <p className="text-[13px] text-[#666]">{place}</p>
                  {saved.length > 0 && <p className="text-[15px] font-bold mt-2">From {money(fromUsd(Math.min(...saved.map((p) => p.price)), tickets.currency), tickets.currency)}</p>}
                </div>
              </div>

              {!isPast &&
                (missing.length > 0 ? (
                  <section className="bg-white border border-[#e4e4e4]">
                    <h3 className="font-display font-bold text-lg px-6 pt-5 pb-3">{isDraft ? "Before you send it" : "Could be better"}</h3>
                    <ul className="divide-y divide-[#e4e4e4] border-t border-[#e4e4e4]">
                      {missing.map((m) => (
                        <li key={m.text}>
                          <button
                            type="button"
                            onClick={() => {
                              if (m.card) toggleCard(m.card, true);
                              setStep(m.step);
                            }}
                            className="w-full flex items-center gap-3 px-6 py-4 text-left cursor-pointer hover:bg-[#fafafa]"
                          >
                            <TriangleAlert className={`w-5 h-5 shrink-0 ${m.blocking ? "text-[#7a2f2f]" : "text-[#b07514]"}`} />
                            <span className="flex-1 text-[15px]">{m.blocking && <b className="text-[#7a2f2f]">Needed: </b>}{m.text}</span>
                            <span className="text-[13px] font-bold underline underline-offset-4 shrink-0">Fix</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : (
                  <p className="bg-[#edf6e8] text-[#2f5d1f] text-[15px] font-bold px-5 py-4 flex items-center gap-3"><Check className="w-5 h-5" /> {isDraft ? "Everything is ready." : "Everything is filled in."}</p>
                ))}

              <div>
                <h3 className="font-display font-bold text-lg mb-3">Who can find it?</h3>
                <div role="radiogroup" aria-label="Who can find it" className="grid sm:grid-cols-2 gap-4">
                  <ChoiceCard checked={form.visibility === "public"} onSelect={() => set("visibility", "public")} icon={Globe} title="Everyone" note="Listed on Jazba Tickets, in search and on your organiser page. Your followers get an email." />
                  <ChoiceCard checked={form.visibility === "link"} onSelect={() => set("visibility", "link")} icon={Link2} title="Only people with the link" note="Not listed, and your followers aren’t told. Good for a test purchase and a door rehearsal first." />
                </div>
              </div>

              {!isLive && <p className="text-[13px] text-[#666]">Jazba Tickets collects the payments and settles with you after the event.</p>}

              {existing && (status === "pending" || isLive || canDelete(existing)) && (
                <div className="flex flex-wrap gap-2 border-t border-[#d9d9d9] pt-5">
                  {status === "pending" && <button type="button" disabled={busy} className={`${btnOutline} h-11 !text-sm`} onClick={() => void act.withdraw(existing)}><Undo2 className="w-4 h-4" /> Withdraw from review</button>}
                  {isLive && <button type="button" disabled={busy} className={dangerLink} onClick={() => act.takeOffSale(existing)}><EyeOff className="w-4 h-4" /> Take off sale</button>}
                  {canDelete(existing) && <button type="button" disabled={busy} className={dangerLink} onClick={() => void act.remove(existing)}><Trash2 className="w-4 h-4" /> Delete event</button>}
                </div>
              )}
            </>
          )}
        </form>
      </div>

      <SaveBar dirty={isDirty} saved={!!eventId}>
        {!isDraft ? (
          <>
            {stepAfter && <span className="hidden sm:block"><button type="button" onClick={() => setStep(stepAfter.id)} className={`${btnOutline} h-11 !text-sm`}>Next: {stepAfter.label}</button></span>}
            <button type="button" disabled={busy || !isDirty} onClick={() => void save()} className={`${btnPrimary} h-11 px-7 !text-sm`}>{saving ? "Saving…" : "Save changes"}</button>
          </>
        ) : step === "review" ? (
          <>
            <span className={isDirty ? "" : "hidden sm:block"}><button type="button" disabled={busy || !isDirty} onClick={() => void save()} className={`${btnOutline} h-11 !text-sm`}>{saving === "save" ? "Saving…" : "Save draft"}</button></span>
            <button type="button" disabled={busy || missing.some((m) => m.blocking)} onClick={() => void save(undefined, true)} className={`${btnPrimary} h-11 px-5 sm:px-7 !text-sm`}><Send className="w-4 h-4" /> {saving === "submit" ? "Sending…" : "Send for review"}</button>
          </>
        ) : (
          <button type="button" disabled={busy} onClick={() => void save(stepAfter?.id)} className={`${btnPrimary} h-11 px-7 !text-sm`}>{saving ? "Saving…" : "Save and continue"}</button>
        )}
      </SaveBar>
    </div>
  );
}
