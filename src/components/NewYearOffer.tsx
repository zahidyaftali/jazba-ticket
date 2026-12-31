import { useEffect, useLayoutEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Check } from 'lucide-react';
import { PROMO_CODES, findPromo } from '../types';

// The New Year offer on Shaam-e-Jazba: Mehak Ali Live, as buyers see it. The
// code, its discount, events and end date come from PROMO_CODES: both the bar
// and the box go away by themselves when the code expires.
const CODE = 'NEWYEAR27';
const PROMO = PROMO_CODES.get(CODE)!;
const PERCENT = `${Math.round(PROMO.rate * 100)}%`;
const ENDS_AT = Date.parse(PROMO.endsAt!);
const overline = 'text-[10px] font-bold tracking-[0.18em] uppercase';

/** True until the code expires, also on a page left open past that moment. */
function useOfferOn(): boolean {
  const [on, setOn] = useState(() => Date.now() < ENDS_AT);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setOn(false), Math.max(0, ENDS_AT - Date.now()));
    return () => clearTimeout(timer);
  }, [on]);
  return on;
}

/** Yellow bar above the site menu, inside its sticky header. Sets
 *  --promo-h, which everything that sticks below the header adds to its
 *  offset. Not on the checkout, where a link away would lose the order. */
export function NewYearBar() {
  const { pathname } = useLocation();
  const show = useOfferOn() && !pathname.startsWith('/checkout');
  useLayoutEffect(() => {
    if (!show) return;
    document.documentElement.style.setProperty('--promo-h', '40px');
    return () => { document.documentElement.style.removeProperty('--promo-h'); };
  }, [show]);
  if (!show) return null;
  return (
    <Link
      to="/events?q=Mehak%20Ali"
      id="new-year-bar"
      className="h-10 px-3 bg-[#ffed00] text-black flex items-center justify-center gap-2 sm:gap-3 text-xs sm:text-sm font-bold whitespace-nowrap hover:bg-[#e6d200] transition-colors"
    >
      <span><span className="hidden sm:inline">New Year offer: </span>{`${PERCENT} off Mehak Ali Live`}</span>
      <span className="bg-black text-[#ffed00] px-2 py-1 leading-none tracking-wider">{CODE}</span>
      <span className="hidden sm:inline font-medium">Ends 1 January, 11:59 PM (PKT)</span>
    </Link>
  );
}

/** The offer at the top of the packages on the events it covers. */
export function NewYearBox({ eventId, applied, onApply }: { eventId: string; applied: boolean; onApply: (code: string) => void }) {
  const on = useOfferOn();
  if (!on || !findPromo(CODE, eventId)) return null;
  return (
    <div className="px-6 py-5 bg-black text-white flex items-center justify-between gap-4" id="new-year-offer">
      <div>
        <span className={`${overline} text-[#ffed00]`}>New Year offer</span>
        <p className="font-display font-bold text-xl leading-tight mt-1.5">{PERCENT} off every package</p>
        <p className="text-xs text-white/70 mt-1">
          Code <strong className="text-white">{CODE}</strong>. Ends 1 January, 11:59 PM (PKT)
        </p>
      </div>
      <button
        type="button"
        onClick={() => onApply(CODE)}
        disabled={applied}
        className="shrink-0 bg-[#ffed00] text-black text-sm font-bold px-4 py-3 cursor-pointer hover:bg-[#e6d200] disabled:bg-white disabled:cursor-default transition-colors flex items-center gap-1.5"
      >
        {applied ? <><Check className="w-4 h-4" /> Applied</> : 'Apply code'}
      </button>
    </div>
  );
}
