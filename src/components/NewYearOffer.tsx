import { useEffect, useLayoutEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Check } from 'lucide-react';
import { siteConfig, type SiteOffer } from '../analytics';
import { offLabel } from '../types';

// The New Year offer on Shaam-e-Jazba: Mehak Ali Live, as buyers see it. The
// code is an ordinary one in Admin → Events → Promo codes; its discount,
// events and end date come from there (api/_lib/siteOffer.ts). Both the bar
// and the box go away by themselves when the code ends or is paused.
const KEPT = 'jazba-offer';
const overline = 'text-[10px] font-bold tracking-[0.18em] uppercase';

/** The offer from the last visit, so the bar doesn't push the page down. */
function keptOffer(): SiteOffer | null {
  try {
    const o = JSON.parse(localStorage.getItem(KEPT) || 'null');
    return o && typeof o.code === 'string' && Array.isArray(o.events) ? o : null;
  } catch {
    return null;
  }
}

const isOn = (endsAt: string) => !endsAt || Date.now() < Date.parse(endsAt);

/** The events the offer is on right now, also on a page left open past its end. */
function useOffer(): SiteOffer | null {
  const [offer, setOffer] = useState<SiteOffer | null>(keptOffer);
  const [, tick] = useState(0);
  useEffect(() => {
    let on = true;
    void siteConfig().then((c) => {
      if (!on || c.offer === undefined) return; // couldn't be read: keep what we had
      setOffer(c.offer);
      try {
        if (c.offer) localStorage.setItem(KEPT, JSON.stringify(c.offer));
        else localStorage.removeItem(KEPT);
      } catch { /* asked for again next time */ }
    });
    const timer = setInterval(() => tick((n) => n + 1), 30000);
    return () => { on = false; clearInterval(timer); };
  }, []);
  const events = offer?.events.filter((e) => isOn(e.endsAt)) || [];
  return offer && events.length ? { ...offer, events } : null;
}

/** "Ends 5 January, 11:59 PM (PKT)"; an end at midnight is the day before. */
function endsLabel(endsAt: string): string {
  if (!endsAt) return '';
  let t = Date.parse(endsAt);
  if ((t / 60000 + 300) % 1440 === 0) t -= 60000;
  const at = (o: Intl.DateTimeFormatOptions, locale: string) => new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Karachi', ...o }).format(t);
  return `Ends ${at({ day: 'numeric', month: 'long' }, 'en-GB')}, ${at({ hour: 'numeric', minute: '2-digit' }, 'en-US')} (PKT)`;
}

/** Yellow bar above the site menu, inside its sticky header. Sets
 *  --promo-h, which everything that sticks below the header adds to its
 *  offset. Not on the checkout, where a link away would lose the order. */
export function NewYearBar() {
  const { pathname } = useLocation();
  const offer = useOffer();
  const show = !!offer && !pathname.startsWith('/checkout');
  useLayoutEffect(() => {
    if (!show) return;
    document.documentElement.style.setProperty('--promo-h', '40px');
    return () => { document.documentElement.style.removeProperty('--promo-h'); };
  }, [show]);
  if (!show || !offer) return null;
  // Events can have different discounts or end dates: then neither is named.
  const offs = new Set(offer.events.map((e) => (e.off ? offLabel(e.off) : '')));
  const ends = new Set(offer.events.map((e) => endsLabel(e.endsAt)));
  const off = offs.size === 1 ? [...offs][0] : '';
  const end = ends.size === 1 ? [...ends][0] : '';
  return (
    <Link
      to="/events?q=Mehak%20Ali"
      id="new-year-bar"
      className="h-10 px-3 bg-[#ffed00] text-black flex items-center justify-center gap-2 sm:gap-3 text-xs sm:text-sm font-bold whitespace-nowrap hover:bg-[#e6d200] transition-colors"
    >
      <span><span className="hidden sm:inline">New Year offer: </span>{off ? `${off} off Mehak Ali Live` : 'Save on Mehak Ali Live'}</span>
      <span className="bg-black text-[#ffed00] px-2 py-1 leading-none tracking-wider">{offer.code}</span>
      {end && <span className="hidden sm:inline font-medium">{end}</span>}
    </Link>
  );
}

/** The offer at the top of the packages on the events it covers. */
export function NewYearBox({ eventId, applied, busy, onApply }: { eventId: string; applied: string; busy: boolean; onApply: (code: string) => void }) {
  const offer = useOffer();
  const here = offer?.events.find((e) => e.eventId === eventId);
  if (!offer || !here) return null;
  const on = applied === offer.code;
  const end = endsLabel(here.endsAt);
  return (
    <div className="px-6 py-5 bg-black text-white flex items-center justify-between gap-4" id="new-year-offer">
      <div>
        <span className={`${overline} text-[#ffed00]`}>New Year offer</span>
        <p className="font-display font-bold text-xl leading-tight mt-1.5">{here.off ? `${offLabel(here.off)} off every package` : 'Money off your tickets'}</p>
        <p className="text-xs text-white/70 mt-1">
          Code <strong className="text-white">{offer.code}</strong>{end && `. ${end}`}
        </p>
      </div>
      <button
        type="button"
        onClick={() => onApply(offer.code)}
        disabled={on || busy}
        className="shrink-0 bg-[#ffed00] text-black text-sm font-bold px-4 py-3 cursor-pointer hover:bg-[#e6d200] disabled:bg-white disabled:cursor-default transition-colors flex items-center gap-1.5"
      >
        {on ? <><Check className="w-4 h-4" /> Applied</> : busy ? 'Checking…' : 'Apply code'}
      </button>
    </div>
  );
}
