// Which emails an account wants. Tickets and refunds always arrive; these
// are the ones people can turn off. Kept away from the public profile and
// changed only through /api/my-settings.
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { getDocument, patchDocument } from './firestoreAdmin.js';

export interface UserPrefs {
  eventReminders: boolean;
  followedEvents: boolean;
  reviewRequests: boolean;
}

export const PREF_KEYS = ['eventReminders', 'followedEvents', 'reviewRequests'] as const;

/** Everything is on until someone turns it off. */
export function cleanPrefs(doc: Record<string, any> | null | undefined): UserPrefs {
  return Object.fromEntries(PREF_KEYS.map((k) => [k, doc?.[k] !== false])) as unknown as UserPrefs;
}

export async function readPrefs(sa: ServiceAccount | null, uid: string): Promise<UserPrefs> {
  if (!uid || uid.startsWith('guest-')) return cleanPrefs(null);
  return cleanPrefs(await getDocument(sa, `userPrefs/${uid}`).catch(() => null));
}

export async function savePrefs(sa: ServiceAccount | null, uid: string, body: any): Promise<UserPrefs> {
  const prefs = cleanPrefs(body);
  await patchDocument(sa, `userPrefs/${uid}`, { ...prefs, updatedAt: new Date().toISOString() });
  return prefs;
}
