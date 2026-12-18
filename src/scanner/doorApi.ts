// Jazba Scan → POST /api/door (api/_lib/doorTools.ts): undoing a check-in
// and selling at the door, both checked and logged on the server.
import { auth } from '../firebase';

async function door<T>(action: string, body: Record<string, unknown>): Promise<T> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error('Please sign in again.');
  let res: Response;
  try {
    res = await fetch('/api/door', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, action, idToken }),
    });
  } catch {
    throw new Error(navigator.onLine ? 'Could not reach the server. Try again.' : 'No internet connection.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'That didn’t work. Please try again.');
  return data as T;
}

/** Take back a pass's latest check-in (door staff: within 30 minutes). */
export const undoCheckIn = (passId: string, reason = '') => door<{ passId: string; peopleIn: number; undone: number }>('undo-checkin', { passId, reason });

export interface DoorTier {
  id: string;
  name: string;
  /** Price of one ticket in `currency`. */
  price: number;
  groupSize: number;
  /** null = no limit. */
  left: number | null;
}

export interface DoorSetup {
  canSell: boolean;
  reason: string;
  currency: string;
  tiers: DoorTier[];
}

export const doorSetup = (eventId: string) => door<DoorSetup>('door-setup', { eventId });

export interface DoorSaleInput {
  eventId: string;
  tier: string;
  quantity: number;
  method: 'cash' | 'card';
  name: string;
  email: string;
  phone: string;
  admitNow: boolean;
  /** Made once per sale on the phone: a retry returns the same sale. */
  saleKey: string;
}

export interface DoorSaleResult {
  orderId: string;
  tierName: string;
  quantity: number;
  method: 'cash' | 'card';
  amountLocal: number;
  currency: string;
  amountText: string;
  admitted: number;
  emailed: boolean;
}

export const doorSale = (input: DoorSaleInput) => door<DoorSaleResult>('door-sale', { ...input });

/** A fresh key for one door sale (letters and digits, 24 long). */
export function newSaleKey(): string {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => abc[b % abc.length]).join('');
}
