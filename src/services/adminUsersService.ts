// Admin portal → POST /api/admin-users (see api/_routes/admin-users.ts): every
// sign-in account's email and sign-in method, straight from Firebase
// Authentication. Works once FIREBASE_SERVICE_ACCOUNT is set on the server.

import { auth } from '../firebase';

export interface AuthUserInfo {
  uid: string;
  email: string;
  emailVerified: boolean;
  /** e.g. ["google.com"], ["facebook.com"], ["password"] */
  providers: string[];
  name: string;
  photo: string;
  createdAt: string;
  lastLoginAt: string;
  /** Has an authenticator app for two-step sign-in. */
  twoStep?: boolean;
}

export type AuthUsersResult =
  | { status: 'ready'; users: AuthUserInfo[] }
  | { status: 'not-configured' }
  | { status: 'error'; error: string };

export async function fetchAuthUsers(): Promise<AuthUsersResult> {
  try {
    const idToken = await auth.currentUser?.getIdToken();
    if (!idToken) return { status: 'error', error: 'Your admin session has expired — please sign in again.' };
    const res = await fetch('/api/admin-users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { status: 'error', error: data.error || 'Could not load sign-in accounts.' };
    if (!data.configured) return { status: 'not-configured' };
    return { status: 'ready', users: Array.isArray(data.users) ? data.users : [] };
  } catch (err) {
    console.error('fetchAuthUsers failed:', err);
    return { status: 'error', error: 'Could not reach the server.' };
  }
}

/** Admin: create an email + password account: full admin, limited admin
 *  (role "manager" + permissions) or customer. Throws a message to show. */
export async function createAccount(input: {
  name: string;
  email: string;
  password: string;
  role: 'admin' | 'manager' | 'user';
  permissions?: string[];
}): Promise<{ uid: string; email: string; name: string; role: string; permissions?: string[] }> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error('Your admin session has expired. Please sign in again.');
  let res: Response;
  try {
    res = await fetch('/api/admin-users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, action: 'create', idToken }),
    });
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not create the account. Please try again.');
  return data;
}

/** Full admin: take two-step sign-in off someone's login (lost phone). */
export async function resetTwoStepFor(uid: string): Promise<void> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error('Your admin session has expired. Please sign in again.');
  let res: Response;
  try {
    res = await fetch('/api/admin-users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reset-two-step', uid, idToken }),
    });
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not turn off two-step sign-in.');
}

/** Admin: change an account's access — full admin, limited admin
 *  ('manager' + permissions) or customer. Checked again on the server. */
export async function setAccountAccess(uid: string, access: { role: 'admin' | 'manager' | 'user'; permissions: string[] }): Promise<void> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error('Your admin session has expired. Please sign in again.');
  let res: Response;
  try {
    res = await fetch('/api/admin-users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'set-access', uid, ...access, idToken }),
    });
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not change access. Please try again.');
}

/** A random password that's easy to read out, e.g. "jazba-7K3M-9QX2-H4PD". */
export function suggestAccountPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  return `jazba-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8)}`;
}

/** Admin: a new, already-approved organiser with their own email + password
 *  login (organizers/<uid> + the organiser role). */
export async function createOrganizerLogin(input: {
  companyName: string;
  contactName: string;
  email: string;
  password: string;
}): Promise<{ organizerId: string; email: string; companyName: string }> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error('Your admin session has expired. Please sign in again.');
  let res: Response;
  try {
    res = await fetch('/api/admin-users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, action: 'create-organizer', idToken }),
    });
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not create the organiser. Please try again.');
  return data;
}

/** Change an organiser's login email, set them a new password, or both (full admins). */
export async function updateOrganizerLogin(input: {
  organizerId: string;
  email?: string;
  password?: string;
}): Promise<{ email: string; passwordChanged: boolean }> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error('Your admin session has expired. Please sign in again.');
  let res: Response;
  try {
    res = await fetch('/api/admin-users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, action: 'organizer-login', idToken }),
    });
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not change the login. Please try again.');
  return data;
}

/** Give an organiser profile that has no login one (full admins). Returns its new id. */
export async function addOrganizerLogin(input: { organizerId: string; email: string; password: string }): Promise<{ organizerId: string; email: string; reused?: boolean }> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error('Your admin session has expired. Please sign in again.');
  let res: Response;
  try {
    res = await fetch('/api/admin-users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, action: 'organizer-add-login', idToken }),
    });
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not create the login. Please try again.');
  return data;
}

/** Hand an event to an organiser with a login (done and checked on the server). */
export async function assignEventToOrganizer(input: {
  eventId: string;
  organizerId: string;
  /** The event's own fields, when it exists only in the site's code. */
  seed?: Record<string, unknown>;
}): Promise<{ title: string; companyName: string; loginEmail: string; portalEvents: string[] }> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error('Your admin session has expired. Please sign in again.');
  let res: Response;
  try {
    res = await fetch('/api/admin-users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, action: 'assign-event', idToken }),
    });
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Could not assign the event. Please try again.');
  return data;
}
