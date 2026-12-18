// Whether two-step sign-in (authenticator-app codes) is switched on for the
// whole site. Firebase keeps it off until a full admin turns it on (Admin →
// Account settings), so the settings for it are only shown once it works.
// Kept apart from components/TwoStep.tsx so pages that only need the answer
// (the help page) don't load the QR code library.
import { useEffect, useState } from 'react';

let asked: Promise<boolean> | null = null;

/** Asked once per page load once the answer is yes; a no is asked again
 *  next time (the server keeps its answer for a few minutes). */
export function twoStepOnForSite(): Promise<boolean> {
  if (!asked) {
    asked = fetch('/api/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'two-step' }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.enabled === true)
      .catch(() => false)
      .then((on) => {
        if (!on) asked = null;
        return on;
      });
  }
  return asked;
}

/** A full admin has just switched it on. */
export function markTwoStepOn(): void {
  asked = Promise.resolve(true);
}

/** True once two-step sign-in is known to be on (`initially` when the answer
 *  is already known, e.g. the person has an authenticator app added). */
export function useTwoStepOnForSite(initially = false): boolean {
  const [on, setOn] = useState(initially);
  useEffect(() => {
    if (on) return;
    let live = true;
    twoStepOnForSite().then((v) => {
      if (live && v) setOn(true);
    });
    return () => {
      live = false;
    };
  }, [on]);
  return on;
}
