// Admin portal → POST /api/admin-promos (see api/_routes/admin-promos.ts): the
// promo codes added on an event's edit page. They belong to that event only.

import { auth } from '../firebase';
import type { PromoOff } from '../types';

export interface EventPromo {
  code: string;
  /** The same discount on every package… */
  off: PromoOff | null;
  /** …or one per package (by package id). Packages not listed get nothing. */
  offByTier: Record<string, PromoOff> | null;
  /** 0 = no limit. */
  maxUses: number;
  uses: number;
  startsAt: string;
  endsAt: string;
  active: boolean;
  label: string;
}

/** What an admin sets on a code. */
export type EventPromoInput = Omit<EventPromo, 'uses' | 'active'>;

export interface EventPromoList {
  codes: EventPromo[];
  /** The organiser's own codes that also work on the event. */
  organizerCodes: { code: string; percentOff: number; tiers: string[]; active: boolean }[];
}

async function call(action: string, eventId: string, extra: Record<string, unknown> = {}): Promise<EventPromoList> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error('Your admin session has expired — please sign in again.');
  let res: Response;
  try {
    res = await fetch('/api/admin-promos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...extra, idToken, action, eventId }),
    });
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return { codes: data.codes || [], organizerCodes: data.organizerCodes || [] };
}

// Each answers with the event's codes as they are afterwards.
export const listEventPromos = (eventId: string) => call('list', eventId);
export const createEventPromo = (eventId: string, promo: EventPromoInput) => call('create', eventId, { promo });
export const updateEventPromo = (eventId: string, promo: EventPromoInput) => call('update', eventId, { promo });
export const setEventPromoActive = (eventId: string, code: string, active: boolean) => call('active', eventId, { code, active });
export const deleteEventPromo = (eventId: string, code: string) => call('delete', eventId, { code });
