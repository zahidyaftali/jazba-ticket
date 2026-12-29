import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Minus, Plus, RotateCw, X } from 'lucide-react';
import { bestPlaces, groupFrom, mapPlaces, placesLabel, type AreaItem, type Place } from '../../../api/_lib/seatMap';
import type { AvailableTier } from '../../types';
import { fetchSeats, releaseOwnHold, type PublicSeats } from '../../services/seatingService';
import SeatCanvas, { tierColor, type SeatLook } from './SeatCanvas';

const MAX_TICKETS = 10;
const MAX_SEATS = 40;

export interface SeatPlan {
  data: PublicSeats | null;
  error: string;
  reload: (fresh?: boolean) => Promise<PublicSeats | null>;
  places: Place[];
  /** Packages that have places on the plan. */
  tiers: Set<string>;
}

/** The event's seating plan, kept up to date while the page is in view. */
export function useSeatPlan(eventId: string, enabled: boolean, preview = false, live = false): SeatPlan {
  const [data, setData] = useState<PublicSeats | null>(null);
  const [error, setError] = useState('');
  const reload = useCallback(async (fresh = false) => {
    try {
      const next = await fetchSeats(eventId, preview, fresh);
      setData(next);
      setError('');
      return next;
    } catch (err: any) {
      setError(err?.message || 'Seats can’t be shown right now.');
      return null;
    }
  }, [eventId, preview]);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setData(null);
    // Back from the checkout: this buyer's own seats are free to pick again.
    void releaseOwnHold(eventId).then(() => { if (!cancelled) void reload(true); });
    return () => { cancelled = true; };
  }, [enabled, eventId, reload]);
  useEffect(() => {
    if (!enabled || !live) return;
    void reload(true);
    const t = setInterval(() => { if (document.visibilityState === 'visible') void reload(); }, 10000);
    return () => clearInterval(t);
  }, [enabled, live, reload]);
  const map = data?.map;
  const places = useMemo(() => (map ? mapPlaces(map) : []), [map]);
  const tiers = useMemo(() => new Set(places.flatMap((p) => p.tiers)), [places]);
  return { data, error, reload, places, tiers };
}

/** "Silver · Row B 4–5" for chosen seats; "a2.*" is a standing place. */
export function pickLabel(plan: SeatPlan, picked: string[]): string {
  const list: Place[] = [];
  const used = new Set<Place>();
  for (const id of picked) {
    const p = plan.places.find((q) => (id.endsWith('.*') ? q.itemId === id.slice(0, -2) : q.id === id) && !used.has(q));
    if (p) { used.add(p); list.push(p); }
  }
  return placesLabel(plan.places.filter((p) => used.has(p)));
}

/** Full-screen seat selection, one package per order. */
export default function SeatPicker({
  plan, tiers, tier, isOpen, picked, priceOf, onChange, onClose,
}: {
  plan: SeatPlan;
  tiers: AvailableTier[];
  tier: string;
  /** Can this package be bought now? */
  isOpen: (t: AvailableTier) => boolean;
  picked: string[];
  priceOf: (t: AvailableTier) => string;
  onChange: (tier: string, picked: string[]) => void;
  onClose: () => void;
}) {
  const [note, setNote] = useState('');
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const tierIds = useMemo(() => tiers.map((t) => t.tier), [tiers]);
  const open = useMemo(() => new Set(tiers.filter(isOpen).map((t) => t.tier)), [tiers, isOpen]);
  const taken = useMemo(() => new Set(plan.data?.taken || []), [plan.data]);
  const areaLeft = plan.data?.areaLeft || {};
  const byId = useMemo(() => new Map(plan.places.map((p) => [p.id, p])), [plan.places]);
  const chosen = tiers.find((t) => t.tier === tier);
  const per = Math.max(1, chosen?.groupSize || 1);
  const isFree = useCallback((p: Place) => p.kind === 'seat' && !taken.has(p.id), [taken]);

  // Page behind stays put; Escape closes.
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    dialogRef.current?.focus();
    return () => {
      document.body.style.overflow = before;
      window.removeEventListener('keydown', onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Someone else got a chosen seat while this buyer was looking.
  useEffect(() => {
    if (!plan.data) return;
    const lost = picked.filter((id) => !id.endsWith('.*') && taken.has(id));
    if (!lost.length) return;
    setNote(`${placesLabel(lost.map((id) => byId.get(id)!).filter(Boolean))} ${lost.length === 1 ? 'has' : 'have'} just been taken. Please choose again.`);
    onChange(tier, picked.filter((id) => !lost.includes(id)));
  }, [plan.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const sellableTier = (tiersHere: string[]): string | undefined => (tiersHere.includes(tier) && open.has(tier) ? tier : tierIds.find((t) => tiersHere.includes(t) && open.has(t)));

  const look = useMemo(() => {
    const on = new Set(picked);
    return (id: string): SeatLook => {
      if (id.endsWith('.*')) {
        const itemId = id.slice(0, -2);
        const here = plan.places.find((p) => p.itemId === itemId)?.tiers || [];
        const sells = here.includes(tier) ? tier : tierIds.find((t) => here.includes(t) && open.has(t));
        return { fill: tierColor(tierIds, sells), on: on.has(id), gone: !sells || !(areaLeft[itemId] > 0), dim: !!tier && !here.includes(tier) };
      }
      const p = byId.get(id);
      if (!p || taken.has(id)) return { fill: '#d4d4d4', gone: true, title: p ? `${p.label}: taken` : undefined };
      const sells = p.tiers.includes(tier) ? tier : tierIds.find((t) => p.tiers.includes(t) && open.has(t));
      if (!sells || !open.has(sells)) return { fill: '#d4d4d4', gone: true, title: `${p.label}: not on sale` };
      const t = tiers.find((x) => x.tier === sells)!;
      return { fill: tierColor(tierIds, sells), on: on.has(id), dim: !p.tiers.includes(tier), title: `${p.label}, ${t.name}, ${priceOf(t)}` };
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked, tier, taken, byId, plan.data, open, tierIds]);

  const limit = Math.min(MAX_TICKETS * per, Math.floor(MAX_SEATS / per) * per);

  const setArea = (item: AreaItem, delta: number) => {
    const here = item.tiers;
    const use = sellableTier(here);
    if (!use) return;
    setNote('');
    const size = Math.max(1, tiers.find((t) => t.tier === use)?.groupSize || 1);
    const key = `${item.id}.*`;
    const same = use === tier ? picked : [];
    const count = same.filter((id) => id === key).length + delta * size;
    const others = same.filter((id) => id !== key);
    const max = Math.min(MAX_TICKETS * size, Math.floor(MAX_SEATS / size) * size) - others.length;
    if (count > max) return setNote(`One order can have at most ${MAX_TICKETS} tickets.`);
    if (count > (areaLeft[item.id] || 0)) return setNote(`Only ${areaLeft[item.id] || 0} places left in ${item.label}.`);
    onChange(use, [...others, ...Array(Math.max(0, count)).fill(key)]);
  };

  const tapSeat = (id: string) => {
    const p = byId.get(id);
    if (!p || taken.has(id)) return;
    setNote('');
    if (picked.includes(id)) {
      // A group ticket's seats go together.
      if (per > 1) {
        const at = Math.floor(picked.indexOf(id) / per) * per;
        return onChange(tier, picked.filter((_, i) => i < at || i >= at + per));
      }
      return onChange(tier, picked.filter((x) => x !== id));
    }
    const use = sellableTier(p.tiers);
    if (!use) return;
    const same = use === tier ? picked : [];
    const size = Math.max(1, tiers.find((t) => t.tier === use)?.groupSize || 1);
    const max = Math.min(MAX_TICKETS * size, Math.floor(MAX_SEATS / size) * size);
    if (same.length + size > max) return setNote(`One order can have at most ${MAX_TICKETS} tickets${size > 1 ? ` or ${MAX_SEATS} seats` : ''}.`);
    const group = size === 1 ? [p] : groupFrom(plan.places, (q) => isFree(q) && !same.includes(q.id), use, p, size);
    if (!group) return setNote(`There aren’t ${size} free seats together in this ${p.row ? 'row' : 'table'}. Try another one.`);
    onChange(use, [...same, ...group.map((q) => q.id)]);
  };

  /** Also the way to choose without using the plan itself. */
  const pickForMe = (tickets: number) => {
    if (!plan.data || !tickets) return;
    setNote('');
    const areasUsed: Record<string, number> = {};
    // A standing area's places have no number: count them against what's left.
    const free = plan.places.filter((p) => (p.kind === 'seat' ? !taken.has(p.id) : (areasUsed[p.itemId] = (areasUsed[p.itemId] || 0) + 1) <= (areaLeft[p.itemId] || 0)));
    const best = bestPlaces(plan.data.map, free, () => true, tier, tickets * per, per);
    if (!best) return setNote('There aren’t that many seats left for this ticket.');
    onChange(tier, best.map((p) => (p.kind === 'area' ? `${p.itemId}.*` : p.id)));
  };

  const count = Math.floor(picked.length / per);
  const areas = (plan.data?.map.items || []).filter((i): i is AreaItem => i.type === 'area' && i.tiers.includes(tier));
  const onPlan = tiers.filter((t) => plan.tiers.has(t.tier));

  return createPortal(
    <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Choose your seats" className="fixed inset-0 z-[120] bg-white text-black flex flex-col outline-none" id="seat-picker">
      <div className="h-14 shrink-0 border-b border-black px-4 sm:px-6 flex items-center justify-between gap-4">
        <h2 className="font-display font-bold text-lg">Choose your seats</h2>
        <button type="button" onClick={onClose} className="w-10 h-10 flex items-center justify-center cursor-pointer hover:bg-[#f7f7f7]" aria-label="Close"><X className="w-5 h-5" /></button>
      </div>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        <div className="flex-1 min-h-0 relative bg-white">
          {plan.data ? (
            <SeatCanvas
              map={plan.data.map}
              look={look}
              label="Seating plan. Choose seats from the plan."
              className="absolute inset-0"
              areaNote={(a) => ((areaLeft[a.id] || 0) > 0 ? `Standing · ${areaLeft[a.id]} left` : 'Full')}
              onTap={({ seat, item }) => {
                if (!seat) return;
                if (seat.endsWith('.*')) {
                  const area = plan.data!.map.items.find((i) => i.id === item);
                  if (area?.type === 'area') setArea(area, 1);
                } else tapSeat(seat);
              }}
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 text-sm text-[#666] px-6 text-center">
              {plan.error ? (
                <>
                  <p>{plan.error}</p>
                  <button type="button" onClick={() => void plan.reload(true)} className="inline-flex items-center gap-2 bg-black text-white px-5 py-3 font-bold cursor-pointer"><RotateCw className="w-4 h-4" /> Try again</button>
                </>
              ) : <Loader2 className="w-6 h-6 animate-spin text-black" />}
            </div>
          )}
        </div>

        <aside className="shrink-0 lg:w-[360px] border-t lg:border-t-0 lg:border-l border-black flex flex-col max-h-[46vh] lg:max-h-none">
          <div className="flex-1 overflow-y-auto">
            <div className="flex lg:block gap-2 overflow-x-auto px-4 lg:px-6 py-3 lg:py-5 border-b border-[#f2f2f2]">
              {onPlan.map((t) => {
                const isOn = t.tier === tier;
                const can = open.has(t.tier);
                return (
                  <button
                    key={t.tier}
                    type="button"
                    disabled={!can}
                    aria-pressed={isOn}
                    onClick={() => { setNote(''); if (!isOn) onChange(t.tier, []); }}
                    className={`shrink-0 lg:w-full flex items-center gap-3 px-3 py-2.5 lg:mb-1.5 border text-left ${isOn ? 'border-black' : 'border-[#e4e4e4] hover:border-black'} ${can ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'}`}
                  >
                    <span className="w-3.5 h-3.5 rounded-full shrink-0" style={{ background: tierColor(tierIds, t.tier) }} />
                    <span className="min-w-0 lg:flex-1">
                      <span className="font-bold text-sm block truncate">{t.name}</span>
                      {!!t.groupSize && t.groupSize > 1 && <span className="text-xs text-[#666] block">{t.groupSize} seats per ticket</span>}
                    </span>
                    <span className="font-bold text-sm shrink-0">{can ? priceOf(t) : 'Not available'}</span>
                  </button>
                );
              })}
              <div className="hidden lg:flex items-center gap-5 text-xs text-[#666] mt-4">
                <span className="flex items-center gap-2"><span className="w-3.5 h-3.5 rounded-full bg-[#ffed00] border-2 border-black" /> Yours</span>
                <span className="flex items-center gap-2"><span className="w-3 h-3 rounded-full bg-[#d4d4d4]" /> Taken</span>
              </div>
            </div>
            <div className="px-4 lg:px-6 py-3 lg:py-5 text-sm">
              {areas.map((a) => {
                const n = picked.filter((id) => id === `${a.id}.*`).length;
                return (
                  <div key={a.id} className="flex items-center justify-between gap-4 mb-3">
                    <span className="font-bold">{a.label}</span>
                    <span className="flex items-center gap-3">
                      <button type="button" disabled={n < per} onClick={() => setArea(a, -1)} aria-label={`Fewer in ${a.label}`} className="w-9 h-9 border border-black flex items-center justify-center cursor-pointer disabled:opacity-30"><Minus className="w-4 h-4" /></button>
                      <span className="font-display font-bold text-lg min-w-5 text-center">{Math.floor(n / per)}</span>
                      <button type="button" disabled={picked.length + per > limit} onClick={() => setArea(a, 1)} aria-label={`More in ${a.label}`} className="w-9 h-9 border border-black flex items-center justify-center cursor-pointer disabled:opacity-30"><Plus className="w-4 h-4" /></button>
                    </span>
                  </div>
                );
              })}
              <label className="flex items-center justify-between gap-3 mb-3">
                <span className="text-[#666]">Pick the best for me</span>
                <select value="" onChange={(e) => pickForMe(Number(e.target.value))} disabled={!open.has(tier) || !plan.data} className="border border-black bg-white h-10 px-2 font-bold cursor-pointer" aria-label="Pick the best seats for me">
                  <option value="">Tickets…</option>
                  {Array.from({ length: Math.floor(limit / per) }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
                </select>
              </label>
              <p aria-live="polite" className={note ? 'font-bold text-[#be6464] mb-2' : 'sr-only'}>{note}</p>
              {picked.length > 0 ? (
                <div className="flex items-start justify-between gap-3">
                  <span className="font-bold">{pickLabel(plan, picked)}</span>
                  <button type="button" onClick={() => onChange(tier, [])} className="underline text-[#666] shrink-0 cursor-pointer hover:text-black">Clear</button>
                </div>
              ) : !note && <p className="text-[#666]">{per > 1 ? `Tap a seat: ${per} seats together are chosen for each ticket.` : 'Tap the seats you want.'}</p>}
            </div>
          </div>
          <div className="p-4 lg:p-6 border-t border-[#f2f2f2] shrink-0">
            <button type="button" disabled={!count} onClick={onClose} id="seat-picker-done" className="w-full bg-[#ffed00] text-black py-4 font-bold text-sm cursor-pointer hover:bg-[#e6d200] disabled:bg-[#f2f2f2] disabled:text-[#8a8a8a] disabled:cursor-not-allowed">
              {count ? `Continue with ${count} ticket${count === 1 ? '' : 's'}` : 'Choose seats to continue'}
            </button>
          </div>
        </aside>
      </div>
    </div>,
    document.body,
  );
}
