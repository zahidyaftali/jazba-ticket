// Admin portal → POST /api/admin-orders (see api/_routes/admin-orders.ts):
// order actions that move money, done on the server.
import { auth } from '../firebase';
import { organizerTool, type ActivityEntry, type OrgRequest } from './organizerToolsService';

/** Organisers' requests, newest first (full admins only; read by the server). */
export async function fetchRequests(max = 300): Promise<OrgRequest[]> {
  const r = await organizerTool<{ requests: OrgRequest[] }>('requests-all', { max });
  return r.requests || [];
}

/** How many organiser requests are waiting for a decision (full admins only). */
export async function countOpenRequests(): Promise<number> {
  const r = await organizerTool<{ open: number }>('requests-open-count');
  return Number(r.open) || 0;
}

/** The newest activity log entries across the site (full admins only). */
export async function fetchActivity(max = 300): Promise<ActivityEntry[]> {
  const r = await organizerTool<{ entries: ActivityEntry[] }>('activity-all', { max });
  return r.entries || [];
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
