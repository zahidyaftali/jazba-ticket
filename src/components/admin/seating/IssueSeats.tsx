import React, { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { groupFrom, heldPlaces, mapPlaces, placesLabel, type Place } from "../../../../api/_lib/seatMap";
import { fetchSeating, type AdminSeating } from "../../../services/seatingService";
import SeatCanvas, { tierColor, type SeatLook } from "../../seating/SeatCanvas";
import { Field, inputCls } from "../ui";

export type SeatChoice = { mode: "best" } | { mode: "pick"; seats: string[] } | { mode: "ref"; ref: string };

/** Seats for a ticket the team issues: the best free ones, chosen on the
 *  plan (also places kept back), or the ones kept for an Easypaisa payment. */
export default function IssueSeats({
  eventId, tier, tierIds, count, groupSize, value, onChange, onApplies,
}: {
  eventId: string;
  tier: string;
  tierIds: string[];
  /** Places needed: tickets × people per ticket. */
  count: number;
  groupSize: number;
  value: SeatChoice;
  onChange: (v: SeatChoice) => void;
  /** Whether this package has places on the plan. */
  onApplies: (applies: boolean) => void;
}) {
  const [data, setData] = useState<AdminSeating | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError("");
    fetchSeating(eventId).then((d) => !cancelled && setData(d), (err) => !cancelled && setError(err?.message || "The seating plan couldn’t be loaded."));
    return () => {
      cancelled = true;
    };
  }, [eventId]);

  const places = useMemo(() => (data ? mapPlaces(data.map) : []), [data]);
  const applies = !data || places.some((p) => p.tiers.includes(tier));
  useEffect(() => onApplies(applies), [applies]); // eslint-disable-line react-hooks/exhaustive-deps

  const byId = useMemo(() => new Map(places.map((p) => [p.id, p])), [places]);
  const taken = useMemo(() => new Set((data?.orders || []).flatMap((o) => o.seats)), [data]);
  const held = useMemo(() => (data ? heldPlaces(data.map) : new Set<string>()), [data]);
  const picked = value.mode === "pick" ? value.seats : [];
  const free = (p: Place) => !taken.has(p.id);

  const look = (id: string): SeatLook => {
    if (id.endsWith(".*")) {
      const here = places.filter((p) => p.itemId === id.slice(0, -2));
      return { fill: tierColor(tierIds, tier), on: picked.some((s) => s.startsWith(id.slice(0, -1))), gone: !here.some((p) => p.tiers.includes(tier) && free(p)), dim: !here[0]?.tiers.includes(tier) };
    }
    const p = byId.get(id);
    if (!p || !free(p)) return { fill: "#111", gone: true, title: `${p?.label || id}: taken` };
    return { fill: held.has(id) ? "#6b7280" : tierColor(tierIds, p.tiers.includes(tier) ? tier : p.tiers[0]), mark: held.has(id) && !picked.includes(id), on: picked.includes(id), dim: !p.tiers.includes(tier), title: `${p.label}${held.has(id) ? ": kept back" : ""}` };
  };

  const tap = (seat?: string) => {
    if (!seat) return;
    if (picked.includes(seat)) return onChange({ mode: "pick", seats: picked.filter((s) => s !== seat) });
    const left = count - picked.length;
    if (left <= 0) return;
    let add: Place[] | null;
    if (seat.endsWith(".*")) add = places.filter((p) => p.itemId === seat.slice(0, -2) && p.tiers.includes(tier) && free(p) && !picked.includes(p.id)).slice(0, Math.min(groupSize, left));
    else {
      const p = byId.get(seat);
      if (!p || !free(p) || !p.tiers.includes(tier)) return;
      const size = Math.min(groupSize, left);
      add = (size > 1 && groupFrom(places, (q) => free(q) && !picked.includes(q.id), tier, p, size)) || [p];
    }
    if (add?.length) onChange({ mode: "pick", seats: [...picked, ...add.map((p) => p.id)] });
  };

  if (error) return <p className="text-sm font-bold text-[#7a2f2f]">{error}</p>;
  if (!data) return <p className="text-sm text-[#666] flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading the seating plan…</p>;
  if (!applies) return <p className="text-[11px] text-[#8a8a8a]">This package isn’t on the seating plan, so its tickets have no seat number.</p>;

  const waiting = data.orders.filter((o) => o.s === "pending" && (!o.tier || o.tier === tier));
  return (
    <div className="space-y-3">
      <Field label="Seats">
        <div className="flex flex-wrap gap-1.5">
          {([["best", "Best free seats"], ["pick", "Choose on the plan"], ["ref", "Kept for an Easypaisa payment"]] as const).map(([mode, label]) => (
            <button key={mode} type="button" aria-pressed={value.mode === mode} onClick={() => onChange(mode === "best" ? { mode } : mode === "pick" ? { mode, seats: [] } : { mode, ref: "" })} className={`px-3 h-9 text-xs font-bold border cursor-pointer ${value.mode === mode ? "bg-black text-white border-black" : "bg-white border-[#e4e4e4] hover:border-black"}`}>{label}</button>
          ))}
        </div>
      </Field>
      {value.mode === "ref" && (
        <>
          <input className={inputCls} value={value.ref} onChange={(e) => onChange({ mode: "ref", ref: e.target.value.toUpperCase() })} placeholder="EP-123456" aria-label="Easypaisa reference" maxLength={20} />
          {waiting.map((o) => (
            <button key={o.id} type="button" onClick={() => onChange({ mode: "ref", ref: o.id })} className="block w-full text-left text-xs bg-[#f7f7f7] px-3 py-2 cursor-pointer hover:bg-[#f2f2f2]">
              <b>{o.id}</b>{o.name ? ` · ${o.name}` : ""} · {placesLabel(o.seats.map((s) => byId.get(s)).filter((p): p is Place => !!p))} ({o.seats.length})
            </button>
          ))}
          {!waiting.length && <p className="text-[11px] text-[#8a8a8a]">No seats are waiting for an Easypaisa payment on this package.</p>}
        </>
      )}
      {value.mode === "pick" && (
        <>
          <SeatCanvas map={data.map} look={look} label="Seating plan" className="h-[420px] border border-[#e4e4e4]" onTap={({ seat }) => tap(seat)} />
          <p className="text-sm">
            <b>{picked.length} of {count}</b> chosen{picked.length ? `: ${placesLabel(places.filter((p) => picked.includes(p.id)))}` : ""}
          </p>
          <p className="text-[11px] text-[#8a8a8a]">Grey seats with a cross are kept back: you can give those out here.</p>
        </>
      )}
    </div>
  );
}
