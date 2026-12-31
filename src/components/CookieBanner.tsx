import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { chooseCookies, cookieChoice, usesCookies } from '../analytics';

const OPEN = 'jazba-cookie-settings';
export const openCookieSettings = () => window.dispatchEvent(new Event(OPEN));

/** Shown only when the site has statistics to ask about. */
export default function CookieBanner() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let on = true;
    // After the page has settled: it must not slow the first view.
    const t = setTimeout(() => {
      if (cookieChoice() === '') void usesCookies().then((yes) => { if (on && yes) setOpen(true); });
    }, 1500);
    const show = () => setOpen(true);
    window.addEventListener(OPEN, show);
    return () => {
      on = false;
      clearTimeout(t);
      window.removeEventListener(OPEN, show);
    };
  }, []);
  if (!open) return null;
  const pick = (choice: 'yes' | 'no') => {
    setOpen(false);
    chooseCookies(choice);
  };
  const btn = 'h-11 px-5 text-sm font-bold cursor-pointer transition-colors flex-1 sm:flex-none';
  return (
    <div role="dialog" aria-label="Cookies" className="fixed z-40 bottom-0 inset-x-0 sm:bottom-4 sm:left-4 sm:right-auto sm:max-w-md bg-white jz-pop p-5" style={{ paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom))' }}>
      <h2 className="font-display font-bold text-lg">Cookies</h2>
      <p className="text-sm text-[#444] mt-1.5 leading-relaxed">
        We’d like to count visits and see which adverts work. The site works the same either way. <Link to="/privacy" className="underline underline-offset-2">Privacy policy</Link>
      </p>
      <div className="flex gap-3 mt-4">
        <button type="button" onClick={() => pick('no')} className={`${btn} bg-[#f2f2f2] hover:bg-[#e8e8e8]`}>No thanks</button>
        <button type="button" onClick={() => pick('yes')} className={`${btn} bg-black text-white hover:bg-neutral-800`}>Accept</button>
      </div>
    </div>
  );
}

/** Footer link; hidden while the site uses no cookies that need asking. */
export function CookieSettingsLink({ className }: { className: string }) {
  const [on, setOn] = useState(false);
  useEffect(() => { void usesCookies().then(setOn); }, []);
  return on ? <button type="button" onClick={openCookieSettings} className={className}>Cookie settings</button> : null;
}
