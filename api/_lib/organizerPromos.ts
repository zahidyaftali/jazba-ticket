// An organiser's own discount codes (promoCodes/<CODE>), saved here on the
// server rather than from the browser: the code is checked the same way the
// security rules check it, it must not clash with any other code, it only
// names the organiser's own events, and the counts of uses are kept as the
// server made them. The checkout reads them in api/_lib/promoCodes.ts.
import { HttpError } from './adminAuth.js';
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { commitWrites, createDocuments, deleteDocument, getDocument, queryDocuments, type DocData } from './firestoreAdmin.js';
import { PROMO_CODE_RE, PROMO_CURRENCIES } from './promoCodes.js';
import { PROMO_CODES } from './stripePayment.js';

const EVENT_ID = /^[A-Za-z0-9_-]{1,128}$/;

const whole = (v: unknown, min: number, max: number, what: string): number => {
  const n = Number(v ?? 0);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(`${what} must be a whole number from ${min} to ${max}.`);
  return n;
};

const when = (v: unknown, what: string): string => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) return '';
  if (s.length > 40 || !Number.isFinite(Date.parse(s))) throw new HttpError(`${what} isn’t a valid date.`);
  return s;
};

/** The settings an organiser may set on a code, checked. */
async function cleanFields(sa: ServiceAccount, organizerId: string, raw: any, alreadyNamed: unknown = []) {
  const own = new Set((await queryDocuments(sa, 'events', [{ field: 'organizerId', op: 'EQUAL', value: organizerId }])).map((e) => e.id));
  // An event the code named before (since deleted, say) may stay on it.
  if (Array.isArray(alreadyNamed)) for (const id of alreadyNamed) if (typeof id === 'string') own.add(id);
  // Never drop one quietly: an empty list means every event (or ticket
  // type), so a dropped name would make the code work more widely.
  const eventIds: unknown[] = raw?.eventIds == null ? [] : raw.eventIds;
  if (!Array.isArray(eventIds) || eventIds.length > 30) throw new HttpError('A code can name up to 30 events.');
  if (eventIds.some((id) => typeof id !== 'string' || !EVENT_ID.test(id) || !own.has(id))) {
    throw new HttpError('A code can only be for your own events.', 403);
  }
  const tiers: unknown[] = raw?.tiers == null ? [] : raw.tiers;
  if (!Array.isArray(tiers) || tiers.length > 30) throw new HttpError('A code can name up to 30 ticket types.');
  if (tiers.some((t) => typeof t !== 'string' || !t || t.length > 64)) throw new HttpError('One of the ticket types isn’t right. Reload the page and try again.');

  const percentOff = whole(raw?.percentOff, 0, 100, 'The percentage off');
  let off: { type: 'amount'; value: number; currency: string } | null = null;
  if (raw?.off) {
    const value = Number(raw.off.value);
    const currency = String(raw.off.currency || '');
    if (raw.off.type !== 'amount' || !(value > 0) || value > 1000000 || !(PROMO_CURRENCIES as readonly string[]).includes(currency)) {
      throw new HttpError('Enter the amount off each ticket.');
    }
    off = { type: 'amount', value, currency };
  }
  if ((percentOff >= 1) === !!off) throw new HttpError('Choose either a percentage off or an amount off.');

  const startsAt = when(raw?.startsAt, 'The start');
  const endsAt = when(raw?.endsAt, 'The end');
  if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) throw new HttpError('The code has to end after it starts.');
  return {
    eventIds: [...new Set(eventIds as string[])],
    tiers: [...new Set(tiers as string[])],
    percentOff,
    off,
    maxUses: whole(raw?.maxUses, 0, 100000, 'The number of orders'),
    maxTickets: whole(raw?.maxTickets, 0, 100000, 'The number of tickets'),
    maxPerOrder: whole(raw?.maxPerOrder, 0, 10, 'Tickets per order'),
    startsAt,
    endsAt,
    label: typeof raw?.label === 'string' ? raw.label.trim().slice(0, 80) : '',
  };
}

async function ownCode(sa: ServiceAccount, organizerId: string, rawCode: unknown): Promise<DocData> {
  const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
  if (!PROMO_CODE_RE.test(code)) throw new HttpError('Unknown code.');
  const doc = await getDocument(sa, `promoCodes/${code}`);
  if (!doc || doc.organizerId !== organizerId) throw new HttpError('That code isn’t one of yours.', 404);
  return { ...doc, id: code };
}

/** Make a new code ('taken' when the code exists anywhere already). */
export async function createOrganizerPromo(sa: ServiceAccount, organizerId: string, raw: any) {
  const code = typeof raw?.code === 'string' ? raw.code.trim().toUpperCase() : '';
  if (!PROMO_CODE_RE.test(code)) throw new HttpError('Codes are 3–24 letters and numbers, no spaces.');
  if (PROMO_CODES.has(code)) throw new HttpError('taken', 409);
  const f = await cleanFields(sa, organizerId, raw);
  const now = new Date().toISOString();
  const { off, ...rest } = f;
  const made = await createDocuments(sa, [
    {
      path: `promoCodes/${code}`,
      data: { ...rest, ...(off ? { off } : {}), code, organizerId, active: raw?.active !== false, uses: 0, ticketsUsed: 0, createdAt: now, updatedAt: now },
    },
  ]);
  if (made === 'exists') throw new HttpError('taken', 409);
  return { code };
}

/** Change a code's settings; how often it was used stays as counted. */
export async function updateOrganizerPromo(sa: ServiceAccount, organizerId: string, raw: any) {
  const existing = await ownCode(sa, organizerId, raw?.code);
  const f = await cleanFields(sa, organizerId, raw, existing.eventIds);
  const { off, ...rest } = f;
  await commitWrites(sa, [
    {
      patch: {
        path: `promoCodes/${existing.id}`,
        data: { ...rest, ...(off ? { off } : {}), updatedAt: new Date().toISOString() },
        deleteFields: off ? [] : ['off'],
      },
    },
  ]);
  return { code: existing.id };
}

export async function setOrganizerPromoActive(sa: ServiceAccount, organizerId: string, raw: any) {
  const existing = await ownCode(sa, organizerId, raw?.code);
  await commitWrites(sa, [{ patch: { path: `promoCodes/${existing.id}`, data: { active: raw?.active === true, updatedAt: new Date().toISOString() } } }]);
  return { code: existing.id, active: raw?.active === true };
}

export async function deleteOrganizerPromo(sa: ServiceAccount, organizerId: string, raw: any) {
  const existing = await ownCode(sa, organizerId, raw?.code);
  await deleteDocument(sa, `promoCodes/${existing.id}`);
  return { code: existing.id, deleted: true };
}
