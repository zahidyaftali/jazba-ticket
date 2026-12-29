// Changes the layout editor makes to a seating map. Every function returns
// a new map and leaves the old one as it was (that's what undo goes back to).
import {
  itemSize, mapBounds, mapPlaces, sells,
  type AreaItem, type MapItem, type ObjectItem, type RowsItem, type SeatMap, type TableItem, type TextItem,
} from '../../../../api/_lib/seatMap';

export type NewItem = 'rows' | 'table' | 'area' | 'stage' | 'object' | 'text';
export type Scope = 'item' | 'row' | 'seat';

const PREFIX: Record<MapItem['type'], string> = { rows: 's', table: 't', area: 'a', object: 'o', text: 'x' };

function newId(map: SeatMap, type: MapItem['type']): string {
  const p = PREFIX[type];
  const used = map.items.filter((i) => i.id.replace(/\d+$/, '') === p).map((i) => Number(i.id.slice(p.length)));
  return `${p}${Math.max(0, ...used) + 1}`;
}

/** "Table 3" → "Table 4", skipping names already used. */
function nextName(map: SeatMap, name: string): string {
  const base = name.replace(/\s*\d+$/, '').trim() || 'Section';
  const taken = new Set(map.items.map((i) => i.label.toLowerCase()));
  for (let n = 1; ; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}

type Draft<T> = Omit<T, 'id' | 'x' | 'y' | 'rotation'> & Partial<Pick<BasePos, 'x' | 'y' | 'rotation'>>;
interface BasePos { x: number; y: number; rotation: number }
type AnyDraft = Draft<RowsItem> | Draft<TableItem> | Draft<AreaItem> | Draft<ObjectItem> | Draft<TextItem>;

const rowsItem = (label: string, rows: number, seats: number, more: Partial<RowsItem> = {}): Draft<RowsItem> => ({
  type: 'rows', label, rows, seats, rowStart: 'A', rtl: false, curve: 0, off: [], tiers: [], seatTiers: {}, ...more,
});
const stage = (w = 360): Draft<ObjectItem> => ({ type: 'object', shape: 'rect', icon: 'stage', label: 'Stage', w, h: 60 });

const DEFAULTS: Record<NewItem, (map: SeatMap) => AnyDraft> = {
  rows: (m) => rowsItem(nextName(m, 'Section'), 5, 10),
  table: (m) => ({ type: 'table', shape: 'round', label: nextName(m, 'Table'), seats: 8, tiers: [] }),
  area: (m) => ({ type: 'area', label: nextName(m, 'Standing'), w: 300, h: 140, capacity: 100, tiers: [] }),
  stage: () => stage(),
  object: () => ({ type: 'object', shape: 'rect', icon: 'drink', label: 'Bar', w: 120, h: 50 }),
  text: () => ({ type: 'text', label: 'Text', size: 18 }),
};

function put(map: SeatMap, draft: AnyDraft, x: number, y: number): SeatMap {
  const item = { rotation: 0, ...draft, id: newId(map, draft.type), x, y } as MapItem;
  return { ...map, items: [...map.items, item] };
}

/** Add an item below everything else (a stage goes on top). */
export function addItem(map: SeatMap, kind: NewItem): { map: SeatMap; id: string } {
  const draft = DEFAULTS[kind](map);
  const b = mapBounds(map);
  const h = itemSize({ ...draft, id: 'x1', x: 0, y: 0, rotation: 0 } as MapItem).h;
  const next = map.items.length
    ? put(map, draft, snap(b.x + b.w / 2), snap(kind === 'stage' ? b.y - h / 2 : b.y + b.h + h / 2 + 10))
    : put(map, draft, 0, 0);
  return { map: next, id: next.items[next.items.length - 1].id };
}

export const snap = (n: number) => Math.round(n / 13) * 13;

export function updateItem<T extends MapItem>(map: SeatMap, id: string, patch: Partial<T>): SeatMap {
  return tidy({ ...map, items: map.items.map((i) => (i.id === id ? ({ ...i, ...patch } as MapItem) : i)) });
}

/** Drop what refers to seats that no longer exist. */
function tidy(map: SeatMap): SeatMap {
  const items = map.items.map((i): MapItem => {
    if (i.type !== 'rows') return i;
    const inside = (k: string) => {
      const [r, s] = k.split('.').map(Number);
      return r <= i.rows && s <= i.seats;
    };
    return { ...i, off: i.off.filter(inside), seatTiers: Object.fromEntries(Object.entries(i.seatTiers).filter(([k]) => inside(k))) };
  });
  const next = { ...map, items };
  if (!map.holds.some((h) => h.seats.length)) return next;
  const known = new Set(mapPlaces(next).map((p) => p.id));
  return { ...next, holds: map.holds.map((h) => ({ ...h, seats: h.seats.filter((s) => known.has(s)) })) };
}

export function moveItems(map: SeatMap, ids: string[], dx: number, dy: number, snapTo = true): SeatMap {
  const s = snapTo ? snap : (n: number) => n;
  return { ...map, items: map.items.map((i) => (ids.includes(i.id) ? { ...i, x: s(i.x + dx), y: s(i.y + dy) } : i)) };
}

export function removeItems(map: SeatMap, ids: string[]): SeatMap {
  return tidy({ ...map, items: map.items.filter((i) => !ids.includes(i.id)) });
}

export function duplicateItems(map: SeatMap, ids: string[]): { map: SeatMap; ids: string[] } {
  const chosen = map.items.filter((i) => ids.includes(i.id));
  // Side by side: the copies go to the right of the group.
  const b = mapBounds({ ...map, items: chosen });
  let next = map;
  const made: string[] = [];
  for (const i of chosen) {
    const id = newId(next, i.type);
    const label = sells(i) ? nextName(next, i.label) : i.label;
    next = { ...next, items: [...next.items, { ...structuredClone(i), id, label, x: snap(i.x + b.w - 20), y: i.y }] };
    made.push(id);
  }
  return { map: next, ids: made };
}

/** The seats meant by a tap, as "row.seat" keys. */
function keysFor(item: RowsItem, seat: string, scope: Scope): string[] {
  const [, row, n] = seat.split('.');
  if (scope === 'seat') return [`${row}.${n}`];
  const rows = scope === 'row' ? [Number(row)] : Array.from({ length: item.rows }, (_, i) => i + 1);
  return rows.flatMap((r) => Array.from({ length: item.seats }, (_, i) => `${r}.${i + 1}`));
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Sell a package on a section, row or seat — or stop, when it already is.
 *  tier '' takes everything off sale there. */
export function paintTier(map: SeatMap, itemId: string, seat: string, scope: Scope, tier: string): SeatMap {
  const toggle = (list: string[], on: boolean) => (!tier ? [] : on ? [...new Set([...list, tier])] : list.filter((t) => t !== tier));
  return {
    ...map,
    items: map.items.map((i): MapItem => {
      if (i.id !== itemId || !sells(i)) return i;
      if (i.type !== 'rows') return { ...i, tiers: toggle(i.tiers, !i.tiers.includes(tier)) };
      const keys = keysFor(i, seat, scope).filter((k) => !i.off.includes(k));
      const at = (k: string) => i.seatTiers[k] || i.tiers;
      const on = !keys.every((k) => at(k).includes(tier));
      if (scope === 'item') {
        const tiers = toggle(i.tiers, on);
        const kept = Object.entries(i.seatTiers).map(([k, v]) => [k, toggle(v, on)] as const).filter(([, v]) => !same(v, tiers));
        return { ...i, tiers, seatTiers: tier ? Object.fromEntries(kept) : {} };
      }
      const seatTiers = { ...i.seatTiers };
      for (const k of keys) {
        const next = toggle(at(k), on);
        if (same(next, i.tiers)) delete seatTiers[k];
        else seatTiers[k] = next;
      }
      return { ...i, seatTiers };
    }),
  };
}

/** Take a seat out of its section (an aisle, a pillar), or put it back. */
export function toggleSeat(map: SeatMap, itemId: string, seat: string): SeatMap {
  const item = map.items.find((i) => i.id === itemId);
  if (item?.type !== 'rows') return map;
  const key = seat.split('.').slice(1).join('.');
  return updateItem<RowsItem>(map, itemId, { off: item.off.includes(key) ? item.off.filter((k) => k !== key) : [...item.off, key] });
}

/** Keep places off sale in a hold, or let them go when they all are. */
export function toggleHold(map: SeatMap, holdId: string, itemId: string, seat: string, scope: Scope, skip: Set<string>): SeatMap {
  const item = map.items.find((i) => i.id === itemId);
  if (!item || !sells(item) || item.type === 'area') return map;
  const keys = item.type === 'rows' ? new Set(keysFor(item, seat, scope).map((k) => `${item.id}.${k}`)) : scope === 'seat' ? new Set([seat]) : null;
  const ids = mapPlaces({ ...map, items: [item] }).map((p) => p.id).filter((id) => (!keys || keys.has(id)) && !skip.has(id));
  const current = new Set(map.holds.find((h) => h.id === holdId)?.seats);
  const off = ids.length > 0 && ids.every((id) => current.has(id));
  return {
    ...map,
    holds: map.holds.map((h) => {
      const rest = h.seats.filter((s) => !ids.includes(s));
      return { ...h, seats: h.id === holdId && !off ? [...rest, ...ids] : rest };
    }),
  };
}

/** How many places of a standing area a hold keeps back. */
export function holdArea(map: SeatMap, holdId: string, area: AreaItem, count: number, skip: Set<string>): SeatMap {
  const elsewhere = new Set(map.holds.filter((h) => h.id !== holdId).flatMap((h) => h.seats));
  const free: string[] = [];
  // From the end, as buyers are given the first ones.
  for (let n = area.capacity; n >= 1 && free.length < count; n--) {
    const id = `${area.id}.${n}`;
    if (!elsewhere.has(id) && !skip.has(id)) free.push(id);
  }
  return { ...map, holds: map.holds.map((h) => (h.id === holdId ? { ...h, seats: [...h.seats.filter((s) => !s.startsWith(`${area.id}.`)), ...free] } : h)) };
}

// ── Starting points ───────────────────────────────────────────────────────

const EMPTY: SeatMap = { version: 1, items: [], holds: [] };
const build = (...parts: Array<[AnyDraft, number, number]>): SeatMap => parts.reduce((m, [d, x, y]) => put(m, d, x, y), EMPTY);

export const TEMPLATES: Array<{ id: string; name: string; note: string; make: () => SeatMap }> = [
  {
    id: 'theatre', name: 'Theatre', note: 'Rows of seats facing a stage',
    make: () => build(
      [stage(420), 0, 0],
      [rowsItem('Front', 5, 20, { curve: 25 }), 0, 169],
      [rowsItem('Middle', 6, 24, { curve: 25 }), 0, 377],
      [rowsItem('Back', 6, 28, { curve: 25 }), 0, 611],
    ),
  },
  {
    id: 'tables', name: 'Tables', note: 'Round tables for a dinner or mehfil',
    make: () => build(
      [stage(), 0, 0],
      ...Array.from({ length: 12 }, (_, i): [AnyDraft, number, number] => [
        { type: 'table', shape: 'round', label: `Table ${i + 1}`, seats: 8, tiers: [] }, ((i % 4) - 1.5) * 169, 156 + Math.floor(i / 4) * 169,
      ]),
    ),
  },
  {
    id: 'mixed', name: 'Seats and standing', note: 'Front rows with standing behind',
    make: () => build(
      [stage(420), 0, 0],
      [rowsItem('Front', 4, 20), 0, 143],
      [{ type: 'area', label: 'Standing', w: 520, h: 180, capacity: 200, tiers: [] }, 0, 325],
    ),
  },
  { id: 'blank', name: 'Blank', note: 'Start with just a stage', make: () => build([stage(), 0, 0]) },
];
