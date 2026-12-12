// Promo codes an admin adds on an event's edit page (Admin → Events → Edit).
// Each belongs to one event and is stored in promoCodes/<eventId>__<CODE>. It
// takes a percentage or an amount of money off each ticket: the same on every
// package, or a different discount per package. The payment server reads them
// in promoCodes.ts before charging.
import { HttpError } from './adminAuth.js';
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { createDocuments, deleteDocument, getDocument, patchDocument, queryDocuments, type DocData } from './firestoreAdmin.js';
import { PROMO_CODE_RE, PROMO_CURRENCIES, eventPromoPath, type PromoOff } from './promoCodes.js';
import { PROMO_CODES } from './stripePayment.js';

const EVENT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const TIER_RE = /^[a-z0-9-]{1,64}$/;

export interface EventPromo {
  code: string;
  off: PromoOff | null;
  offByTier: Record<string, PromoOff> | null;
  maxUses: number;
  uses: number;
  startsAt: string;
  endsAt: string;
  active: boolean;
  label: string;
  createdAt: string;
}

/** An organiser's code that also works on the event (shown, not edited here). */
export interface OrganizerPromo {
  code: string;
  percentOff: number;
  tiers: string[];
  active: boolean;
}

const text = (v: unknown) => (typeof v === 'string' ? v : '');

function eventIdFrom(v: unknown): string {
  const id = text(v);
  if (!EVENT_ID_RE.test(id)) throw new HttpError('Unknown event.', 404);
  return id;
}

function codeFrom(v: unknown): string {
  const code = text(v).trim().toUpperCase();
  if (!PROMO_CODE_RE.test(code)) throw new HttpError('Codes are 3–24 letters and numbers, no spaces.');
  return code;
}

function offFrom(raw: any): PromoOff {
  const value = Number(raw?.value);
  if (raw?.type === 'percent') {
    // 100% leaves nothing to pay, and checkout can't take a payment of zero.
    if (!Number.isInteger(value) || value < 1 || value > 99) throw new HttpError('A percentage must be a whole number from 1 to 99.');
    return { type: 'percent', value };
  }
  if (raw?.type === 'amount' && PROMO_CURRENCIES.includes(raw.currency)) {
    const rounded = raw.currency === 'PKR' ? Math.round(value) : Math.round(value * 100) / 100;
    if (!(rounded > 0) || rounded > 10_000_000) throw new HttpError('The amount off must be more than zero.');
    return { type: 'amount', value: rounded, currency: raw.currency };
  }
  throw new HttpError('Choose a percentage or an amount off.');
}

function dateFrom(v: unknown): string {
  if (!text(v)) return '';
  const t = Date.parse(text(v));
  if (!Number.isFinite(t)) throw new HttpError('That date isn’t valid.');
  return new Date(t).toISOString();
}

/** Everything about a code an admin can set, checked. */
function settingsFrom(raw: any) {
  let off: PromoOff | null = null;
  let offByTier: Record<string, PromoOff> | null = null;
  if (raw?.offByTier && typeof raw.offByTier === 'object') {
    const entries = Object.entries(raw.offByTier);
    if (!entries.length) throw new HttpError('Give at least one package a discount.');
    if (entries.length > 100 || entries.some(([tier]) => !TIER_RE.test(tier))) throw new HttpError('Unknown package.');
    offByTier = Object.fromEntries(entries.map(([tier, o]) => [tier, offFrom(o)]));
  } else {
    off = offFrom(raw?.off);
  }
  const maxUses = Number(raw?.maxUses) || 0;
  if (!Number.isInteger(maxUses) || maxUses < 0 || maxUses > 100_000) throw new HttpError('The use limit must be a whole number (empty for no limit).');
  const startsAt = dateFrom(raw?.startsAt);
  const endsAt = dateFrom(raw?.endsAt);
  if (startsAt && endsAt && endsAt <= startsAt) throw new HttpError('The end must be after the start.');
  return { off, offByTier, maxUses, startsAt, endsAt, label: text(raw?.label).trim().slice(0, 80) };
}

const worksOn = (doc: DocData, eventId: string) => !Array.isArray(doc.eventIds) || !doc.eventIds.length || doc.eventIds.includes(eventId);

async function organizerOf(sa: ServiceAccount | null, eventId: string): Promise<string> {
  if (eventId.startsWith('wp-')) return '';
  return String((await getDocument(sa, `events/${eventId}`))?.organizerId || '');
}

export async function listEventPromos(sa: ServiceAccount | null, rawEventId: unknown): Promise<{ codes: EventPromo[]; organizerCodes: OrganizerPromo[] }> {
  const eventId = eventIdFrom(rawEventId);
  const organizerId = await organizerOf(sa, eventId);
  const [own, organizers] = await Promise.all([
    queryDocuments(sa, 'promoCodes', [{ field: 'eventId', op: 'EQUAL', value: eventId }]),
    organizerId ? queryDocuments(sa, 'promoCodes', [{ field: 'organizerId', op: 'EQUAL', value: organizerId }]) : [],
  ]);
  return {
    codes: own
      .map((d) => ({
        code: String(d.code || ''),
        off: d.off || null,
        offByTier: d.offByTier || null,
        maxUses: Number(d.maxUses) || 0,
        uses: Number(d.uses) || 0,
        startsAt: String(d.startsAt || ''),
        endsAt: String(d.endsAt || ''),
        active: d.active !== false,
        label: String(d.label || ''),
        createdAt: String(d.createdAt || ''),
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    organizerCodes: organizers
      .filter((d) => !d.eventId && worksOn(d, eventId))
      .map((d) => ({ code: String(d.code || ''), percentOff: Number(d.percentOff) || 0, tiers: Array.isArray(d.tiers) ? d.tiers : [], active: d.active !== false })),
  };
}

async function patchPromo(sa: ServiceAccount | null, eventId: string, code: string, fields: Record<string, unknown>): Promise<void> {
  try {
    await patchDocument(sa, eventPromoPath(eventId, code), fields, { mustExist: true });
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) throw new HttpError(`${code} was deleted. Add it again as a new code.`, 404);
    throw err;
  }
}

/** Add a code to an event, or change one that's there (`isNew` says which).
 *  The code itself and its use count never change on an edit. */
export async function saveEventPromo(sa: ServiceAccount | null, rawEventId: unknown, raw: any, isNew: boolean, by: string): Promise<void> {
  const eventId = eventIdFrom(rawEventId);
  const code = codeFrom(raw?.code);
  const settings = settingsFrom(raw);
  const now = new Date().toISOString();

  if (!isNew) {
    await patchPromo(sa, eventId, code, { ...settings, updatedAt: now, updatedBy: by });
    return;
  }

  if (PROMO_CODES.has(code)) throw new HttpError(`${code} is already built into the site. Choose another code.`, 409);
  const [shared, organizerId] = await Promise.all([getDocument(sa, `promoCodes/${code}`), organizerOf(sa, eventId)]);
  if (shared && worksOn(shared, eventId) && (shared.organizerId === 'admin' || (organizerId && shared.organizerId === organizerId))) {
    throw new HttpError(`The organiser already has a code called ${code} for this event. Choose another code.`, 409);
  }
  const result = await createDocuments(sa, [
    {
      path: eventPromoPath(eventId, code),
      data: {
        ...settings,
        code,
        eventId,
        eventIds: [eventId],
        // Marks it as Jazba's: it isn't tied to who runs the event.
        organizerId: 'admin',
        uses: 0,
        active: true,
        createdAt: now,
        updatedAt: now,
        updatedBy: by,
      },
    },
  ]);
  if (result === 'exists') throw new HttpError(`This event already has a code called ${code}.`, 409);
}

export async function setEventPromoActive(sa: ServiceAccount | null, rawEventId: unknown, rawCode: unknown, active: boolean, by: string): Promise<void> {
  await patchPromo(sa, eventIdFrom(rawEventId), codeFrom(rawCode), { active, updatedAt: new Date().toISOString(), updatedBy: by });
}

export async function deleteEventPromo(sa: ServiceAccount | null, rawEventId: unknown, rawCode: unknown): Promise<void> {
  await deleteDocument(sa, eventPromoPath(eventIdFrom(rawEventId), codeFrom(rawCode)));
}
