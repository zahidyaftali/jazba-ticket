import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Pause, Play } from 'lucide-react';

// A slider where each picture turns over in slats, like blinds: every slat
// carries a strip of the old picture on its front and of the new one on its
// back, and they turn one after another from the side the pointer is on.
// Arrows, swipes, the arrow keys and a timer move it; the yellow line fills
// as the next slide comes due. On big screens the picture fills the hero with
// the words over it; on phones the whole picture sits above the words.

export interface BlindsSlide {
  key: string;
  src: string;
  title: string;
  /** Small line above the title. */
  kicker: React.ReactNode;
  /** Everything under the title. */
  details: React.ReactNode;
}

const EASE = 'cubic-bezier(0.76, 0, 0.24, 1)';
const SLATS = 12;
const TURN_MS = 1200;
const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const pad = (n: number) => String(n).padStart(2, '0');

const round =
  'w-11 h-11 lg:w-12 lg:h-12 rounded-full inline-flex items-center justify-center bg-white/15 backdrop-blur-md text-white hover:bg-[#ffed00] hover:text-black transition-colors cursor-pointer';

export default function BlindsSlider({ slides, interval = 7 }: { slides: BlindsSlide[]; interval?: number }) {
  const host = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const base = useRef<HTMLImageElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [prev, setPrev] = useState<{ index: number; dir: number } | null>(null);
  const [paused, setPaused] = useState(false);
  const s = useRef({ index: 0, busy: false, alive: true, away: false, held: false, stopped: false, timer: null as Animation | null, at: null as number | null }).current;
  const goRef = useRef<(to: number, origin?: number) => void>(() => {});
  const n = slides.length;
  const auto = n > 1 && !calm();

  /** Runs or holds the timer: off screen, under the pointer, focused, paused. */
  const sync = useCallback(() => {
    if (!s.timer || s.timer.playState === 'finished') return;
    if (s.away || s.held || s.stopped) s.timer.pause();
    else s.timer.play();
  }, [s]);

  const countdown = useCallback(() => {
    s.timer?.cancel();
    s.timer = null;
    if (!line.current || !auto || !s.alive) return;
    s.timer = line.current.animate({ transform: ['scaleX(0)', 'scaleX(1)'] }, { duration: interval * 1000, easing: 'linear', fill: 'forwards' });
    s.timer.onfinish = () => goRef.current(s.index + 1);
    sync();
  }, [auto, interval, s, sync]);

  /** The filled part drains away to the right instead of snapping back. */
  const drain = () => {
    const k = Math.min(1, Number(s.timer?.currentTime ?? 0) / (interval * 1000));
    s.timer?.cancel();
    s.timer = null;
    if (k > 0) line.current?.animate({ transform: [`scaleX(${k})`, 'scaleX(0)'], transformOrigin: ['right', 'right'] }, { duration: 600, easing: EASE });
  };

  const turn = (from: number, next: number, dir: number, origin?: number) => {
    const box = stage.current;
    const under = base.current;
    if (!s.alive || !box || !under) return;
    const w = box.clientWidth;
    const h = box.clientHeight;
    const o = origin ?? s.at ?? (dir > 0 ? 1 : 0);
    const handOver = () => {
      under.src = slides[next].src;
      drain();
      setPrev({ index: from, dir });
      s.index = next;
      setIndex(next);
    };
    const finish = () => {
      box.replaceChildren();
      s.busy = false;
      countdown();
    };
    const picture = (src: string, style: Partial<CSSStyleDeclaration>) => {
      const im = document.createElement('img');
      im.referrerPolicy = 'no-referrer';
      im.src = src;
      im.alt = '';
      im.draggable = false;
      Object.assign(im.style, { position: 'absolute', top: '0', maxWidth: 'none', width: `${w}px`, height: `${h}px`, objectFit: 'cover', ...style });
      return im;
    };

    // Less motion asked for: the old picture fades off the new one.
    if (calm()) {
      const top = picture(slides[from].src, { left: '0' });
      box.append(top);
      handOver();
      top.animate({ opacity: [1, 0] }, { duration: 400, fill: 'forwards' }).finished.then(finish, finish);
      return;
    }

    const face = (src: string, at: number, back: boolean) => {
      const f = document.createElement('div');
      Object.assign(f.style, { position: 'absolute', inset: '0', overflow: 'hidden', backfaceVisibility: 'hidden', transform: back ? 'rotateY(180deg)' : '' });
      f.style.setProperty('-webkit-backface-visibility', 'hidden');
      // Darker as it turns from the light, so the slats read as surfaces.
      const dark = document.createElement('div');
      Object.assign(dark.style, { position: 'absolute', inset: '0', background: '#000', opacity: back ? '0.22' : '0' });
      f.append(picture(src, { left: `${-at}px` }), dark);
      return { f, dark };
    };
    const deg = -180 * dir;
    const lift = Math.min(w, h) * 0.05;
    const reach = Math.max(o, 1 - o) || 1;
    const plays: { el: Element; frames: Keyframe[]; delay: number }[] = [];
    for (let i = 0; i < SLATS; i++) {
      const a = Math.round((i * w) / SLATS);
      const b = Math.round(((i + 1) * w) / SLATS);
      const slat = document.createElement('div');
      // A pixel wider than its share, so no seam opens between two slats.
      Object.assign(slat.style, { position: 'absolute', transformStyle: 'preserve-3d', left: `${a}px`, top: '0', width: `${b - a + (i < SLATS - 1 ? 1 : 0)}px`, height: `${h}px` });
      const front = face(slides[from].src, a, false);
      const back = face(slides[next].src, a, true);
      slat.append(front.f, back.f);
      box.append(slat);
      const delay = (Math.abs((i + 0.5) / SLATS - o) / reach) * TURN_MS * 0.6;
      plays.push(
        { el: slat, delay, frames: [{ transform: 'translateZ(0px) rotateY(0deg)' }, { transform: `translateZ(${lift}px) rotateY(${deg / 2}deg)` }, { transform: `translateZ(0px) rotateY(${deg}deg)` }] },
        { el: front.dark, delay, frames: [{ opacity: 0 }, { opacity: 0.22 }, { opacity: 0.22 }] },
        { el: back.dark, delay, frames: [{ opacity: 0.22 }, { opacity: 0.22 }, { opacity: 0 }] },
      );
    }
    // Two frames for the slats to paint the old picture; then the new one goes
    // in underneath, so it shows where slats stand on edge.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (!s.alive) return;
        handOver();
        Promise.all(plays.map((p) => p.el.animate(p.frames, { duration: TURN_MS, delay: p.delay, easing: EASE, fill: 'both' }).finished)).then(finish, finish);
      }),
    );
  };

  const go = (to: number, origin?: number) => {
    if (s.busy || n < 2) return;
    const next = ((to % n) + n) % n;
    if (next === s.index) return;
    const from = s.index;
    const dir = to > from ? 1 : -1;
    s.busy = true;
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.src = slides[next].src;
    // Only once the new picture is ready, and never stuck on a slow one.
    void Promise.race([img.decode().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]).then(() => turn(from, next, dir, origin));
  };
  useEffect(() => {
    goRef.current = go;
  });

  // The next picture is fetched ahead, so each turn starts at once.
  useEffect(() => {
    if (n < 2) return;
    const t = setTimeout(() => {
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      img.src = slides[(index + 1) % n].src;
    }, 1500);
    return () => clearTimeout(t);
  }, [index, n, slides]);

  useEffect(() => {
    s.alive = true;
    countdown();
    const io = new IntersectionObserver(([e]) => {
      s.away = !e.isIntersecting;
      sync();
    }, { threshold: 0.2 });
    io.observe(host.current!);
    return () => {
      s.alive = false;
      io.disconnect();
      s.timer?.cancel();
    };
  }, [countdown, s, sync]);

  const start = useRef<{ x: number; y: number } | null>(null);
  const share = (clientX: number) => {
    const b = frame.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - b.left) / b.width));
  };
  const hold = (on: boolean) => {
    s.held = on;
    sync();
  };

  return (
    <div
      ref={host}
      role="region"
      aria-roledescription="carousel"
      aria-label="Upcoming events"
      className="relative select-none lg:h-[min(calc(100svh-7.5rem),56.25vw)] lg:min-h-[34rem]"
      style={{ touchAction: 'pan-y' }}
      onPointerEnter={(e) => e.pointerType === 'mouse' && hold(true)}
      onPointerMove={(e) => { if (e.pointerType === 'mouse') s.at = share(e.clientX); }}
      onPointerLeave={(e) => { s.at = null; if (e.pointerType === 'mouse') hold(false); }}
      onPointerDown={(e) => { start.current = (e.target as Element).closest('button, a') ? null : { x: e.clientX, y: e.clientY }; }}
      onPointerUp={(e) => {
        const from = start.current;
        start.current = null;
        if (!from) return;
        const dx = e.clientX - from.x;
        if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(e.clientY - from.y)) go(s.index + (dx < 0 ? 1 : -1), share(from.x));
      }}
      onPointerCancel={() => { start.current = null; }}
      onFocus={(e) => { if ((e.target as HTMLElement).matches(':focus-visible')) hold(true); }}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hold(false); }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') go(s.index + 1, 1);
        if (e.key === 'ArrowLeft') go(s.index - 1, 0);
      }}
    >
      <div ref={frame} className="relative aspect-video overflow-hidden bg-[#111] lg:absolute lg:inset-0 lg:aspect-auto">
        <img ref={base} src={slides[0].src} alt="" draggable={false} referrerPolicy="no-referrer" fetchPriority="high" className="absolute inset-0 w-full h-full object-cover" />
        <div ref={stage} aria-hidden className="pointer-events-none absolute inset-0 [perspective:1800px] [transform-style:preserve-3d]" />
        <div aria-hidden className="pointer-events-none absolute inset-0 hidden lg:block bg-[radial-gradient(ellipse_78%_72%_at_0%_100%,rgba(0,0,0,0.94)_45%,rgba(0,0,0,0)),linear-gradient(0deg,rgba(0,0,0,0.9),rgba(0,0,0,0.3)_28%,rgba(0,0,0,0)_50%),linear-gradient(180deg,rgba(0,0,0,0.6),rgba(0,0,0,0)_18%)]" />
      </div>

      <div className="lg:absolute lg:inset-x-0 lg:bottom-0 max-w-7xl mx-auto px-4 sm:px-6 md:px-8 pt-5 pb-5 lg:pb-7">
        <div className="lg:flex lg:items-end lg:justify-between lg:gap-10">
          <div className="min-w-0 lg:max-w-[52rem]">
            <Swap index={index} prev={prev} className="text-sm font-bold text-[#ffed00]">{(i) => slides[i].kicker}</Swap>
            <Swap index={index} prev={prev} words sizers={n} className="font-display font-bold tracking-tight text-[30px] sm:text-[42px] lg:text-[clamp(2.75rem,4.6vw,4.25rem)] leading-[1.02] mt-1.5">
              {(i) => slides[i].title}
            </Swap>
            <Swap index={index} prev={prev} delay={90} sizers={n} className="mt-3">{(i) => slides[i].details}</Swap>
          </div>
          {n > 1 && (
            <div className="flex items-center gap-2.5 shrink-0 mt-5 lg:mt-0">
              {auto && (
                <button type="button" className={round} aria-label={paused ? 'Play slideshow' : 'Pause slideshow'} onClick={() => { s.stopped = !paused; setPaused(!paused); sync(); }}>
                  {paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                </button>
              )}
              <button type="button" className={round} aria-label="Previous event" onClick={() => go(s.index - 1)}><ArrowLeft className="w-4 h-4" /></button>
              <button type="button" className={round} aria-label="Next event" onClick={() => go(s.index + 1)}><ArrowRight className="w-4 h-4" /></button>
            </div>
          )}
        </div>
        {n > 1 && (
          <div className="mt-5 flex items-center gap-4 text-sm font-bold tabular-nums" aria-hidden>
            <span className="text-[#ffed00]">{pad(index + 1)}</span>
            <div className="relative h-0.5 flex-1 bg-white/25 overflow-hidden">
              <div ref={line} className="absolute inset-0 origin-left scale-x-0 bg-[#ffed00]" />
            </div>
            <span className="text-white/75">{pad(n)}</span>
          </div>
        )}
      </div>
      <p className="sr-only" aria-live={auto && !paused ? 'off' : 'polite'}>Event {index + 1} of {n}: {slides[index].title}</p>
    </div>
  );
}

/** Old and new words in one place: the old leave and the new arrive in the
 *  direction of travel. With `sizers`, the place keeps the height of the
 *  tallest slide on phones, so nothing below the hero jumps. */
function Swap({ index, prev, words = false, delay = 0, sizers = 0, className = '', children }: {
  index: number;
  prev: { index: number; dir: number } | null;
  words?: boolean;
  delay?: number;
  sizers?: number;
  className?: string;
  children: (i: number) => React.ReactNode;
}) {
  const parts = (i: number, leaving: boolean) => {
    const content = children(i);
    const pieces = words && typeof content === 'string' ? content.split(' ') : [content];
    return pieces.map((piece, w) => (
      <React.Fragment key={w}>
        <span className={`${words ? 'inline-block' : 'block'} py-[0.08em] [clip-path:inset(0_-0.3em)]`}>
          <span
            className={`jz-swap ${words ? 'inline-block' : 'block'}`}
            style={{
              ['--dir' as string]: prev?.dir ?? 1,
              animation: prev ? `${leaving ? 'jzSwapOut' : 'jzSwapIn'} 1s ${EASE} ${delay + w * 45 + (leaving ? 0 : 120)}ms both` : undefined,
            }}
          >
            {piece}
          </span>
        </span>
        {words && w < pieces.length - 1 ? ' ' : null}
      </React.Fragment>
    ));
  };
  return (
    <div className={`grid grid-cols-[minmax(0,1fr)] items-start lg:items-end ${className}`}>
      {Array.from({ length: sizers }, (_, i) => i !== index && (
        <div key={`size-${i}`} aria-hidden className="invisible pointer-events-none [grid-area:1/1] lg:hidden">{parts(i, false)}</div>
      ))}
      {prev && prev.index !== index && (
        <div key={`out-${prev.index}-${index}`} aria-hidden className="jz-swap-out pointer-events-none [grid-area:1/1] min-w-0">{parts(prev.index, true)}</div>
      )}
      <div key={`in-${index}`} className="[grid-area:1/1] min-w-0">{parts(index, false)}</div>
    </div>
  );
}
