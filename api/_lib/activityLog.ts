// The activity log: who did what to an order, event, code or payout, and
// when. Written only by the server (with the service account) after the
// change has been made, so an entry can't be forged or edited from a
// browser. Admins see every entry; an organiser sees the entries for their
// own events and account (api/_lib/organizerPortal.ts).
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { createDocuments, queryDocuments, type DocData } from './firestoreAdmin.js';

export type ActivityActor = 'admin' | 'manager' | 'organizer' | 'door' | 'buyer' | 'stripe' | 'system';

export interface ActivityInput {
  /** Who did it: their email (or 'Stripe' for a refund made in Stripe). */
  by: string;
  byUid?: string;
  actor: ActivityActor;
  /** Short machine name, e.g. 'order.refund', 'event.publish', 'payout.change'. */
  action: string;
  /** One readable line, e.g. "Refunded £9.00 and cancelled 1 ticket". */
  summary: string;
  orderId?: string;
  eventId?: string;
  /** The organiser this concerns, so it shows in their portal. */
  organizerId?: string;
  /** A few extra facts (amounts, reasons). Strings and numbers only. */
  details?: Record<string, string | number | boolean>;
}

export interface ActivityEntry extends ActivityInput {
  id: string;
  at: string;
}

function entryId(now: Date): string {
  // Sorts by time; the random part keeps two entries in the same
  // millisecond apart.
  return `${now.toISOString().replace(/[-:.TZ]/g, '')}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Record an activity. Never throws: a log entry that can't be saved must
 *  not undo or block the change it describes. */
export async function logActivity(sa: ServiceAccount | null, input: ActivityInput): Promise<void> {
  if (!sa) return;
  const now = new Date();
  const details: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(input.details || {})) {
    if (typeof v === 'number' || typeof v === 'boolean') details[k] = v;
    else if (typeof v === 'string' && v) details[k] = v.slice(0, 300);
  }
  const id = entryId(now);
  const data: Record<string, unknown> = {
    id,
    at: now.toISOString(),
    by: input.by.slice(0, 200),
    byUid: input.byUid || '',
    actor: input.actor,
    action: input.action.slice(0, 60),
    summary: input.summary.slice(0, 300),
    orderId: input.orderId || '',
    eventId: input.eventId || '',
    organizerId: input.organizerId || '',
    details,
  };
  try {
    await createDocuments(sa, [{ path: `activity/${id}`, data }]);
  } catch (err: any) {
    console.error(`Activity log entry not saved (${input.action}):`, err?.message || err);
  }
}

/** The newest entries for one organiser (their events and account). */
export async function activityForOrganizer(sa: ServiceAccount, organizerId: string, limit = 200): Promise<ActivityEntry[]> {
  const docs = await queryDocuments(sa, 'activity', [{ field: 'organizerId', op: 'EQUAL', value: organizerId }]);
  return docs
    .map((d: DocData) => d as unknown as ActivityEntry)
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);
}
