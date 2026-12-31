// The offer the site advertises in the yellow bar and above an event's
// packages. The code itself is an ordinary event code (Admin → Events → Edit
// → Tickets → Promo codes): its discount, dates and events are read from
// there, so pausing, changing or deleting it does the same to the offer.
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { queryDocuments } from './firestoreAdmin.js';
import { checkStoredPromo, type DbPromo, type PromoOff } from './promoCodes.js';

/** The code whose offer is advertised, on the events that have it. */
const OFFER_CODE = 'NEWYEAR27';

export interface SiteOffer {
  code: string;
  /** `off` is null when the discount differs per package; endsAt '' = no end. */
  events: { eventId: string; off: PromoOff | null; endsAt: string }[];
}

export async function readSiteOffer(sa: ServiceAccount | null): Promise<SiteOffer | null> {
  const found = await queryDocuments(sa, 'promoCodes', [{ field: 'code', op: 'EQUAL', value: OFFER_CODE }]);
  const events = found.flatMap((d) => {
    const eventId = String(d.eventId || '');
    // Only an admin's event codes: an organiser's code never gets the bar.
    if (!eventId || d.organizerId !== 'admin') return [];
    const check = checkStoredPromo(d, eventId, '');
    return check.ok ? [{ eventId, off: (check as { promo: DbPromo }).promo.off, endsAt: String(d.endsAt || '') }] : [];
  });
  return events.length ? { code: OFFER_CODE, events } : null;
}
