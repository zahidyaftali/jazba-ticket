import React, { useMemo, useState } from "react";
import { Ban, CircleCheck, Download, Eye, Loader2, RotateCcw, ScanLine, TriangleAlert } from "lucide-react";
import { Booking, TicketPass, updateTicketStatus } from "../../../services/backendService";
import { useAdmin } from "../AdminContext";
import { ticketSeat } from "../../../types";
import { CheckInConflict, checkInPeople } from "../../../scanner/checkIn";
import {
  ActionMenu,
  Badge,
  BoxSearch,
  BoxSelect,
  DataTable,
  EmptyRow,
  PageHeader,
  PASS_STATUS,
  PAYMENT_STATUS,
  StatusBadge,
  Pagination,
  btnDark,
  btnPrimary,
  downloadCsv,
  fmtDateTime,
  overline,
  selectCls,
  tdCls,
  thCls,
  usePaged,
} from "../ui";

/** Door check-in: look up a code, then check guests in. Lists every guest's
 *  ticket too, for all events or (with `eventId`) for one. */
export function CheckInPage({ eventId }: { eventId?: string }) {
  const { data, admin, bookingById, eventInfo, customerFor, tierName, passesFor, peopleOnPass, openBooking, notify, fail, reload } = useAdmin();
  const [code, setCode] = useState("");
  const [lookup, setLookup] = useState<{ booking?: Booking; passes: TicketPass[] } | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | "active" | "scanned" | "cancelled">("all");
  const [eventPick, setEventPick] = useState("all");
  const eventFilter = eventId || (eventPick === "all" ? "" : eventPick);

  const findCode = (e: React.FormEvent) => {
    e.preventDefault();
    const c = code.trim().toLowerCase();
    if (!c) return;
    setNotFound(false);
    // A single pass: its ticket number or QR value.
    const pass = data.tickets.find((t) => t.ticketNumber.toLowerCase() === c || (t.qrCode || "").toLowerCase() === c);
    if (pass) {
      setLookup({ booking: bookingById(pass.bookingId), passes: [pass] });
      return;
    }
    // A whole order: its order number, booking id or barcode.
    const booking = data.bookings.find((b) =>
      [b.orderId, b.bookingNumber, b.id, b.barCode, b.qrCode].some((v) => v && String(v).toLowerCase() === c),
    );
    if (booking) {
      setLookup({ booking, passes: passesFor(booking.id || "").filter((p) => !p.movedTo) });
      return;
    }
    setLookup(null);
    setNotFound(true);
  };

  // Keep the lookup card in sync after a check-in reloads the data.
  const live = lookup
    ? {
        booking: lookup.booking ? bookingById(lookup.booking.id || "") || lookup.booking : undefined,
        passes: lookup.passes.map((p) => data.tickets.find((t) => t.id === p.id) || p),
      }
    : null;

  const setPass = async (ids: string[], next: "active" | "scanned" | "cancelled") => {
    setBusy(ids.join(","));
    try {
      for (const id of ids) await updateTicketStatus(id, next);
      notify(next === "scanned" ? `${ids.length} checked in.` : `Ticket${ids.length > 1 ? "s" : ""} updated.`);
      await reload();
    } catch {
      fail("Failed to update the ticket.");
    } finally {
      setBusy(null);
    }
  };

  /** Let some of a group pass's people in now; the rest can come later. */
  const admitPeople = async (p: TicketPass, people: number) => {
    setBusy(p.id!);
    try {
      await checkInPeople([p.id!], peopleOnPass(p).total, people, admin.email || "admin portal");
      notify(`${people} ${people === 1 ? "person" : "people"} checked in.`);
      await reload();
    } catch (err) {
      fail(err instanceof CheckInConflict ? err.message : "Failed to check in.");
    } finally {
      setBusy(null);
    }
  };

  const rows = useMemo(
    () =>
      data.tickets
        // A ticket sent on (or taken back) is listed once, under its new number.
        .filter((t) => !t.movedTo && (!eventId || t.eventId === eventId))
        .map((t) => {
          const b = bookingById(t.bookingId);
          const buyer = b ? customerFor(b) : null;
          return { t, b, info: eventInfo(t.eventId, b), c: t.transferredTo ? { ...(buyer || {}), name: t.holderName || "Guest", email: t.transferredTo, phone: "" } : buyer };
        })
        .sort((a, b) => (b.b?.createdAt || "").localeCompare(a.b?.createdAt || "") || a.t.ticketNumber.localeCompare(b.t.ticketNumber, undefined, { numeric: true })),
    [data.tickets, bookingById, eventInfo, customerFor, eventId],
  );
  const eventsWithPasses = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) m.set(r.t.eventId, r.info.title);
    return [...m.entries()];
  }, [rows]);

  const q = query.trim().toLowerCase();
  const filtered = rows.filter(({ t, info, c }) => {
    if (status !== "all" && t.status !== status) return false;
    if (eventFilter && t.eventId !== eventFilter) return false;
    if (!q) return true;
    return [t.ticketNumber, t.bookingId, info.title, c?.name, c?.email].filter(Boolean).some((v) => String(v).toLowerCase().includes(q));
  });
  const paged = usePaged(filtered, [q, status, eventFilter]);
  const count = (s: typeof status) => rows.filter((r) => s === "all" || r.t.status === s).length;

  const exportCsv = () =>
    downloadCsv(`jazba-attendees-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Ticket no.", "Order", "Event", "Package", "Seat", "Name", "Email", "Phone", "Status", "People in", "Checked in at"],
      ...filtered.map(({ t, b, info, c }) => {
        const n = peopleOnPass(t);
        return [t.ticketNumber, t.bookingId, info.title, b ? tierName(b) : "", b ? ticketSeat(b) : "", c?.name || "", c?.email || "", c?.phone || "", PASS_STATUS[t.status]?.label || t.status, `${n.inside} of ${n.total}`, t.scannedAt && n.inside ? fmtDateTime(t.scannedAt) : ""];
      }),
    ]);

  const lookupInfo = live?.booking ? eventInfo(live.booking.eventId, live.booking) : live?.passes[0] ? eventInfo(live.passes[0].eventId) : null;
  const lookupCustomer = live?.booking ? customerFor(live.booking) : null;
  const openIds = live ? live.passes.filter((p) => p.status === "active").map((p) => p.id!) : [];

  return (
    <div>
      <PageHeader
        title={eventId ? "Attendees" : "Check-in"}
        sub={eventId ? "Everyone with a ticket. Check them in here, or scan at the door with the scanner app." : "Type a ticket or order code to let guests in, or scan at the door with the scanner app."}
        actions={
          <a href="/scan" target="_blank" rel="noopener" className={`${btnPrimary} h-12 px-5 !text-sm`}>
            <ScanLine className="w-4 h-4" /> Open the scanner
          </a>
        }
      />

      {/* Lookup band */}
      <div className="bg-black text-white p-5 sm:p-6 mb-6">
        <form onSubmit={findCode} className="flex flex-col sm:flex-row gap-3 sm:items-end">
          <div className="flex-1">
            <label className={`${overline} text-white/60 block mb-2`}>Ticket or order code</label>
            <div className="relative">
              <ScanLine className="absolute left-0 top-1/2 -translate-y-1/2 w-5 h-5 text-[#ffed00]" />
              <input
                autoFocus={!eventId}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="e.g. TT-482913 or JZ-120394-T2"
                className="w-full bg-transparent pl-8 pr-2 py-3 text-lg font-bold tracking-wide text-white placeholder-white/35 outline-none"
              />
            </div>
          </div>
          <button type="submit" className="py-3 px-6 bg-[#ffed00] hover:bg-[#e6d200] text-black text-sm font-bold cursor-pointer">
            Find ticket
          </button>
        </form>

        {notFound && (
          <div className="mt-5 flex items-center gap-2 text-sm font-bold text-[#ffb4b4]">
            <TriangleAlert className="w-4 h-4" /> No ticket or order matches “{code.trim()}”.
          </div>
        )}

        {live && lookupInfo && (
          <div className="mt-5 bg-white text-black p-5">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div className="min-w-0">
                <span className={`${overline} text-[#6b6b6b]`}>{lookupInfo.date || "Date TBA"}</span>
                <p className="font-display font-bold text-lg leading-tight mt-1">{lookupInfo.title}</p>
                {lookupCustomer && (
                  <p className="text-sm mt-1">
                    <span className="font-bold">{lookupCustomer.name}</span>
                    {lookupCustomer.email && <span className="text-[#666]"> · {lookupCustomer.email}</span>}
                  </p>
                )}
                {live.booking && (
                  <p className="text-xs text-[#666] mt-1">
                    {live.booking.quantity || 1} × {tierName(live.booking)} · Order {live.booking.orderId || live.booking.bookingNumber}
                    {live.booking.paymentStatus !== "paid" && (
                      <span className="ml-2">
                        <StatusBadge map={PAYMENT_STATUS} value={live.booking.paymentStatus} />
                      </span>
                    )}
                  </p>
                )}
              </div>
              {openIds.length > 1 && (
                <button type="button" className={btnPrimary} disabled={!!busy} onClick={() => setPass(openIds, "scanned")}>
                  <CircleCheck className="w-4 h-4" /> Check in all {openIds.length}
                </button>
              )}
            </div>
            {eventId && lookupInfo.id !== eventId && (
              <p role="alert" className="mt-4 bg-[#f7ecec] text-[#7a2f2f] text-[15px] font-bold px-4 py-3">This ticket is for a different event.</p>
            )}
            <div className="mt-4 border border-[#efefef] divide-y divide-[#f2f2f2]">
              {live.passes.length === 0 && <p className="px-3 py-3 text-xs text-[#6b6b6b]">This order has no admission passes.</p>}
              {live.passes.map((p) => (
                <div key={p.id} className="flex items-center gap-3 px-3 py-2.5 flex-wrap">
                  <span className="font-bold text-sm flex-1 min-w-[140px]">
                    {p.ticketNumber}
                    {peopleOnPass(p).total > 1 && <span className="font-normal text-[#666]"> · admits {peopleOnPass(p).total}</span>}
                    {p.transferredTo && !p.movedTo && <span className="block text-xs font-normal text-[#666]">Sent to {p.holderName}</span>}
                    {p.movedTo && <span className="block text-xs font-normal text-[#7a2f2f]">Sent to someone else: this code no longer works</span>}
                  </span>
                  <PassStatus p={p} c={peopleOnPass(p)} />
                  {p.scannedAt && peopleOnPass(p).inside > 0 && (
                    <span className="text-xs text-[#6b6b6b]">
                      at {fmtDateTime(p.scannedAt)}
                      {p.scannedBy ? ` by ${p.scannedBy}` : ""}
                    </span>
                  )}
                  {busy?.includes(p.id!) ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : p.status === "active" && peopleOnPass(p).left > 1 ? (
                    <GroupAdmit left={peopleOnPass(p).left} onAdmit={(n) => admitPeople(p, n)} />
                  ) : p.status === "active" ? (
                    <button
                      type="button"
                      onClick={() => setPass([p.id!], "scanned")}
                      className="text-xs font-bold px-3 py-2 bg-black text-white hover:bg-neutral-800 cursor-pointer"
                    >
                      Check in
                    </button>
                  ) : p.status === "scanned" ? (
                    <span className="text-xs font-bold text-[#7a4f0e]">Already admitted</span>
                  ) : (
                    <span className="text-xs font-bold text-[#7a2f2f]">Do not admit</span>
                  )}
                </div>
              ))}
            </div>
            {live.booking && (
              <button type="button" onClick={() => openBooking(live.booking!.id!)} className="mt-3 text-xs font-bold underline cursor-pointer">
                Open order details
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-3 mb-5">
        <BoxSearch value={query} onChange={setQuery} placeholder="Search name, email or ticket number" className="w-full md:flex-1 md:min-w-[260px]" />
        {!eventId && <BoxSelect label="Event" value={eventPick} onChange={setEventPick} className="w-full md:w-72" options={[{ id: "all", label: "All events" }, ...eventsWithPasses.map(([id, title]) => ({ id, label: title }))]} />}
        <BoxSelect
          label="Show"
          value={status}
          onChange={setStatus}
          className="w-full md:w-52"
          options={[
            { id: "all", label: `Everyone (${count("all")})` },
            { id: "active", label: `Not checked in (${count("active")})` },
            { id: "scanned", label: `Checked in (${count("scanned")})` },
            { id: "cancelled", label: `Cancelled (${count("cancelled")})` },
          ]}
        />
      </div>

      <div className="bg-white border border-[#e4e4e4]">
        <DataTable
          head={
            <>
              <th className={`${thCls} !pl-5`}>Name</th>
              <th className={`${thCls} hidden md:table-cell`}>Ticket</th>
              {!eventId && <th className={`${thCls} hidden xl:table-cell`}>Event</th>}
              <th className={`${thCls} hidden sm:table-cell`}>Status</th>
              <th className={thCls}>
                <span className="sr-only">Actions</span>
              </th>
            </>
          }
        >
          {paged.items.map(({ t, b, info, c }) => {
            const n = peopleOnPass(t);
            const seat = b ? ticketSeat(b) : "";
            return (
              <tr key={t.id} className="hover:bg-[#fafafa]">
                <td className={`${tdCls} !pl-5`}>
                  <span className="block font-bold">{c?.name || "Unknown guest"}</span>
                  <span className="block text-[13px] text-[#555] break-words max-w-[46vw] sm:max-w-none">{c?.email || "No email"}</span>
                  <span className="md:hidden block text-[13px] text-[#555] mt-1">{[t.ticketNumber, b && tierName(b)].filter(Boolean).join(", ")}</span>
                  <span className="sm:hidden block mt-2"><PassStatus p={t} c={n} /></span>
                </td>
                <td className={`${tdCls} hidden md:table-cell`}>
                  <span className="block">{b ? tierName(b) : "Ticket"}{seat && <span className="text-[#555]">, {seat}</span>}</span>
                  <span className="block text-[13px] text-[#555]">{t.ticketNumber}</span>
                </td>
                {!eventId && (
                  <td className={`${tdCls} hidden xl:table-cell`}>
                    <span className="block max-w-[240px] truncate">{info.title}</span>
                    <span className="block text-[13px] text-[#555]">{info.date || "Date to be announced"}</span>
                  </td>
                )}
                <td className={`${tdCls} hidden sm:table-cell`}>
                  <PassStatus p={t} c={n} />
                  {t.scannedAt && n.inside > 0 && <span className="block text-[13px] text-[#555] mt-1">{fmtDateTime(t.scannedAt)}</span>}
                </td>
                <td className={`${tdCls} !pl-0`}>
                  <div className="flex items-center justify-end gap-1">
                    {busy === t.id ? (
                      <Loader2 className="w-5 h-5 animate-spin mr-6" />
                    ) : t.status === "active" && n.left > 1 ? (
                      <GroupAdmit left={n.left} onAdmit={(k) => admitPeople(t, k)} />
                    ) : t.status === "active" ? (
                      <button type="button" onClick={() => setPass([t.id!], "scanned")} className={`${btnDark} !text-[13px]`}>
                        Check in
                      </button>
                    ) : null}
                    <ActionMenu
                      label={`Actions for ticket ${t.ticketNumber}`}
                      items={[
                        b && { label: "View order", icon: Eye, onClick: () => openBooking(b.id!) },
                        t.status === "scanned" && { label: "Undo check-in", icon: RotateCcw, onClick: () => setPass([t.id!], "active") },
                        t.status === "cancelled" && { label: "Make valid again", icon: RotateCcw, onClick: () => setPass([t.id!], "active") },
                        t.status !== "cancelled" && {
                          label: "Cancel ticket",
                          icon: Ban,
                          danger: true,
                          onClick: () => window.confirm(`Cancel ticket ${t.ticketNumber}? It won’t be let in at the door. This doesn’t give the money back.`) && setPass([t.id!], "cancelled"),
                        },
                      ]}
                    />
                  </div>
                </td>
              </tr>
            );
          })}
          {filtered.length === 0 && <EmptyRow colSpan={eventId ? 4 : 5} title={rows.length ? "Nobody matches" : "No tickets yet"} sub={rows.length ? undefined : "Guests show here when they buy a ticket or you issue one."} />}
        </DataTable>
        <Pagination paged={paged} total={rows.length} noun="tickets" />
      </div>
      <button type="button" onClick={exportCsv} className="inline-flex items-center gap-2 mt-5 text-sm font-bold underline underline-offset-4 cursor-pointer">
        <Download className="w-4 h-4" /> Download the guest list
      </button>
    </div>
  );
}

/** A pass's status; a group pass part-way in shows how many have come. */
function PassStatus({ p, c }: { p: TicketPass; c: { total: number; inside: number } }) {
  if (p.status === "active" && c.inside > 0) {
    return (
      <Badge tone="warning">
        {c.inside} of {c.total} in
      </Badge>
    );
  }
  if (p.status === "scanned" && c.total > 1) return <Badge tone="positive">All {c.total} in</Badge>;
  return <StatusBadge map={PASS_STATUS} value={p.status} />;
}

/** Door check-in for a group pass: how many of its people are here now. */
function GroupAdmit({ left, onAdmit }: { left: number; onAdmit: (people: number) => void }) {
  const [people, setPeople] = useState(0);
  return (
    <span className="flex flex-col sm:flex-row sm:items-center gap-2">
      <select value={people} onChange={(e) => setPeople(Number(e.target.value))} className={selectCls} aria-label="People coming in now">
        <option value={0}>How many now?</option>
        {Array.from({ length: left }, (_, i) => i + 1).map((n) => (
          <option key={n} value={n}>
            {n} {n === 1 ? "person" : "people"}
            {n === left ? " (all)" : ""}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={!people}
        onClick={() => onAdmit(people)}
        className="text-xs font-bold px-3 py-2 bg-black text-white hover:bg-neutral-800 cursor-pointer disabled:opacity-40 disabled:cursor-default"
      >
        Check in
      </button>
    </span>
  );
}
