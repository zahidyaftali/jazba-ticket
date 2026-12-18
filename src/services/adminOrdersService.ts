// Admin portal → POST /api/admin-orders (see api/_routes/admin-orders.ts):
// order actions that move money, done on the server.
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore';
import { auth, db } from '../firebase';
import type { ActivityEntry, OrgRequest } from './organizerToolsService';

/** Organisers' requests, newest first (full admins only, by the rules). */
export async function fetchRequests(max = 300): Promise<OrgRequest[]> {
  const snap = await getDocs(query(collection(db, 'requests'), orderBy('createdAt', 'desc'), limit(max)));
  return snap.docs.map((d) => ({ ...(d.data() as OrgRequest), id: d.id }));
}

/** The newest activity log entries across the site (full admins only —
 *  the Firestore rules refuse anyone else). */
export async function fetchActivity(max = 300): Promise<ActivityEntry[]> {
  const snap = await getDocs(query(collection(db, 'activity'), orderBy('at', 'desc'), limit(max)));
  return snap.docs.map((d) => ({ ...(d.data() as ActivityEntry), id: d.id }));
}

export type RefundMode = 'full' | 'less-fee' | 'custom' | 'none';

export interface RefundResult {
  orderId: string;
  refunded: number;
  refundedTotal: number;
  currency: string;
  fullyRefunded: boolean;
  cancelled: boolean;
  passesCancelled: number;
  emailedTo: string;
}

export async function refundOrder(input: {
  orderId: string;
  mode: RefundMode;
  amount?: number;
  cancel: boolean;
  notify: boolean;
  reason: string;
}): Promise<{ ok: true; result: RefundResult } | { ok: false; error: string }> {
  try {
    const idToken = await auth.currentUser?.getIdToken();
    if (!idToken) return { ok: false, error: 'Your admin session has expired — please sign in again.' };
    const res = await fetch('/api/admin-orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken, action: 'refund', ...input }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.error || 'The refund could not be made.' };
    return { ok: true, result: data as RefundResult };
  } catch (err) {
    console.error('refundOrder failed:', err);
    return { ok: false, error: 'Could not reach the server. Nothing was refunded.' };
  }
}
