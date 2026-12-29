import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';
import {
  SEAT_R, itemSize, localSeats, mapBounds, rowName, tableSize,
  type AreaItem, type MapItem, type ObjectItem, type RowsItem, type SeatMap, type TableItem,
} from '../../../api/_lib/seatMap';

// Draws a seating layout: for buyers choosing seats, for the team giving
// them out, and as the canvas of the layout editor. It zooms (buttons,
// pinch, Ctrl + wheel) and is dragged around when zoomed in.

/** One colour per package, in the event's order. Yellow is kept for the
 *  buyer's own choice and grey for places that are gone. */
const TIER_COLORS = ['#1d4ed8', '#b45309', '#0f766e', '#7c3aed', '#be185d', '#4d7c0f', '#0e7490', '#9f1239', '#475569', '#a16207'];
export const tierColor = (tierIds: string[], tier: string | undefined): string => {
  const i = tier ? tierIds.indexOf(tier) : -1;
  return i < 0 ? '#9ca3af' : TIER_COLORS[i % TIER_COLORS.length];
};

export interface SeatLook {
  fill: string;
  /** Selected: yellow with a black ring. */
  on?: boolean;
  /** Drawn faintly (another package's). */
  dim?: boolean;
  /** Can't be taken. */
  gone?: boolean;
  /** A small mark: kept back by the team. */
  mark?: boolean;
  title?: string;
}

export interface CanvasTap {
  seat?: string;
  item?: string;
}

interface View { x: number; y: number; w: number; h: number }

const OBJECT_ICON_TEXT: Record<string, string> = { food: '🍴', drink: '🍸', toilets: '🚻', exit: '🚪', dance: '🪩', stage: '', none: '' };

function fitView(map: SeatMap, ratio: number, margin = 1): View {
  const b = mapBounds(map);
  const w = Math.max(b.w, b.h * ratio) * margin;
  const h = w / ratio;
  return { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h };
}

const RowsView = ({ item, look, numbers, ghosts }: { item: RowsItem; look: (id: string) => SeatLook; numbers: boolean; ghosts: boolean }) => {
  const seats = localSeats(item);
  const off = new Set(item.off);
  const size = itemSize(item);
  const ends = new Map<number, { left: number; right: number; ly: number; ry: number }>();
  for (const s of seats) {
    const e = ends.get(s.row);
    if (!e) ends.set(s.row, { left: s.x, right: s.x, ly: s.y, ry: s.y });
    else if (s.x < e.left) { e.left = s.x; e.ly = s.y; } else if (s.x > e.right) { e.right = s.x; e.ry = s.y; }
  }
  const top = Math.min(...seats.map((s) => s.y)) - SEAT_R - 8;
  return (
    <>
      <rect x={-size.w / 2 - 18} y={top - 18} width={size.w + 36} height={Math.max(...seats.map((s) => s.y)) + SEAT_R + 8 - top + 18} fill="transparent" />
      <text x={0} y={top} textAnchor="middle" fontSize={13} fontWeight={700} fill="#111" pointerEvents="none">{item.label}</text>
      {[...ends].map(([row, e]) => (
        <g key={row} fontSize={10} fontWeight={700} fill="#8a8a8a" textAnchor="middle" pointerEvents="none">
          <text x={e.left - SEAT_R - 9} y={e.ly + 3.5}>{rowName(item.rowStart, row - 1)}</text>
          {item.seats > 1 && <text x={e.right + SEAT_R + 9} y={e.ry + 3.5}>{rowName(item.rowStart, row - 1)}</text>}
        </g>
      ))}
      {seats.filter((s) => !off.has(`${s.row}.${s.n}`)).map((s) => (
        <Seat key={`${s.row}.${s.n}`} id={`${item.id}.${s.row}.${s.n}`} x={s.x} y={s.y} n={s.n} look={look} numbers={numbers} turn={-item.rotation} />
      ))}
      {ghosts && seats.filter((s) => off.has(`${s.row}.${s.n}`)).map((s) => (
        <circle key={`off${s.row}.${s.n}`} data-seat={`${item.id}.${s.row}.${s.n}`} cx={s.x} cy={s.y} r={SEAT_R - 1} fill="#fff" stroke="#b0b0b0" strokeDasharray="3 3" style={{ cursor: 'pointer' }} />
      ))}
    </>
  );
};

const Seat: React.FC<{ id: string; x: number; y: number; n: number; look: (id: string) => SeatLook; numbers: boolean; turn: number }> = ({ id, x, y, n, look, numbers, turn }) => {
  const l = look(id);
  return (
    <g data-seat={id} opacity={l.dim ? 0.28 : 1} style={{ cursor: l.gone ? 'not-allowed' : 'pointer' }}>
      {l.title && <title>{l.title}</title>}
      {/* A larger, unseen target, so small seats are easy to hit. */}
      <circle cx={x} cy={y} r={SEAT_R + 3} fill="transparent" />
      <circle cx={x} cy={y} r={l.gone ? SEAT_R - 2 : SEAT_R} fill={l.on ? '#ffed00' : l.fill} stroke={l.on ? '#000' : 'none'} strokeWidth={2.5} />
      {l.mark && <path d={`M${x - 4} ${y - 4}L${x + 4} ${y + 4}M${x + 4} ${y - 4}L${x - 4} ${y + 4}`} stroke="#fff" strokeWidth={2} />}
      {(numbers || l.on) && !l.mark && !l.gone && (
        <text x={x} y={y + 3.2} transform={turn ? `rotate(${turn} ${x} ${y})` : undefined} textAnchor="middle" fontSize={9} fontWeight={700} fill={l.on ? '#000' : '#fff'} pointerEvents="none">{n}</text>
      )}
    </g>
  );
};

const TableView = ({ item, look, numbers }: { item: TableItem; look: (id: string) => SeatLook; numbers: boolean }) => {
  const t = tableSize(item);
  const cut = item.shape === 'round' ? Math.max(5, Math.floor(t.w / 6.5)) : Math.max(4, Math.floor(t.w / 6.5));
  return (
    <>
      {item.shape === 'round'
        ? <circle r={t.w / 2} fill="#f2f2f2" stroke="#c4c4c4" />
        : <rect x={-t.w / 2} y={-t.h / 2} width={t.w} height={t.h} fill="#f2f2f2" stroke="#c4c4c4" />}
      <text y={4} transform={`rotate(${-item.rotation})`} textAnchor="middle" fontSize={11} fontWeight={700} fill="#111" pointerEvents="none">
        {item.label.length > cut ? `${item.label.slice(0, cut - 1)}…` : item.label}
      </text>
      {localSeats(item).map((s) => <Seat key={s.n} id={`${item.id}.${s.n}`} x={s.x} y={s.y} n={s.n} look={look} numbers={numbers} turn={-item.rotation} />)}
    </>
  );
};

const AreaView = ({ item, look, note }: { item: AreaItem; look: (id: string) => SeatLook; note: string }) => {
  const l = look(`${item.id}.*`);
  return (
    <g data-seat={`${item.id}.*`} opacity={l.dim ? 0.4 : 1} style={{ cursor: l.gone ? 'not-allowed' : 'pointer' }}>
      <rect x={-item.w / 2} y={-item.h / 2} width={item.w} height={item.h} fill={l.on ? '#ffed00' : l.fill} fillOpacity={l.on ? 0.55 : 0.16} stroke={l.on ? '#000' : l.fill} strokeWidth={l.on ? 3 : 2} strokeDasharray={l.on ? undefined : '6 4'} />
      <text y={-2} textAnchor="middle" fontSize={15} fontWeight={700} fill="#111" pointerEvents="none">{item.label}</text>
      <text y={16} textAnchor="middle" fontSize={11} fontWeight={600} fill="#444" pointerEvents="none">{note}</text>
    </g>
  );
};

const ObjectView = ({ item }: { item: ObjectItem }) => {
  const stage = item.icon === 'stage';
  const fill = stage ? '#111' : '#e8e8e8';
  const icon = OBJECT_ICON_TEXT[item.icon] || '';
  if (item.shape === 'line') {
    return (
      <>
        <rect x={-item.w / 2} y={-8} width={item.w} height={16} fill="transparent" />
        <line x1={-item.w / 2} x2={item.w / 2} y1={0} y2={0} stroke="#777" strokeWidth={Math.min(12, Math.max(2, item.h))} />
        {item.label && <text y={-8} textAnchor="middle" fontSize={11} fontWeight={600} fill="#666" pointerEvents="none">{item.label}</text>}
      </>
    );
  }
  return (
    <>
      {item.shape === 'circle'
        ? <ellipse rx={item.w / 2} ry={item.h / 2} fill={fill} />
        : <rect x={-item.w / 2} y={-item.h / 2} width={item.w} height={item.h} fill={fill} />}
      <text y={5} textAnchor="middle" fontSize={stage ? 18 : 13} fontWeight={700} letterSpacing={stage ? 2 : 0} fill={stage ? '#ffed00' : '#333'} pointerEvents="none">
        {[icon, stage ? item.label.toUpperCase() : item.label].filter(Boolean).join(' ')}
      </text>
    </>
  );
};

const ItemView = React.memo(function ItemView({ item, look, numbers, note, ghosts }: { item: MapItem; look: (id: string) => SeatLook; numbers: boolean; note: string; ghosts: boolean }) {
  return (
    <g data-item={item.id} transform={`translate(${item.x} ${item.y}) rotate(${item.rotation})`}>
      {item.type === 'rows' ? <RowsView item={item} look={look} numbers={numbers} ghosts={ghosts} />
        : item.type === 'table' ? <TableView item={item} look={look} numbers={numbers} />
        : item.type === 'area' ? <AreaView item={item} look={look} note={note} />
        : item.type === 'object' ? <ObjectView item={item} />
        : <text y={item.size / 3} textAnchor="middle" fontSize={item.size} fontWeight={600} fill="#333">{item.label || 'Text'}</text>}
    </g>
  );
});

export default function SeatCanvas({
  map, look, areaNote, onTap, className = '', label, editor, still = false,
}: {
  /** Just a picture: no zoom buttons, nothing to tap. */
  still?: boolean;
  map: SeatMap;
  /** How a seat ("s1.2.4") or a whole standing area ("a2.*") looks. Keep the
   *  function the same between renders while nothing changed. */
  look: (id: string) => SeatLook;
  areaNote?: (item: AreaItem) => string;
  onTap?: (tap: CanvasTap, e: React.PointerEvent) => void;
  className?: string;
  label: string;
  /** Editing: items are selected and dragged. */
  editor?: {
    selected: string[];
    /** Show the removed seats of this section, to bring them back. */
    ghosts?: string;
    /** Press on an item; true = its drag moves the item rather than the map. */
    onGrab: (item: string, e: React.PointerEvent) => boolean;
    onDrag: (dx: number, dy: number) => void;
    onDrop: () => void;
    /** Dragging over empty canvas draws a box around items (Shift). */
    onBox: (ids: string[]) => void;
  };
}) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [ratio, setRatio] = useState(1.5);
  const [pxWidth, setPxWidth] = useState(600);
  const [view, setView] = useState<View>(() => fitView(map, 1.5));
  const [moved, setMoved] = useState(false); // zoomed or dragged away from the full map
  const [box, setBox] = useState<View | null>(null);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setRatio(r.width / r.height);
        setPxWidth(r.width);
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Everything in view until the visitor zooms. The editor keeps still while
  // items are moved around, with some room to place more.
  const fit = useMemo(() => fitView(map, ratio, editor ? 1.35 : 1), [map, ratio, !!editor]); // eslint-disable-line react-hooks/exhaustive-deps
  const shape = editor ? `${ratio}|${map.items.length === 0}` : fit;
  useEffect(() => {
    if (!moved) setView(fit);
    else setView((v) => ({ ...v, y: v.y + v.h / 2 - v.w / ratio / 2, h: v.w / ratio }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape]);

  const scale = pxWidth / view.w; // screen px per canvas unit
  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    setMoved(true);
    setView((v) => {
      const w = Math.min(Math.max(v.w / factor, 160), Math.max(fit.w * 2.5, 1200));
      const px = cx ?? v.x + v.w / 2;
      const py = cy ?? v.y + v.h / 2;
      const k = w / v.w;
      return { x: px - (px - v.x) * k, y: py - (py - v.y) * k, w, h: v.h * k };
    });
  }, [fit.w]);

  const toCanvas = (clientX: number, clientY: number) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: view.x + ((clientX - r.left) / r.width) * view.w, y: view.y + ((clientY - r.top) / r.height) * view.h };
  };

  // Ctrl + wheel (and a trackpad pinch) zooms; a plain wheel scrolls the page.
  const zoomRef = useRef({ zoomAt, toCanvas });
  zoomRef.current = { zoomAt, toCanvas };
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const p = zoomRef.current.toCanvas(e.clientX, e.clientY);
      zoomRef.current.zoomAt(Math.exp(-e.deltaY / 300), p.x, p.y);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ mode: 'tap' | 'pan' | 'item' | 'box' | 'pinch'; sx: number; sy: number; lx: number; ly: number; dist: number; grab: boolean; from?: { x: number; y: number } } | null>(null);
  const hit = (e: React.PointerEvent): CanvasTap => {
    // While a pointer is captured the event's target is the canvas itself.
    const el = document.elementFromPoint(e.clientX, e.clientY);
    return { seat: el?.closest('[data-seat]')?.getAttribute('data-seat') || undefined, item: el?.closest('[data-item]')?.getAttribute('data-item') || undefined };
  };

  const onDown = (e: React.PointerEvent) => {
    if (e.button > 0) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      if (gesture.current?.mode === 'item') editor?.onDrop();
      gesture.current = { mode: 'pinch', sx: 0, sy: 0, lx: (a.x + b.x) / 2, ly: (a.y + b.y) / 2, dist: Math.hypot(a.x - b.x, a.y - b.y), grab: false };
      setBox(null);
      return;
    }
    const target = hit(e);
    const grab = !!(editor && target.item && editor.onGrab(target.item, e));
    gesture.current = { mode: 'tap', sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, dist: 0, grab, from: editor && !target.item && e.shiftKey ? toCanvas(e.clientX, e.clientY) : undefined };
  };

  const onMove = (e: React.PointerEvent) => {
    const g = gesture.current;
    if (!g || !pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (g.mode === 'pinch') {
      if (pointers.current.size < 2) return;
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = toCanvas((a.x + b.x) / 2, (a.y + b.y) / 2);
      if (g.dist > 0) zoomAt(dist / g.dist, mid.x, mid.y);
      g.dist = dist;
      return;
    }
    if (g.mode === 'tap') {
      if (Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < 6) return;
      g.mode = g.grab ? 'item' : g.from ? 'box' : 'pan';
      svgRef.current?.setPointerCapture(e.pointerId);
    }
    const dx = (e.clientX - g.lx) / scale;
    const dy = (e.clientY - g.ly) / scale;
    g.lx = e.clientX;
    g.ly = e.clientY;
    if (g.mode === 'item') editor!.onDrag(dx, dy);
    else if (g.mode === 'box') {
      const p = toCanvas(e.clientX, e.clientY);
      setBox({ x: Math.min(p.x, g.from!.x), y: Math.min(p.y, g.from!.y), w: Math.abs(p.x - g.from!.x), h: Math.abs(p.y - g.from!.y) });
    } else if (moved || editor) {
      // With the whole map in view there is nowhere to drag it.
      setMoved(true);
      setView((v) => ({ ...v, x: v.x - dx, y: v.y - dy }));
    }
  };

  const onUp = (e: React.PointerEvent) => {
    const g = gesture.current;
    pointers.current.delete(e.pointerId);
    if (!g) return;
    if (g.mode === 'pinch') {
      if (pointers.current.size === 0) gesture.current = null;
      return;
    }
    gesture.current = null;
    if (g.mode === 'item') return editor!.onDrop();
    if (g.mode === 'box') {
      if (box) editor!.onBox(map.items.filter((i) => i.x >= box.x && i.x <= box.x + box.w && i.y >= box.y && i.y <= box.y + box.h).map((i) => i.id));
      return setBox(null);
    }
    if (g.mode !== 'tap' || e.type === 'pointercancel') return;
    const tap = hit(e);
    // Seats too small for a finger: the first tap brings them closer.
    if (!editor && e.pointerType !== 'mouse' && scale * SEAT_R < 8.5 && tap.item && !tap.seat?.endsWith('.*')) {
      const p = toCanvas(e.clientX, e.clientY);
      const w = pxWidth / 1.35;
      setMoved(true);
      setView({ x: p.x - w / 2, y: p.y - w / ratio / 2, w, h: w / ratio });
      return;
    }
    onTap?.(tap, e);
  };

  const reset = () => { setMoved(false); setView(fit); };
  const numbers = scale > 0.75;
  const btn = 'w-10 h-10 bg-white border border-black flex items-center justify-center cursor-pointer hover:bg-[#f7f7f7]';

  return (
    <div className={`${className.includes('absolute') ? '' : 'relative '}select-none ${className}`}>
      <svg
        ref={svgRef}
        role="group"
        aria-label={label}
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        className="absolute inset-0 w-full h-full bg-white"
        style={{ touchAction: moved || editor ? 'none' : 'pan-y', fontFamily: 'inherit' }}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={(e) => { if (gesture.current?.mode === 'tap') { pointers.current.delete(e.pointerId); gesture.current = null; } }}
      >
        {editor && (
          <>
            <defs>
              <pattern id="jz-seat-grid" width={26} height={26} patternUnits="userSpaceOnUse">
                <path d="M26 0H0V26" fill="none" stroke="#efefef" strokeWidth={1} />
              </pattern>
            </defs>
            <rect x={view.x} y={view.y} width={view.w} height={view.h} fill="url(#jz-seat-grid)" />
          </>
        )}
        {map.items.map((item) => (
          <ItemView key={item.id} item={item} look={look} numbers={numbers} ghosts={editor?.ghosts === item.id} note={item.type === 'area' ? areaNote?.(item) ?? `${item.capacity} places` : ''} />
        ))}
        {editor?.selected.map((id) => {
          const item = map.items.find((i) => i.id === id);
          if (!item) return null;
          const s = itemSize(item);
          const pad = item.type === 'rows' ? 22 : 8;
          return (
            <rect key={id} x={-s.w / 2 - pad} y={-s.h / 2 - pad} width={s.w + pad * 2} height={s.h + pad * 2} transform={`translate(${item.x} ${item.y}) rotate(${item.rotation})`} fill="none" stroke="#000" strokeWidth={2 / scale} strokeDasharray={`${6 / scale} ${4 / scale}`} pointerEvents="none" />
          );
        })}
        {box && <rect x={box.x} y={box.y} width={box.w} height={box.h} fill="#ffed00" fillOpacity={0.2} stroke="#000" strokeWidth={1 / scale} />}
      </svg>
      {!still && <div className="absolute right-3 bottom-3 flex flex-col gap-1.5">
        <button type="button" className={btn} onClick={() => zoomAt(1.5)} aria-label="Zoom in" title="Zoom in"><Plus className="w-4 h-4" /></button>
        <button type="button" className={btn} onClick={() => zoomAt(1 / 1.5)} aria-label="Zoom out" title="Zoom out"><Minus className="w-4 h-4" /></button>
        <button type="button" className={btn} onClick={reset} aria-label="Show the whole plan" title="Show the whole plan"><Maximize className="w-4 h-4" /></button>
      </div>}
    </div>
  );
}

