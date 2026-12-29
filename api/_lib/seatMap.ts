// The seat map of an event: what the layout editor draws, what buyers pick
// from, and what the server checks before it gives anyone a seat. Pure code
// (no imports), shared by the site and the API so all three always agree.
//
// A map is a list of items on a canvas. Seating rows, tables and standing
// areas hold "places"; objects (stage, bar…) and text are only drawn. A
// standing area's places have no number of their own: buyers choose how
// many, and the server takes the next free ones.

/** Distance between two neighbouring seats, in canvas units. */
export const PITCH = 26;
export const SEAT_R = 10;

export const MAX_ITEMS = 200;
export const MAX_PLACES = 5000;
/** Places one order can take (the ids must fit in one Stripe metadata value). */
export const MAX_ORDER_PLACES = 40;

interface BaseItem {
  id: string;
  label: string;
  /** Centre of the item. */
  x: number;
  y: number;
  rotation: number;
}

interface PlaceItem extends BaseItem {
  /** Packages sold here. Empty = not for sale. */
  tiers: string[];
}

export interface RowsItem extends PlaceItem {
  type: 'rows';
  rows: number;
  seats: number;
  /** First row's name: "A" (A, B, C…) or "1" (1, 2, 3…). */
  rowStart: string;
  /** Seat 1 on the right. */
  rtl: boolean;
  /** −100…100: how far the ends bend towards (+) or away from the front. */
  curve: number;
  /** Seats that don't exist (aisles, pillars), as "row.seat". */
  off: string[];
  /** Other packages for single seats, as "row.seat" → packages. */
  seatTiers: Record<string, string[]>;
}

export interface TableItem extends PlaceItem {
  type: 'table';
  shape: 'round' | 'rect';
  seats: number;
}

export interface AreaItem extends PlaceItem {
  type: 'area';
  w: number;
  h: number;
  capacity: number;
}

export const OBJECT_ICONS = ['stage', 'food', 'drink', 'toilets', 'exit', 'dance', 'none'] as const;
export type ObjectIcon = (typeof OBJECT_ICONS)[number];

export interface ObjectItem extends BaseItem {
  type: 'object';
  shape: 'rect' | 'circle' | 'line';
  icon: ObjectIcon;
  w: number;
  h: number;
}

export interface TextItem extends BaseItem {
  type: 'text';
  size: number;
}

export type SellingItem = RowsItem | TableItem | AreaItem;
export type MapItem = SellingItem | ObjectItem | TextItem;

/** Places kept off sale by the team (sound desk, press, family…). */
export interface SeatHold {
  id: string;
  label: string;
  seats: string[];
}

export interface SeatMap {
  version: 1;
  items: MapItem[];
  holds: SeatHold[];
}

export const EMPTY_MAP: SeatMap = { version: 1, items: [], holds: [] };

export interface Place {
  id: string;
  itemId: string;
  kind: 'seat' | 'area';
  /** 1-based; 0 for tables and areas. */
  row: number;
  n: number;
  /** "Silver · Row B" — seats with the same one are printed together. */
  group: string;
  label: string;
  /** Position on the canvas. */
  x: number;
  y: number;
  tiers: string[];
}

export const sells = (i: MapItem): i is SellingItem => i.type === 'rows' || i.type === 'table' || i.type === 'area';

/** "A" + 0 → A, + 27 → AB; "1" + 2 → 3. */
export function rowName(start: string, index: number): string {
  if (/^\d+$/.test(start)) return String(Number(start) + index);
  let n = 0;
  for (const c of start.toUpperCase()) n = n * 26 + (c.charCodeAt(0) - 64);
  n += index;
  let out = '';
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out || 'A';
}

// ── Geometry ──────────────────────────────────────────────────────────────

/** Seat positions inside an item, before it is moved and turned. */
export function localSeats(item: RowsItem | TableItem): Array<{ row: number; n: number; x: number; y: number }> {
  const out: Array<{ row: number; n: number; x: number; y: number }> = [];
  if (item.type === 'rows') {
    const half = Math.max(1, ((item.seats - 1) * PITCH) / 2);
    for (let r = 1; r <= item.rows; r++) {
      for (let s = 1; s <= item.seats; s++) {
        const x = (s - (item.seats + 1) / 2) * PITCH;
        const bend = (item.curve / 100) * half * 0.4 * (x / half) ** 2;
        out.push({ row: r, n: item.rtl ? item.seats + 1 - s : s, x, y: (r - (item.rows + 1) / 2) * PITCH - bend });
      }
    }
    return out;
  }
  const t = tableSize(item);
  if (item.shape === 'round') {
    for (let i = 0; i < item.seats; i++) {
      const a = (i / item.seats) * Math.PI * 2 - Math.PI / 2;
      out.push({ row: 0, n: i + 1, x: Math.cos(a) * (t.w / 2 + SEAT_R + 4), y: Math.sin(a) * (t.w / 2 + SEAT_R + 4) });
    }
    return out;
  }
  const top = Math.ceil(item.seats / 2);
  for (let i = 0; i < item.seats; i++) {
    const upper = i < top;
    const count = upper ? top : item.seats - top;
    // Round the table: along the top, then back along the bottom.
    const slot = upper ? i : count - 1 - (i - top);
    out.push({ row: 0, n: i + 1, x: (slot - (count - 1) / 2) * PITCH, y: (upper ? -1 : 1) * (t.h / 2 + SEAT_R + 4) });
  }
  return out;
}

/** The table top itself. */
export function tableSize(item: TableItem): { w: number; h: number } {
  if (item.shape === 'round') {
    const d = Math.max(44, (item.seats * PITCH) / Math.PI - 2 * SEAT_R - 8 + 14);
    return { w: d, h: d };
  }
  return { w: Math.max(44, Math.ceil(item.seats / 2) * PITCH), h: 40 };
}

/** Width and height of an item before it is turned. */
export function itemSize(item: MapItem): { w: number; h: number } {
  if (item.type === 'rows') {
    const half = ((item.seats - 1) * PITCH) / 2;
    return { w: item.seats * PITCH + 8, h: item.rows * PITCH + 8 + Math.abs(item.curve / 100) * half * 0.8 };
  }
  if (item.type === 'table') {
    const t = tableSize(item);
    const ring = 4 * SEAT_R + 12;
    return item.shape === 'round' ? { w: t.w + ring, h: t.w + ring } : { w: t.w + 8, h: t.h + ring };
  }
  if (item.type === 'text') return { w: Math.max(20, item.label.length * item.size * 0.58), h: item.size * 1.4 };
  return { w: item.w, h: item.h };
}

/** The box around everything on the map. */
export function mapBounds(map: SeatMap): { x: number; y: number; w: number; h: number } {
  if (!map.items.length) return { x: -300, y: -200, w: 600, h: 400 };
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const i of map.items) {
    const { w, h } = itemSize(i);
    const a = (i.rotation * Math.PI) / 180;
    const bw = (Math.abs(Math.cos(a)) * w + Math.abs(Math.sin(a)) * h) / 2;
    const bh = (Math.abs(Math.sin(a)) * w + Math.abs(Math.cos(a)) * h) / 2;
    // Room above for the section's name.
    x1 = Math.min(x1, i.x - bw); x2 = Math.max(x2, i.x + bw);
    y1 = Math.min(y1, i.y - bh - (i.type === 'rows' ? 20 : 0)); y2 = Math.max(y2, i.y + bh);
  }
  const pad = 24;
  return { x: x1 - pad, y: y1 - pad, w: x2 - x1 + pad * 2, h: y2 - y1 + pad * 2 };
}

// ── Places ────────────────────────────────────────────────────────────────

/** Every place on the map, in map order (row by row, seat by seat). */
export function mapPlaces(map: SeatMap): Place[] {
  const out: Place[] = [];
  for (const item of map.items) {
    if (!sells(item)) continue;
    if (item.type === 'area') {
      for (let n = 1; n <= item.capacity; n++) {
        out.push({ id: `${item.id}.${n}`, itemId: item.id, kind: 'area', row: 0, n, group: item.label, label: item.label, x: item.x, y: item.y, tiers: item.tiers });
      }
      continue;
    }
    const a = (item.rotation * Math.PI) / 180;
    const off = item.type === 'rows' ? new Set(item.off) : null;
    const seats = localSeats(item)
      .filter((s) => !off?.has(`${s.row}.${s.n}`))
      .sort((p, q) => p.row - q.row || p.n - q.n);
    for (const s of seats) {
      const key = `${s.row}.${s.n}`;
      const group = item.type === 'rows' ? `${item.label} · Row ${rowName(item.rowStart, s.row - 1)}` : item.label;
      out.push({
        id: item.type === 'rows' ? `${item.id}.${key}` : `${item.id}.${s.n}`,
        itemId: item.id,
        kind: 'seat',
        row: s.row,
        n: s.n,
        group,
        label: `${group} · Seat ${s.n}`,
        x: item.x + s.x * Math.cos(a) - s.y * Math.sin(a),
        y: item.y + s.x * Math.sin(a) + s.y * Math.cos(a),
        tiers: (item.type === 'rows' && item.seatTiers[key]) || item.tiers,
      });
    }
  }
  return out;
}

/** "Silver · Row B 4–7, 9; Standing × 2" — short enough for a ticket. */
export function placesLabel(places: Place[]): string {
  const groups = new Map<string, Place[]>();
  for (const p of places) groups.set(p.group, [...(groups.get(p.group) || []), p]);
  return [...groups].map(([group, list]) => {
    if (list[0].kind === 'area') return list.length > 1 ? `${group} × ${list.length}` : group;
    const ns = list.map((p) => p.n).sort((a, b) => a - b);
    const runs: string[] = [];
    for (let i = 0; i < ns.length; ) {
      let j = i;
      while (ns[j + 1] === ns[j] + 1) j++;
      runs.push(j > i ? `${ns[i]}–${ns[j]}` : String(ns[i]));
      i = j + 1;
    }
    return `${group}${list[0].row ? ' ' : ' · '}${list[0].row ? '' : ns.length > 1 ? 'Seats ' : 'Seat '}${runs.join(', ')}`;
  }).join('; ');
}

/** Places the team keeps off sale. */
export const heldPlaces = (map: SeatMap): Set<string> => new Set(map.holds.flatMap((h) => h.seats));

/** Middle of the stage, or the top of the map when none is drawn. */
function front(map: SeatMap): { x: number; y: number } {
  const stage = map.items.find((i) => i.type === 'object' && i.icon === 'stage');
  if (stage) return { x: stage.x, y: stage.y };
  const b = mapBounds(map);
  return { x: b.x + b.w / 2, y: b.y };
}

/** The best free places for a package: together, and near the stage.
 *  `groupSize` people of one ticket are kept together even when the whole
 *  order can't be. null when there aren't enough. */
export function bestPlaces(map: SeatMap, places: Place[], isFree: (p: Place) => boolean, tier: string, count: number, groupSize = 1): Place[] | null {
  const open = places.filter((p) => p.tiers.includes(tier) && isFree(p));
  if (open.length < count) return null;
  const f = front(map);
  const far = (list: Place[]) => list.reduce((sum, p) => sum + Math.hypot(p.x - f.x, p.y - f.y), 0) / list.length;
  const runsOf = (from: Place[], size: number): Place[][] => {
    const runs: Place[][] = [];
    for (let i = 0; i + size <= from.length; i++) {
      const run = from.slice(i, i + size);
      const together = run.every((p, k) => p.group === run[0].group && p.itemId === run[0].itemId && (p.kind === 'area' || !k || p.n === run[k - 1].n + 1));
      if (together) runs.push(run);
    }
    return runs.sort((a, b) => far(a) - far(b));
  };
  const whole = runsOf(open, count)[0];
  if (whole) return whole;
  let left = open;
  const out: Place[] = [];
  for (let size = Math.max(1, Math.min(groupSize, count)); out.length < count; ) {
    const run = runsOf(left, Math.min(size, count - out.length))[0];
    if (!run) {
      size -= 1;
      if (size < 1) return null;
      continue;
    }
    out.push(...run);
    left = left.filter((p) => !run.includes(p));
  }
  return out;
}

/** The free seats picked together when a group ticket's buyer taps `from`:
 *  that seat and its nearest free neighbours in the same row or table. */
export function groupFrom(places: Place[], isFree: (p: Place) => boolean, tier: string, from: Place, size: number): Place[] | null {
  const row = places.filter((p) => p.itemId === from.itemId && p.row === from.row && p.tiers.includes(tier) && isFree(p));
  const at = row.findIndex((p) => p.id === from.id);
  if (at < 0 || row.length < size) return null;
  let best: Place[] | null = null;
  for (let i = Math.max(0, at - size + 1); i <= at && i + size <= row.length; i++) {
    const run = row.slice(i, i + size);
    const span = run[size - 1].n - run[0].n;
    // Starting at the tapped seat wins a tie.
    if (!best || span <= best[size - 1].n - best[0].n) best = run;
  }
  return best;
}

// ── Checking a map sent by the editor ─────────────────────────────────────

const num = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const int = (v: unknown, min: number, max: number, fallback: number) => Math.round(num(v, min, max, fallback));
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const TIER_RE = /^[a-z0-9-]{1,64}$/;
const tierList = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((t): t is string => typeof t === 'string' && TIER_RE.test(t)))].slice(0, 30) : []);
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/** A map as stored: only known fields, within limits. Throws an Error with
 *  a message for the editor when it can't be used. */
export function cleanMap(raw: any): SeatMap {
  const rawItems = list(raw?.items);
  if (rawItems.length > MAX_ITEMS) throw new Error(`A layout can have at most ${MAX_ITEMS} items.`);
  const ids = new Set<string>();
  const labels = new Set<string>();
  const items = rawItems.map((r): MapItem => {
    const id = String(r?.id || '');
    if (!/^[a-z]{1,2}\d{1,3}$/.test(id) || ids.has(id)) throw new Error('This layout has a damaged item. Reload and try again.');
    ids.add(id);
    const base = { id, label: text(r.label, 40), x: num(r.x, -20000, 20000, 0), y: num(r.y, -20000, 20000, 0), rotation: int(r.rotation, -360, 360, 0) };
    if (r.type === 'object') {
      return {
        ...base,
        type: 'object',
        shape: r.shape === 'circle' || r.shape === 'line' ? r.shape : 'rect',
        icon: OBJECT_ICONS.includes(r.icon) ? r.icon : 'none',
        w: num(r.w, 10, 4000, 200),
        h: num(r.h, 2, 4000, 60),
      };
    }
    if (r.type === 'text') return { ...base, type: 'text', size: int(r.size, 8, 120, 18) };
    if (r.type !== 'rows' && r.type !== 'table' && r.type !== 'area') throw new Error('This layout has an unknown item.');
    if (!base.label) throw new Error('Give every section, table and standing area a name: it’s printed on the tickets.');
    const key = base.label.toLowerCase();
    if (labels.has(key)) throw new Error(`Two parts of the layout are called “${base.label}”. Give each its own name.`);
    labels.add(key);
    const tiers = tierList(r.tiers);
    if (r.type === 'area') return { ...base, type: 'area', tiers, w: num(r.w, 30, 4000, 240), h: num(r.h, 30, 4000, 140), capacity: int(r.capacity, 1, MAX_PLACES, 100) };
    if (r.type === 'table') return { ...base, type: 'table', tiers, shape: r.shape === 'rect' ? 'rect' : 'round', seats: int(r.seats, 1, 40, 8) };
    const rows = int(r.rows, 1, 60, 5);
    const seats = int(r.seats, 1, 100, 10);
    const inside = (k: string) => {
      const m = /^(\d{1,2})\.(\d{1,3})$/.exec(k);
      return !!m && +m[1] >= 1 && +m[1] <= rows && +m[2] >= 1 && +m[2] <= seats;
    };
    const seatTiers: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(r.seatTiers || {})) if (inside(k)) seatTiers[k] = tierList(v);
    return {
      ...base,
      type: 'rows',
      tiers,
      rows,
      seats,
      rowStart: /^([A-Za-z]{1,2}|\d{1,3})$/.test(String(r.rowStart || '')) ? String(r.rowStart).toUpperCase() : 'A',
      rtl: r.rtl === true,
      curve: int(r.curve, -100, 100, 0),
      off: [...new Set(list(r.off).filter((k) => typeof k === 'string' && inside(k)))] as string[],
      seatTiers,
    };
  });
  const map: SeatMap = { version: 1, items, holds: [] };
  const total = items.reduce((n, i) => n + (i.type === 'rows' ? i.rows * i.seats : i.type === 'table' ? i.seats : i.type === 'area' ? i.capacity : 0), 0);
  if (total > MAX_PLACES) throw new Error(`A layout can have at most ${MAX_PLACES.toLocaleString('en-US')} places.`);
  const known = new Set(mapPlaces(map).map((p) => p.id));
  const used = new Set<string>();
  map.holds = list(raw?.holds).slice(0, 50).map((h, i) => ({
    id: /^h\d{1,3}$/.test(String(h?.id || '')) ? h.id : `h${i + 1}`,
    label: text(h?.label, 60) || 'Held',
    seats: list(h?.seats).filter((s): s is string => {
      if (typeof s !== 'string' || !known.has(s) || used.has(s)) return false;
      used.add(s);
      return true;
    }),
  }));
  return map;
}
