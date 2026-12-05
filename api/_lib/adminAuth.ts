// Shared by the admin-only API routes: confirms the caller is a signed-in
// admin before anything privileged happens.

// Public Firebase web config (same values shipped in the frontend bundle).
export const FIREBASE = {
  projectId: 'gen-lang-client-0037466749',
  apiKey: 'AIzaSyBn7JXZLWICgJ4Bw6bNBUWfWQ5XAng6gdU',
  databaseId: 'ai-studio-3fd360dc-3f27-4806-97c6-a0dfddc09741',
};
// Mirrors BOOTSTRAP_ADMIN_EMAIL in src/services/backendService.ts.
const BOOTSTRAP_ADMIN_EMAIL = 'zahidyaftali999@gmail.com';

/** An error with the HTTP status the route should answer with. */
export class HttpError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** What a limited admin ("manager") may be given. Same list as
 *  src/adminAccess.ts and firestore.rules → can(). */
export const ADMIN_PERMISSIONS = ['events', 'artists', 'media', 'tickets', 'door-staff'] as const;
export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

export interface Account {
  uid: string;
  email: string;
  /** 'admin' | 'manager' | 'organizer' | 'artist' | 'user' — '' when the profile can't be read. */
  role: string;
  isAdmin: boolean;
  /** A manager's areas (empty for everyone else). Full admins can do all of them. */
  permissions: AdminPermission[];
  /** An approved organiser (the role is given on approval, taken away on suspension). */
  isOrganizer: boolean;
}

/** Verify a Firebase ID token and read the caller's role from their profile. */
export async function verifyAccount(idToken: string, signInMessage = 'Please sign in again.'): Promise<Account> {
  if (!idToken) throw new HttpError(signInMessage, 401);
  const lookup = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE.apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
  const data: any = await lookup.json().catch(() => ({}));
  const user = data?.users?.[0];
  if (!lookup.ok || !user?.localId) throw new HttpError(signInMessage, 401);
  const email = String(user.email || '').toLowerCase();
  if (email === BOOTSTRAP_ADMIN_EMAIL) return { uid: user.localId, email, role: 'admin', isAdmin: true, isOrganizer: false, permissions: [] };

  // Read the caller's own profile as the caller — security rules allow that.
  const url =
    `https://firestore.googleapis.com/v1/projects/${FIREBASE.projectId}` +
    `/databases/${FIREBASE.databaseId}/documents/users/${encodeURIComponent(user.localId)}` +
    `?key=${FIREBASE.apiKey}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${idToken}` } });
  const profile: any = await res.json().catch(() => ({}));
  const role = res.ok ? String(profile?.fields?.role?.stringValue || '') : '';
  const active = res.ok && profile?.fields?.status?.stringValue !== 'suspended';
  const listed: any[] = profile?.fields?.permissions?.arrayValue?.values || [];
  const granted = new Set(listed.map((v) => v?.stringValue));
  const permissions = active && role === 'manager' ? ADMIN_PERMISSIONS.filter((p) => granted.has(p)) : [];
  return { uid: user.localId, email, role, isAdmin: active && role === 'admin', isOrganizer: active && role === 'organizer', permissions };
}

/** Full admins can do everything; a manager only what they were given. */
export function hasPermission(account: Account, permission: AdminPermission): boolean {
  return account.isAdmin || account.permissions.includes(permission);
}

/** Verify a Firebase ID token and confirm a full admin, or a manager with this permission. */
export async function verifyPermission(
  idToken: string,
  permission: AdminPermission,
  forbiddenMessage = 'Your account doesn’t have access to that.',
): Promise<Account> {
  const account = await verifyAccount(idToken, 'Please sign in to the admin portal again.');
  if (!hasPermission(account, permission)) throw new HttpError(forbiddenMessage, 403);
  return account;
}

/** Verify a Firebase ID token and confirm the account is an admin. */
export async function verifyAdmin(idToken: string, forbiddenMessage = 'Only admins can do that.'): Promise<{ uid: string; email: string }> {
  const account = await verifyAccount(idToken, 'Please sign in to the admin portal again.');
  if (!account.isAdmin) throw new HttpError(forbiddenMessage, 403);
  return { uid: account.uid, email: account.email };
}
