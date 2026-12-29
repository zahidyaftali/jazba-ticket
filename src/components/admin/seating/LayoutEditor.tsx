import React, { useEffect, useMemo, useRef, useState } from "react";
import { Armchair, Circle, Copy, Loader2, Plus, Redo2, Square, Trash2, Type, Undo2, Users } from "lucide-react";
import {
  EMPTY_MAP, mapPlaces, placesLabel, sells,
  type AreaItem, type MapItem, type ObjectIcon, type ObjectItem, type Place, type RowsItem, type SeatMap, type TableItem, type TextItem,
} from "../../../../api/_lib/seatMap";
import { fetchSeating, type SeatingOrder } from "../../../services/seatingService";
import SeatCanvas, { tierColor, type SeatLook } from "../../seating/SeatCanvas";
import { btnOutline } from "../ui";
import { F as Field, editInput as inputCls } from "../pages/eventEditorUi";
import {
  TEMPLATES, addItem, duplicateItems, holdArea, moveItems, paintTier, removeItems, toggleHold, toggleSeat, updateItem,
  type NewItem, type Scope,
} from "./layoutTools";

// Draws the seating layout of an event: place sections, tables and standing
// areas, say which package each is sold with, and keep places off sale.
// Saving is up to the event editor around it.

export interface LayoutTier {
  id: string;
  name: string;
  price: string;
  groupSize?: number;
}

type Tab = "layout" | "tiers" | "holds";
const TABS: Array<{ id: Tab; label: string; note: string }> = [
  { id: "layout", label: "Draw the hall", note: "Drag things to match your venue. Click one to change its name or number of seats." },
  { id: "tiers", label: "Set the packages", note: "Choose a package on the right, then click the seats sold with it." },
  { id: "holds", label: "Keep seats back", note: "Optional. Click seats you don’t want to sell, for guests or press." },
];

const ADD: Array<{ kind: NewItem; label: string; icon: React.ReactNode }> = [
  { kind: "rows", label: "Rows of seats", icon: <Armchair className="w-4 h-4" /> },
  { kind: "table", label: "Table", icon: <Circle className="w-4 h-4" /> },
  { kind: "area", label: "Standing area", icon: <Users className="w-4 h-4" /> },
  { kind: "stage", label: "Stage", icon: <Square className="w-4 h-4 fill-current" /> },
  { kind: "object", label: "Bar, exit, other", icon: <Square className="w-4 h-4" /> },
  { kind: "text", label: "Text", icon: <Type className="w-4 h-4" /> },
];

const OBJECTS: Array<{ id: ObjectIcon; label: string }> = [
  { id: "stage", label: "Stage" },
  { id: "drink", label: "Drinks" },
  { id: "food", label: "Food" },
  { id: "toilets", label: "Toilets" },
  { id: "exit", label: "Exit" },
  { id: "dance", label: "Dance floor" },
  { id: "none", label: "Other" },
];

const toolBtn = "inline-flex items-center gap-1.5 px-3 h-10 text-[13px] font-bold border border-[#e4e4e4] bg-white hover:border-black cursor-pointer disabled:opacity-30 disabled:cursor-default disabled:hover:border-[#e4e4e4]";
const choice = (on: boolean) => `px-3 h-10 text-[13px] font-bold border cursor-pointer ${on ? "bg-black text-white border-black" : "bg-white border-[#e4e4e4] hover:border-black"}`;
const hint = "text-[13px] text-[#666] leading-relaxed";
const SOLD = "#111111";
const HELD = "#6b7280";

/** A number typed freely, applied once it's valid. */
function NumberInput({ value, min, max, onChange, id }: { value: number; min: number; max: number; onChange: (n: number) => void; id?: string }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <input
      id={id}
      type="number"
      min={min}
      max={max}
      className={inputCls}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = Math.round(Number(e.target.value));
        if (e.target.value.trim() && n >= min && n <= max) onChange(n);
      }}
      onBlur={() => setText(String(value))}
    />
  );
}

const Slider = ({ value, min, max, step = 5, onChange, label }: { value: number; min: number; max: number; step?: number; onChange: (n: number) => void; label: string }) => (
  <div className="flex items-center gap-3">
    <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="flex-1 accent-black cursor-pointer" />
    <span className="text-xs font-bold tabular-nums w-10 text-right">{value}</span>
  </div>
);

export default function LayoutEditor({
  map, onChange, tiers, orders, otherEvents, onRelease,
}: {
  map: SeatMap;
  onChange: (map: SeatMap) => void;
  tiers: LayoutTier[];
  orders: SeatingOrder[];
  /** Other events with a layout, to copy from. */
  otherEvents: Array<{ id: string; title: string }>;
  /** Left out: this person may not free seats kept for a payment. */
  onRelease?: (orderId: string) => Promise<void>;
}) {
  const [tab, setTab] = useState<Tab>("layout");
  const [selected, setSelected] = useState<string[]>([]);
  const [past, setPast] = useState<SeatMap[]>([]);
  const [future, setFuture] = useState<SeatMap[]>([]);
  const [draft, setDraft] = useState<SeatMap | null>(null); // while dragging
  const drag = useRef<{ dx: number; dy: number; ids: string[] } | null>(null);
  const [cutting, setCutting] = useState(false);
  const [brush, setBrush] = useState<string>(tiers[0]?.id || "");
  const [scope, setScope] = useState<Scope>("item");
  const [holdId, setHoldId] = useState("");
  const [note, setNote] = useState("");
  const [copying, setCopying] = useState(false);
  const [releasing, setReleasing] = useState("");

  // Moving things changes nothing about their seats: only the drawing
  // follows the drag.
  const shown = draft || map;
  const places = useMemo(() => mapPlaces(map), [map]);
  const byId = useMemo(() => new Map(places.map((p) => [p.id, p])), [places]);
  const tierIds = useMemo(() => tiers.map((t) => t.id), [tiers]);
  const orderOf = useMemo(() => new Map(orders.flatMap((o) => o.seats.map((s) => [s, o] as const))), [orders]);
  const locked = useMemo(() => new Set(orderOf.keys()), [orderOf]);
  const heldBy = useMemo(() => new Map(map.holds.flatMap((h) => h.seats.map((s) => [s, h] as const))), [map.holds]);
  const items = shown.items.filter((i) => selected.includes(i.id));
  const one = items.length === 1 ? items[0] : null;

  const change = (next: SeatMap) => {
    if (next === map) return;
    setPast((p) => [...p.slice(-59), map]);
    setFuture([]);
    onChange(next);
  };
  const undo = () => {
    if (!past.length) return;
    setFuture((f) => [map, ...f]);
    onChange(past[past.length - 1]);
    setPast((p) => p.slice(0, -1));
  };
  const redo = () => {
    if (!future.length) return;
    setPast((p) => [...p, map]);
    onChange(future[0]);
    setFuture((f) => f.slice(1));
  };

  const add = (kind: NewItem) => {
    const next = addItem(map, kind);
    change(next.map);
    setSelected([next.id]);
    setTab("layout");
    setNote("");
  };
  const remove = () => {
    const sold = places.filter((p) => selected.includes(p.itemId) && locked.has(p.id));
    if (sold.length) return setNote(`${placesLabel(sold)} ${sold.length === 1 ? "is" : "are"} sold or being bought, so this can’t be deleted.`);
    change(removeItems(map, selected));
    setSelected([]);
  };
  const duplicate = () => {
    const next = duplicateItems(map, selected);
    change(next.map);
    setSelected(next.ids);
  };
  const patch = <T extends MapItem>(p: Partial<T>) => one && change(updateItem<T>(map, one.id, p));

  const look = useMemo(
    () =>
      (id: string): SeatLook => {
        if (id.endsWith(".*")) {
          const item = map.items.find((i) => i.id === id.slice(0, -2)) as AreaItem | undefined;
          const list = tierIds.filter((t) => item?.tiers.includes(t));
          return { fill: tierColor(tierIds, list.includes(brush) && tab === "tiers" ? brush : list[0]), dim: tab === "tiers" && !!brush && !list.includes(brush) };
        }
        const p = byId.get(id);
        const order = orderOf.get(id);
        const hold = heldBy.get(id);
        const list = tierIds.filter((t) => p?.tiers.includes(t));
        const names = list.map((t) => tiers.find((x) => x.id === t)!.name).join(", ") || "not for sale";
        const title = `${p?.label || id}: ${order ? `${order.s === "sold" ? "sold" : order.s === "pending" ? "Easypaisa to check" : "being bought"}, ${order.id.startsWith("hold-") ? "at the checkout" : order.id}${order.name ? ` (${order.name})` : ""}` : hold ? `kept back: ${hold.label}` : names}`;
        if (order) return { fill: SOLD, title };
        if (hold && tab !== "tiers") return { fill: HELD, mark: true, title, dim: tab === "holds" && !!holdId && hold.id !== holdId };
        return { fill: tierColor(tierIds, tab === "tiers" && list.includes(brush) ? brush : list[0]), title, dim: tab === "tiers" && !!brush && !list.includes(brush) };
      },
    [map.items, byId, orderOf, heldBy, tierIds, tiers, tab, brush, holdId],
  );

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    let none = 0;
    for (const p of places) {
      const on = p.tiers.filter((t) => tierIds.includes(t));
      if (!on.length) none++;
      for (const t of on) c[t] = (c[t] || 0) + 1;
    }
    return { by: c, none };
  }, [places, tierIds]);

  const newHold = () => {
    let n = 1;
    while (map.holds.some((h) => h.id === `h${n}`)) n++;
    const next = { ...map, holds: [...map.holds, { id: `h${n}`, label: "Guest list", seats: [] }] };
    change(next);
    setHoldId(`h${n}`);
    return { next, id: `h${n}` };
  };

  const onTap = ({ seat, item }: { seat?: string; item?: string }, e: React.PointerEvent) => {
    setNote("");
    if (tab === "layout") {
      if (cutting && one && seat && item === one.id) {
        if (locked.has(seat)) return setNote("That seat is sold or being bought, so it can’t be removed.");
        return change(toggleSeat(map, one.id, seat));
      }
      if (!item) {
        if (!e.shiftKey) setSelected([]);
        setCutting(false);
      } else if (e.shiftKey) setSelected((s) => (s.includes(item) ? s.filter((x) => x !== item) : [...s, item]));
      else if (!(selected.length === 1 && selected[0] === item)) {
        setSelected([item]);
        setCutting(false);
      }
      return;
    }
    if (!item) return;
    const target = map.items.find((i) => i.id === item);
    if (!target || !sells(target)) return;
    if (tab === "tiers") {
      if (scope !== "item" && target.type === "rows" && !seat) return;
      return change(paintTier(map, item, seat || "", scope, brush));
    }
    if (target.type === "area") return setNote("Type how many places to keep back in the box beside the plan.");
    if (scope !== "item" && !seat) return;
    if (seat && scope === "seat" && locked.has(seat)) return setNote("That seat is already sold or being bought.");
    const { next, id } = holdId && map.holds.some((h) => h.id === holdId) ? { next: map, id: holdId } : newHold();
    change(toggleHold(next, id, item, seat || "", scope, locked));
  };

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input, select, textarea")) return;
    const mod = e.ctrlKey || e.metaKey;
    const step = e.shiftKey ? 13 : 1;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (mod && e.key.toLowerCase() === "z") e.shiftKey ? redo() : undo();
    else if (mod && e.key.toLowerCase() === "y") redo();
    else if (tab === "layout" && selected.length && mod && e.key.toLowerCase() === "d") duplicate();
    else if (tab === "layout" && selected.length && (e.key === "Delete" || e.key === "Backspace")) remove();
    else if (tab === "layout" && selected.length && arrows[e.key]) change(moveItems(map, selected, ...arrows[e.key], false));
    else return;
    e.preventDefault();
  };

  const copyFrom = async (id: string) => {
    if (!id) return;
    setCopying(true);
    try {
      const other = await fetchSeating(id);
      const known = new Set(tierIds);
      const keep = (list: string[]) => list.filter((t) => known.has(t));
      const copied: SeatMap = {
        ...EMPTY_MAP,
        items: other.map.items.map((i): MapItem => {
          if (!sells(i)) return i;
          if (i.type !== "rows") return { ...i, tiers: keep(i.tiers) };
          return { ...i, tiers: keep(i.tiers), seatTiers: Object.fromEntries(Object.entries(i.seatTiers).map(([k, v]) => [k, keep(v)])) };
        }),
      };
      if (!copied.items.length) return setNote("That event has no layout to copy.");
      change(copied);
    } catch (err: any) {
      setNote(err?.message || "The layout couldn’t be copied.");
    } finally {
      setCopying(false);
    }
  };

  // ── Starting point ─────────────────────────────────────────────────────
  if (!map.items.length) {
    return (
      <div className="space-y-5">
        <div>
          <h3 className="font-display font-bold text-lg">Which one is closest to your venue?</h3>
          <p className="text-[13px] text-[#666] mt-1">Pick one to start. You can change everything next.</p>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {TEMPLATES.map((t) => {
            const preview = t.make();
            return (
              <button key={t.id} type="button" onClick={() => change(t.make())} className="border border-[#e4e4e4] hover:border-black text-left cursor-pointer bg-white">
                <span className="block h-32 relative pointer-events-none overflow-hidden border-b border-[#f2f2f2]">
                  <SeatCanvas map={preview} look={() => ({ fill: "#9ca3af" })} label={t.name} className="absolute inset-0" still />
                </span>
                <span className="block p-3">
                  <span className="font-bold text-sm block">{t.name}</span>
                  <span className={`${hint} block`}>{t.note}</span>
                </span>
              </button>
            );
          })}
        </div>
        {otherEvents.length > 0 && (
          <Field label="Or copy the layout of another event" className="max-w-md">
            <select className={inputCls} value="" disabled={copying} onChange={(e) => void copyFrom(e.target.value)}>
              <option value="">{copying ? "Copying…" : "Choose an event…"}</option>
              {otherEvents.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
            </select>
          </Field>
        )}
        {note && <p className="text-sm font-bold text-[#7a2f2f]">{note}</p>}
      </div>
    );
  }

  const pending = orders.filter((o) => o.s !== "sold");
  const areas = map.items.filter((i): i is AreaItem => i.type === "area");
  const hold = map.holds.find((h) => h.id === holdId);

  const scopePicker = (
    <Field group label="Each click changes">
      <div className="flex gap-1.5">
        {([["item", "Whole section"], ["row", "Row"], ["seat", "Seat"]] as const).map(([id, label]) => (
          <button key={id} type="button" className={choice(scope === id)} onClick={() => setScope(id)}>{label}</button>
        ))}
      </div>
    </Field>
  );

  return (
    <div onKeyDown={onKey} className="outline-none" tabIndex={-1}>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex flex-wrap gap-x-6 gap-y-1" role="tablist">
          {TABS.map((t, i) => (
            <button key={t.id} type="button" role="tab" aria-label={t.label} aria-selected={tab === t.id} className={`flex items-center gap-2 py-2 text-[15px] font-bold border-b-[3px] cursor-pointer ${tab === t.id ? "border-black" : "border-transparent text-[#666] hover:text-black"}`} onClick={() => { setTab(t.id); setNote(""); setCutting(false); }}>
              <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs ${tab === t.id ? "bg-black text-white" : "bg-[#ececec] text-[#555]"}`}>{i + 1}</span> {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-[#666] mr-2"><b className="text-black">{places.length.toLocaleString()}</b> places</span>
          <button type="button" className={toolBtn} disabled={!past.length} onClick={undo} title="Undo (Ctrl+Z)" aria-label="Undo"><Undo2 className="w-4 h-4" /></button>
          <button type="button" className={toolBtn} disabled={!future.length} onClick={redo} title="Redo (Ctrl+Y)" aria-label="Redo"><Redo2 className="w-4 h-4" /></button>
        </div>
      </div>

      <p className="text-[15px] text-[#333] mb-4">{TABS.find((t) => t.id === tab)!.note}</p>
      {tab === "layout" && (
        <div className="flex flex-wrap items-center gap-1.5 mb-3">
          <span className="text-xs font-bold text-[#666] mr-1 flex items-center gap-1"><Plus className="w-3.5 h-3.5" /> Add</span>
          {ADD.map((a) => (
            <button key={a.kind} type="button" className={toolBtn} onClick={() => add(a.kind)}>{a.icon} {a.label}</button>
          ))}
        </div>
      )}
      {note && <p role="status" className="mb-3 bg-[#f7ecec] text-[#7a2f2f] text-sm font-bold px-4 py-2.5">{note}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px] border border-[#e4e4e4]">
        <SeatCanvas
          map={shown}
          look={look}
          label="Seating layout"
          className="h-[60vh] min-h-[380px] lg:h-[560px]"
          areaNote={(a) => {
            const gone = Array.from({ length: a.capacity }, (_, i) => `${a.id}.${i + 1}`).filter((s) => locked.has(s)).length;
            return `Standing · ${a.capacity} places${gone ? `, ${gone} sold` : ""}`;
          }}
          onTap={onTap}
          editor={{
            selected: tab === "layout" ? selected : [],
            ghosts: cutting && one ? one.id : undefined,
            onGrab: (id, e) => {
              if (tab !== "layout" || cutting) return false;
              const ids = selected.includes(id) ? selected : e.shiftKey ? [...selected, id] : [id];
              drag.current = { dx: 0, dy: 0, ids };
              return true;
            },
            onDrag: (dx, dy) => {
              const d = drag.current;
              if (!d) return;
              d.dx += dx;
              d.dy += dy;
              if (d.ids !== selected) setSelected(d.ids);
              setDraft(moveItems(map, d.ids, d.dx, d.dy));
            },
            onDrop: () => {
              const d = drag.current;
              if (d) change(moveItems(map, d.ids, d.dx, d.dy));
              drag.current = null;
              setDraft(null);
            },
            onBox: (ids) => tab === "layout" && setSelected(ids),
          }}
        />

        <aside className="border-t lg:border-t-0 lg:border-l border-[#e4e4e4] p-4 space-y-4 lg:h-[560px] overflow-y-auto">
          {/* ── Layout: the selected item ── */}
          {tab === "layout" && items.length === 0 && (
            <div className={`${hint} space-y-2`}>
              <p className="text-[15px] font-bold text-black">Nothing selected</p>
              <p>Click a part of the map to change it, or drag it to move it.</p>
              <p>Drag empty space to look around. Hold Shift to select several parts.</p>
              <button type="button" className={`${btnOutline} mt-2`} onClick={() => {
                if (locked.size) return setNote("Some seats are sold or being bought, so the layout can’t be started again.");
                if (window.confirm("Clear the whole layout and start again?")) { change(EMPTY_MAP); setSelected([]); }
              }}>Start again</button>
            </div>
          )}
          {tab === "layout" && items.length > 0 && (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-sm">{one ? { rows: "Rows of seats", table: "Table", area: "Standing area", object: "Object", text: "Text" }[one.type] : `${items.length} items`}</span>
                <span className="flex gap-1.5">
                  <button type="button" className={toolBtn} onClick={duplicate} title="Duplicate (Ctrl+D)" aria-label="Duplicate"><Copy className="w-4 h-4" /></button>
                  <button type="button" className={toolBtn} onClick={remove} title="Delete" aria-label="Delete"><Trash2 className="w-4 h-4 text-[#7a2f2f]" /></button>
                </span>
              </div>
              {one && (
                <Field label={one.type === "text" ? "Text" : "Name"} hint={sells(one) ? "Printed on tickets." : undefined}>
                  <input className={inputCls} maxLength={40} value={one.label} onChange={(e) => patch({ label: e.target.value })} />
                </Field>
              )}
              {one?.type === "rows" && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Rows"><NumberInput value={one.rows} min={1} max={60} onChange={(rows) => patch<RowsItem>({ rows })} /></Field>
                    <Field label="Seats per row"><NumberInput value={one.seats} min={1} max={100} onChange={(seats) => patch<RowsItem>({ seats })} /></Field>
                  </div>
                  <button type="button" className={`${choice(cutting)} w-full`} onClick={() => setCutting((c) => !c)}>
                    {cutting ? "Done removing seats" : "Remove single seats"}
                  </button>
                  {cutting && <p className={hint}>Click a seat to take it out, for an aisle or a pillar. Click the outline to put it back.</p>}
                  <details>
                  <summary className="text-[13px] font-bold underline underline-offset-4 cursor-pointer">More options</summary>
                  <div className="space-y-4 mt-4">
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="First row">
                      <input className={inputCls} maxLength={3} value={one.rowStart} onChange={(e) => patch<RowsItem>({ rowStart: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} onBlur={() => !/^([A-Z]{1,2}|\d{1,3})$/.test(one.rowStart) && patch<RowsItem>({ rowStart: "A" })} placeholder="A or 1" />
                    </Field>
                    <Field label="Seat 1 is on">
                      <select className={inputCls} value={one.rtl ? "r" : "l"} onChange={(e) => patch<RowsItem>({ rtl: e.target.value === "r" })}>
                        <option value="l">Left</option>
                        <option value="r">Right</option>
                      </select>
                    </Field>
                  </div>
                  <Field label="Curve"><Slider label="Curve" value={one.curve} min={-100} max={100} onChange={(curve) => patch<RowsItem>({ curve })} /></Field>
                  <Field label="Turn"><Slider label="Turn" value={one.rotation} min={-180} max={180} onChange={(rotation) => patch({ rotation })} /></Field>
                  </div>
                  </details>
                </>
              )}
              {one?.type === "table" && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Shape">
                    <select className={inputCls} value={one.shape} onChange={(e) => patch<TableItem>({ shape: e.target.value === "rect" ? "rect" : "round" })}>
                      <option value="round">Round</option>
                      <option value="rect">Long</option>
                    </select>
                  </Field>
                  <Field label="Seats"><NumberInput value={one.seats} min={1} max={40} onChange={(seats) => patch<TableItem>({ seats })} /></Field>
                </div>
              )}
              {one?.type === "area" && <Field label="Places"><NumberInput value={one.capacity} min={1} max={5000} onChange={(capacity) => patch<AreaItem>({ capacity })} /></Field>}
              {one?.type === "object" && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Type">
                    <select className={inputCls} value={one.icon} onChange={(e) => {
                      const o = OBJECTS.find((x) => x.id === e.target.value)!;
                      patch<ObjectItem>({ icon: o.id, ...(OBJECTS.some((x) => x.label === one.label) || one.label === "Bar" || !one.label ? { label: o.id === "none" ? "" : o.label } : {}) });
                    }}>
                      {OBJECTS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                    </select>
                  </Field>
                  <Field label="Shape">
                    <select className={inputCls} value={one.shape} onChange={(e) => patch<ObjectItem>({ shape: e.target.value as ObjectItem["shape"] })}>
                      <option value="rect">Rectangle</option>
                      <option value="circle">Circle</option>
                      <option value="line">Line</option>
                    </select>
                  </Field>
                </div>
              )}
              {(one?.type === "area" || one?.type === "object") && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Width"><NumberInput value={Math.round(one.w)} min={one.type === "area" ? 30 : 10} max={4000} onChange={(w) => patch<AreaItem>({ w })} /></Field>
                  <Field label="Height"><NumberInput value={Math.round(one.h)} min={one.type === "area" ? 30 : 2} max={4000} onChange={(h) => patch<AreaItem>({ h })} /></Field>
                </div>
              )}
              {one?.type === "text" && <Field label="Size"><Slider label="Text size" value={one.size} min={8} max={80} step={1} onChange={(size) => patch<TextItem>({ size })} /></Field>}
              {one && one.type !== "rows" && <Field label="Turn"><Slider label="Turn" value={one.rotation} min={-180} max={180} onChange={(rotation) => patch({ rotation })} /></Field>}
            </>
          )}

          {/* ── Tickets: which package is sold where ── */}
          {tab === "tiers" && (
            <>
              {tiers.length === 0 ? <p className={hint}>Add your ticket packages in the Tickets step first.</p> : (
                <>
                  <Field group label="1. Choose a package">
                    <div className="space-y-1.5">
                      {tiers.map((t) => (
                        <button key={t.id} type="button" aria-pressed={brush === t.id} onClick={() => setBrush(t.id)} className={`w-full flex items-center gap-2.5 px-3 py-2 border text-left cursor-pointer ${brush === t.id ? "border-black bg-[#f7f7f7]" : "border-[#e4e4e4] hover:border-black"}`}>
                          <span className="w-3.5 h-3.5 rounded-full shrink-0" style={{ background: tierColor(tierIds, t.id) }} />
                          <span className="min-w-0 flex-1">
                            <span className="text-sm font-bold block truncate">{t.name}</span>
                            <span className="text-xs text-[#666] block">{t.price}{t.groupSize && t.groupSize > 1 ? ` · ${t.groupSize} seats each` : ""}</span>
                          </span>
                          <span className={`text-xs font-bold tabular-nums ${counts.by[t.id] ? "" : "text-[#7a4f0e]"}`}>{(counts.by[t.id] || 0).toLocaleString()}</span>
                        </button>
                      ))}
                      <button type="button" aria-pressed={!brush} onClick={() => setBrush("")} className={`w-full flex items-center gap-2.5 px-3 py-2 border text-left cursor-pointer ${!brush ? "border-black bg-[#f7f7f7]" : "border-[#e4e4e4] hover:border-black"}`}>
                        <span className="w-3.5 h-3.5 rounded-full shrink-0 bg-[#9ca3af]" />
                        <span className="text-sm font-bold flex-1">Not for sale</span>
                        <span className="text-xs font-bold tabular-nums">{counts.none.toLocaleString()}</span>
                      </button>
                    </div>
                  </Field>
                  <Field group label="2. Click the map. Each click changes:">{scopePicker.props.children}</Field>
                  <p className={hint}>Click again to take the package off. A seat can be sold with more than one package, e.g. a single ticket and a group of 4.</p>
                </>
              )}
            </>
          )}

          {/* ── Kept back ── */}
          {tab === "holds" && (
            <>
              <p className={hint}>You can still give these seats out yourself on the Issue ticket page.</p>
              <div className="space-y-1.5">
                {map.holds.map((h) => (
                  <div key={h.id} className={`flex items-center gap-1.5 border p-1.5 ${holdId === h.id ? "border-black" : "border-[#e4e4e4]"}`}>
                    <input aria-label="What these places are for" className="min-w-0 flex-1 px-2 py-1.5 text-sm font-bold outline-none bg-transparent" maxLength={60} value={h.label} onFocus={() => setHoldId(h.id)} onChange={(e) => change({ ...map, holds: map.holds.map((x) => (x.id === h.id ? { ...x, label: e.target.value } : x)) })} />
                    <span className="text-xs font-bold tabular-nums px-1">{h.seats.length}</span>
                    <button type="button" className="p-1.5 cursor-pointer hover:bg-[#f7ecec] text-[#7a2f2f]" title="Put these places back on sale" aria-label="Put these places back on sale" onClick={() => change({ ...map, holds: map.holds.filter((x) => x.id !== h.id) })}><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                ))}
                <button type="button" className={`${toolBtn} w-full justify-center`} onClick={newHold}><Plus className="w-3.5 h-3.5" /> New group</button>
              </div>
              {scopePicker}
              {hold && areas.map((a) => (
                <div key={a.id}>
                  <Field label={`${a.label}: places kept back`}>
                    <NumberInput value={hold.seats.filter((s) => s.startsWith(`${a.id}.`)).length} min={0} max={a.capacity} onChange={(n) => change(holdArea(map, hold.id, a, n, locked))} />
                  </Field>
                </div>
              ))}
              {pending.length > 0 && (
                <div className="border-t border-[#e4e4e4] pt-4 space-y-2">
                  <span className="text-sm font-bold block">Waiting for payment</span>
                  {pending.map((o) => {
                    const label = placesLabel(o.seats.map((s) => byId.get(s)).filter((p): p is Place => !!p));
                    return (
                      <div key={o.id} className="bg-[#f7f7f7] p-2.5 text-xs">
                        <span className="font-bold block">{label}</span>
                        <span className="text-[#666] block">{o.s === "pending" ? `Easypaisa ${o.id}` : "At the checkout"}{o.name ? ` · ${o.name}` : ""}</span>
                        <span className="text-[#666] block">Kept until {new Date(o.exp || 0).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                        {o.s === "pending" && onRelease && (
                          <button type="button" disabled={!!releasing} className="underline mt-1 cursor-pointer font-bold" onClick={async () => {
                            if (!window.confirm(`Put ${label} back on sale? Only do this if ${o.id} was never paid.`)) return;
                            setReleasing(o.id);
                            await onRelease(o.id);
                            setReleasing("");
                          }}>{releasing === o.id ? <Loader2 className="w-3 h-3 animate-spin inline" /> : "Put back on sale"}</button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </aside>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1.5 mt-3 text-xs text-[#666]">
        <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-full" style={{ background: SOLD }} /> Sold or being bought ({locked.size})</span>
        <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-full" style={{ background: HELD }} /> Kept back ({map.holds.reduce((n, h) => n + h.seats.length, 0)})</span>
        <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-full bg-[#9ca3af]" /> Not for sale ({counts.none})</span>
      </div>
    </div>
  );
}
