import React, { useRef, useState } from 'react';
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import { RotateCcw } from 'lucide-react';
import { QrCode } from './TicketPrintSheet';
import brandMark from '../../assets/images/Favicon.png';

// The ticket people show at the door, shaped like a boarding pass: the event
// on black at the top, the details on paper, and a stub that tears off along
// the perforation. The QR code on the stub is the order number the door
// scanner reads. Tearing is only for fun: nothing is saved, and the code
// stays on screen either way.

interface TicketCardProps {
  /** What the QR code holds: the number the scanner looks up. */
  code: string;
  title: string;
  category?: string;
  image?: string;
  date: string;
  time: string;
  venue: string;
  tierName: string;
  holderName: string;
  holderEmail?: string;
  quantity: number;
  /** Seats, in words; empty for shows without a seat map. */
  seat?: string;
  /** "Standing", when the order has no seats. */
  entry?: string;
  /** Said in place of "Valid for entry", e.g. "Event over". */
  status?: string;
  /** Hides the QR code: the ticket can't be used any more. */
  noCode?: boolean;
}

const NOTCH = 11;
/** How far the stub has to be pulled before it comes off. */
const TEAR_AT = 74;
const ROUTE = { a: [6, 40], c: [80, -14], b: [154, 40] } as const;

/** Cuts the two half-circles and the row of small holes out of an edge. */
function perforated(side: 'top' | 'bottom'): React.CSSProperties {
  const y = side === 'bottom' ? '100%' : '0%';
  const layers = [
    `radial-gradient(circle ${NOTCH}px at 0 ${y}, #0000 97%, #000)`,
    `radial-gradient(circle ${NOTCH}px at 100% ${y}, #0000 97%, #000)`,
    `radial-gradient(circle 2.2px at 50% ${y}, #0000 92%, #000)`,
  ].join(',');
  return {
    maskImage: layers,
    maskSize: '100% 100%, 100% 100%, 9px 100%',
    maskRepeat: 'no-repeat, no-repeat, round',
    maskComposite: 'intersect',
    WebkitMaskImage: layers,
    WebkitMaskSize: '100% 100%, 100% 100%, 9px 100%',
    WebkitMaskRepeat: 'no-repeat, no-repeat, round',
    WebkitMaskComposite: 'source-in',
  } as React.CSSProperties;
}

/** "7 November 2026" → "7 Nov" and "Saturday · 2026"; null if it isn't one plain day. */
function splitDate(date: string) {
  const d = new Date(date);
  if (!/^\D*\d{1,2}\D+\d{4}\s*$/.test(date) || isNaN(d.getTime())) return null;
  return {
    big: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
    small: `${d.toLocaleDateString('en-GB', { weekday: 'long' })} · ${d.getFullYear()}`,
  };
}

/** "18:00 to 21:00" → "18:00" and "to 21:00"; null when no time is set yet. */
function splitTime(time: string) {
  const m = time.trim().match(/^(\d{1,2}(?:[:.]\d{2})?)\s*([ap]\.?m\.?)?(.*)$/i);
  return m && { big: m[1], half: (m[2] || '').toUpperCase(), small: m[3].trim().replace(/^[-–—]\s*/, 'to ').replace(/^·\s*/, '') || 'Start' };
}

function Field({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <dt className="text-xs text-[#666]">{label}</dt>
      <dd className="mt-0.5 text-sm font-bold leading-snug break-words">{children}</dd>
    </div>
  );
}

export default function TicketCard(t: TicketCardProps) {
  const reduce = useReducedMotion();
  const [torn, setTorn] = useState(false);
  const [holding, setHolding] = useState(false);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const rotate = useMotionValue(0);
  const origin = useMotionValue('0% 0%');
  const pull = useMotionValue(0);
  const hint = useTransform(pull, [0, 0.35], [1, 0]);
  const drag = useRef<{ id: number; sx: number; sy: number; ox: number; oy: number; side: number; loose: boolean } | null>(null);

  // The dot travels the line from the date to the start time once torn.
  const gone = useMotionValue(0);
  const along = (p: number, i: 0 | 1) => (1 - p) ** 2 * ROUTE.a[i] + 2 * (1 - p) * p * ROUTE.c[i] + p ** 2 * ROUTE.b[i];
  const dotX = useTransform(gone, (p) => along(p, 0));
  const dotY = useTransform(gone, (p) => along(p, 1));

  const canTear = !t.noCode && !t.status;
  const spring = (bounce = 0.18, velocity = 0) => (reduce ? { duration: 0 } : { type: 'spring' as const, duration: 0.55, bounce, velocity });
  const detach = () => {
    setTorn(true);
    navigator.vibrate?.([8, 20, 12]);
    animate(gone, 1, reduce ? { duration: 0 } : { duration: 1.6, delay: 0.25, ease: [0.65, 0, 0.35, 1] });
  };
  /** Where a loose stub comes to rest: just below, slightly askew. */
  const rest = (side: number, vx = 0, vy = 0) => {
    animate(x, side * 5, spring(0.2, vx));
    animate(y, 14, spring(0.2, vy));
    animate(rotate, side * 2.2, spring(0.3));
  };
  const reattach = () => {
    for (const m of [x, y, rotate]) animate(m, 0, spring(0));
    animate(pull, 0, { duration: 0.2 });
    animate(gone, 0, reduce ? { duration: 0 } : { duration: 0.6 });
    setTorn(false);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canTear || drag.current || (e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    for (const m of [x, y, rotate]) m.stop();
    const r = e.currentTarget.getBoundingClientRect();
    const side = e.clientX - r.left < r.width / 2 ? -1 : 1;
    // Pulled by one corner, the paper hinges on the other.
    if (!torn) origin.set(side === 1 ? '0% 0%' : '100% 0%');
    drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: x.get(), oy: y.get(), side, loose: torn };
    setHolding(true);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (d.loose) {
      x.set(d.ox + dx);
      y.set(d.oy + dy);
      return;
    }
    // By touch, up and down scrolls the page, so a sideways pull tears.
    const p = Math.min((Math.max(0, dy) + Math.abs(dx) * (e.pointerType === 'mouse' ? 0.35 : 0.8)) / TEAR_AT, 1);
    pull.set(p);
    rotate.set(d.side * p * 5);
    y.set(p * 5);
    if (p >= 1) {
      Object.assign(d, { loose: true, sx: e.clientX, sy: e.clientY, ox: x.get(), oy: y.get() });
      detach();
    }
  };
  const release = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    setHolding(false);
    if (d.loose) return rest(d.side, x.getVelocity(), y.getVelocity());
    animate(rotate, 0, spring(0.35));
    animate(y, 0, spring(0.35));
    animate(pull, 0, { duration: 0.2 });
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!canTear || e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    if (torn) return reattach();
    origin.set('0% 0%');
    detach();
    rest(1);
  };

  const day = splitDate(t.date);
  const clock = splitTime(t.time);
  const facts: [string, string][] = [
    ['Admits', String(t.quantity)],
    ...(t.entry ? [['Entry', t.entry] as [string, string]] : []),
    ['Order', t.code],
  ];

  return (
    <div className="w-full max-w-[380px] text-black">
      <div className="relative z-0 [filter:drop-shadow(0_1px_1px_rgba(0,0,0,0.10))_drop-shadow(0_14px_22px_rgba(0,0,0,0.12))]">
        {/* The event */}
        <div
          className="group/foil relative overflow-hidden rounded-t-[22px] bg-black text-white p-5"
          onPointerMove={(e) => {
            if (e.pointerType !== 'mouse') return;
            const b = e.currentTarget.getBoundingClientRect();
            e.currentTarget.style.setProperty('--mx', `${((e.clientX - b.left) / b.width) * 100}%`);
            e.currentTarget.style.setProperty('--my', `${((e.clientY - b.top) / b.height) * 100}%`);
          }}
        >
          <div aria-hidden className="absolute inset-0">
            {t.image && <img src={t.image} alt="" referrerPolicy="no-referrer" className="absolute inset-0 w-full h-full object-cover opacity-45" />}
            <div className="absolute inset-0 bg-gradient-to-t from-black via-black/60 to-black/50" />
            <div className="absolute -left-16 -bottom-28 w-60 h-60 rounded-full bg-[#ffed00]/30 blur-3xl" />
            <div className="absolute inset-0 bg-[radial-gradient(circle_220px_at_var(--mx,50%)_var(--my,0%),rgba(255,255,255,0.22),transparent_72%)] opacity-0 transition-opacity duration-300 group-hover/foil:opacity-100" />
          </div>

          <div className="relative flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-sm font-bold shrink-0">
              <img src={brandMark} alt="" className="w-6 h-6 object-contain" /> Jazba Tickets
            </span>
            <span className="bg-[#ffed00] text-black text-xs font-bold px-2.5 py-1 rounded truncate" title={t.tierName}>{t.tierName}</span>
          </div>

          {t.category && <p className="relative mt-6 text-xs text-white/75">{t.category}</p>}
          <h3 className={`relative font-display font-bold text-[22px] leading-tight line-clamp-3 ${t.category ? 'mt-1' : 'mt-6'}`}>{t.title}</h3>
        </div>

        {/* The details */}
        <div className="relative bg-white px-5 pt-5">
          <div className="mb-5 flex items-end justify-between gap-3">
            <div>
              <p className="font-display text-[32px] font-bold leading-none tracking-tight whitespace-nowrap">{day?.big ?? 'Date'}</p>
              <p className="mt-2 text-xs text-[#666]">{day?.small ?? 'See below'}</p>
            </div>
            <svg viewBox="0 0 160 52" className="flex-1 min-w-0 max-w-[92px] mb-6 overflow-visible" aria-hidden>
              <path d={`M${ROUTE.a} Q${ROUTE.c} ${ROUTE.b}`} fill="none" stroke="#8a8a8a" strokeWidth={2} strokeDasharray="0.1 6" strokeLinecap="round" />
              <motion.path d={`M${ROUTE.a} Q${ROUTE.c} ${ROUTE.b}`} fill="none" stroke="#ffed00" strokeWidth={3} strokeLinecap="round" style={{ pathLength: gone, opacity: gone }} />
              <circle cx={ROUTE.b[0]} cy={ROUTE.b[1]} r={4} fill="none" stroke="#000" strokeWidth={2} />
              <motion.circle r={6} fill="#ffed00" stroke="#000" strokeWidth={1.5} style={{ x: dotX, y: dotY }} />
            </svg>
            <div className="text-right">
              <p className="font-display text-[32px] font-bold leading-none tracking-tight whitespace-nowrap">
                {clock?.big ?? 'TBA'}{clock?.half && <span className="text-sm ml-1 tracking-normal">{clock.half}</span>}
              </p>
              <p className="mt-2 text-xs text-[#666]">{clock?.small ?? 'Start time'}</p>
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-4">
            {!day && <Field className="col-span-2" label="Date">{t.date || 'To be announced'}</Field>}
            <Field className="col-span-2" label="Venue">{t.venue || 'To be announced'}</Field>
            <Field className="col-span-2" label="Ticket holder">
              {t.holderName}
              {t.holderEmail && <span className="block font-normal text-[#666] break-all">{t.holderEmail}</span>}
            </Field>
            {t.seat && <Field className="col-span-2" label="Seats">{t.seat}</Field>}
          </dl>
          <dl className="mt-4 flex rounded-xl bg-[#f7f7f7] py-2.5">
            {facts.map(([l, v]) => (
              <div key={l} className={`min-w-0 px-1.5 text-center ${l === 'Order' ? 'flex-[1.6]' : 'flex-1'}`}>
                <dt className="text-xs text-[#666]">{l}</dt>
                <dd className="mt-0.5 text-[15px] font-bold leading-6 break-all">{v}</dd>
              </div>
            ))}
          </dl>
          <AnimatePresence>
            {torn && (
              <motion.span
                aria-hidden
                initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 1.7, rotate: -18 }}
                animate={{ opacity: 1, scale: 1, rotate: -10 }}
                exit={{ opacity: 0, transition: { duration: 0.15 } }}
                transition={reduce ? { duration: 0.2 } : { type: 'spring', duration: 0.32, bounce: 0.15, delay: 0.12 }}
                className="absolute right-5 bottom-[78px] bg-[#ffed00] text-black text-sm font-bold px-3 py-1.5 rounded-lg"
              >
                Enjoy the show
              </motion.span>
            )}
          </AnimatePresence>
        </div>
        <div className="relative -mt-px h-[23px] bg-white" style={perforated('bottom')} />
      </div>

      {/* The stub, with the code the door scanner reads */}
      <motion.div
        {...(canTear ? { role: 'group', tabIndex: 0, 'aria-label': torn ? 'Ticket stub, torn off. Press Enter to put it back.' : 'Ticket stub with your QR code. Press Enter to tear it off.' } : {})}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={release}
        onPointerCancel={release}
        onKeyDown={onKeyDown}
        style={{ x, y, rotate, transformOrigin: origin, touchAction: 'pan-y' }}
        className={`relative z-10 select-none rounded-b-[22px] [filter:drop-shadow(0_1px_1px_rgba(0,0,0,0.10))_drop-shadow(0_12px_16px_rgba(0,0,0,0.10))] ${canTear ? (holding ? 'cursor-grabbing' : 'cursor-grab') : ''}`}
      >
        <div className="h-[14px] bg-white" style={perforated('top')} />
        <div className="-mt-px rounded-b-[22px] bg-white px-5 pb-4 text-center">
          {!t.noCode && <div className="flex justify-center"><QrCode value={t.code} size={176} /></div>}
          {!t.noCode && <p className="font-bold text-sm tracking-[0.14em] mt-1 break-all">{t.code}</p>}
          <div className={`flex items-center justify-between gap-3 text-xs ${t.noCode ? '' : 'mt-2'} min-h-8`}>
            <span className={`font-bold ${t.status ? 'bg-[#f2f2f2] rounded px-2.5 py-1' : 'text-[#666]'}`}>{t.status || 'Valid for entry'}</span>
            {canTear && (torn ? (
              <button type="button" onClick={reattach} className="flex h-8 items-center gap-1.5 bg-[#f2f2f2] px-3 font-bold cursor-pointer hover:bg-[#e8e8e8] transition-colors">
                <RotateCcw className="w-3.5 h-3.5" aria-hidden /> Put it back
              </button>
            ) : (
              <motion.span style={{ opacity: hint }} className="text-[#666]">Pull to tear</motion.span>
            ))}
          </div>
        </div>
      </motion.div>
    </div>
  );
}
