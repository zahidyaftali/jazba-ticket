import { createSign } from 'node:crypto';
import { FIREBASE, HttpError } from './adminAuth.js';

// Reads Firebase Authentication's own user records (email, sign-in method,
// last sign-in) — which the website itself can't see for other people —
// using a Firebase service-account key stored in the FIREBASE_SERVICE_ACCOUNT
// environment variable (the JSON file from Firebase console → Project
// settings → Service accounts → Generate new private key).

export interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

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
  twoStep: boolean;
}

/** The service account from the environment, or null when it isn't set up. */
export function serviceAccountFromEnv(env: Record<string, string | undefined>): ServiceAccount | null {
  let raw = (env.FIREBASE_SERVICE_ACCOUNT || '').trim();
  if (!raw) return null;
  // Accept the JSON as-is or base64-encoded (some dashboards mangle newlines).
  if (!raw.startsWith('{')) {
    try {
      raw = Buffer.from(raw, 'base64').toString('utf8');
    } catch {
      /* fall through to the JSON error below */
    }
  }
  let sa: any;
  try {
    sa = JSON.parse(raw);
  } catch {
    throw new HttpError('FIREBASE_SERVICE_ACCOUNT is not valid JSON — paste the whole key file.', 500);
  }
  if (!sa?.client_email || !sa?.private_key) {
    throw new HttpError('FIREBASE_SERVICE_ACCOUNT is missing client_email / private_key.', 500);
  }
  if (sa.project_id && sa.project_id !== FIREBASE.projectId) {
    throw new HttpError(
      `That service-account key belongs to Firebase project "${sa.project_id}", but the site uses "${FIREBASE.projectId}".`,
      500,
    );
  }
  return {
    project_id: sa.project_id || FIREBASE.projectId,
    client_email: sa.client_email,
    private_key: String(sa.private_key).replace(/\\n/g, '\n'),
  };
}

const b64url = (input: string | Buffer) =>
  Buffer.from(input).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

/** A signed service-account JWT for Google's OAuth token exchange. */
export function signServiceJwt(sa: ServiceAccount, scope: string, nowSec = Math.floor(Date.now() / 1000)): string {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(
    JSON.stringify({ iss: sa.client_email, scope, aud: 'https://oauth2.googleapis.com/token', iat: nowSec, exp: nowSec + 3600 }),
  );
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${b64url(signer.sign(sa.private_key))}`;
}

// Re-used across warm serverless invocations.
let cachedToken: { value: string; expiresAt: number; email: string } | null = null;

/** An OAuth token for Google APIs (Auth, Firestore, Rules) as the service account. */
export async function serviceAccountToken(sa: ServiceAccount): Promise<string> {
  if (cachedToken && cachedToken.email === sa.client_email && cachedToken.expiresAt > Date.now() + 60_000) {
    return cachedToken.value;
  }
  const assertion = signServiceJwt(sa, 'https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/cloud-platform');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    console.error('Service-account token exchange failed:', data?.error, data?.error_description);
    throw new HttpError('The Firebase admin key was rejected by Google — generate a new key and update FIREBASE_SERVICE_ACCOUNT.', 502);
  }
  cachedToken = { value: data.access_token, expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000, email: sa.client_email };
  return data.access_token;
}

const iso = (ms: unknown) => {
  const n = Number(ms);
  return Number.isFinite(n) && n > 0 ? new Date(n).toISOString() : '';
};

/** Every Firebase Authentication account (paged, up to 20,000). */
export async function listAuthUsers(sa: ServiceAccount): Promise<AuthUserInfo[]> {
  const token = await serviceAccountToken(sa);
  const out: AuthUserInfo[] = [];
  let pageToken = '';
  for (let page = 0; page < 20; page++) {
    const url =
      `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/accounts:batchGet` +
      `?maxResults=1000${pageToken ? `&nextPageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error('accounts:batchGet failed:', res.status, data?.error?.message);
      throw new HttpError(
        res.status === 403
          ? 'The Firebase admin key does not have permission to read users — use the "Firebase Admin SDK" service account.'
          : 'Could not read sign-in accounts from Firebase right now.',
        502,
      );
    }
    for (const u of data.users || []) {
      // One-off logins for buying without an account (api/_lib/guest.ts).
      if (String(u.localId || '').startsWith('guest-')) continue;
      const providers: any[] = Array.isArray(u.providerUserInfo) ? u.providerUserInfo : [];
      out.push({
        uid: String(u.localId || ''),
        email: String(u.email || providers.find((p) => p?.email)?.email || ''),
        emailVerified: !!u.emailVerified,
        providers: providers.map((p) => String(p?.providerId || '')).filter(Boolean),
        name: String(u.displayName || providers.find((p) => p?.displayName)?.displayName || ''),
        photo: String(u.photoUrl || providers.find((p) => p?.photoUrl)?.photoUrl || ''),
        createdAt: iso(u.createdAt),
        lastLoginAt: iso(u.lastLoginAt),
        twoStep: Array.isArray(u.mfaInfo) && u.mfaInfo.length > 0,
      });
    }
    pageToken = data.nextPageToken || '';
    if (!pageToken) break;
  }
  return out;
}

// ── Door staff logins (made by an admin in the portal) ─────────────────────

async function accountsCall(sa: ServiceAccount, action: '' | ':update' | ':delete' | ':lookup', body: Record<string, unknown>): Promise<any> {
  const token = await serviceAccountToken(sa);
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/accounts${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const data: any = await res.json().catch(() => ({}));
  if (res.ok) return data;
  const code = String(data?.error?.message || '');
  console.error(`accounts${action || ':create'} failed:`, res.status, code);
  if (code.startsWith('EMAIL_EXISTS')) {
    throw new HttpError(
      'This email already has a Jazba account. Use a different email, or give that account the Door staff role on the Users page.',
      409,
    );
  }
  if (code.startsWith('INVALID_EMAIL')) throw new HttpError('That email address is not valid.', 400);
  if (code.startsWith('WEAK_PASSWORD')) throw new HttpError('Choose a longer password (at least 8 characters).', 400);
  if (code.startsWith('USER_NOT_FOUND')) throw new HttpError('That login no longer exists.', 404);
  throw new HttpError('Firebase could not update the login right now. Try again in a moment.', 502);
}

/** A new email + password login. Returns its uid. */
export async function createAuthUser(sa: ServiceAccount, email: string, password: string, name: string): Promise<string> {
  const data = await accountsCall(sa, '', { email, password, displayName: name, emailVerified: true });
  const uid = String(data?.localId || '');
  if (!uid) throw new HttpError('Firebase did not return the new login.', 502);
  return uid;
}

export async function setAuthPassword(sa: ServiceAccount, uid: string, password: string): Promise<void> {
  await accountsCall(sa, ':update', { localId: uid, password });
}

/** Delete a login. One that is already gone counts as deleted. */
export async function deleteAuthUser(sa: ServiceAccount, uid: string): Promise<void> {
  try {
    await accountsCall(sa, ':delete', { localId: uid });
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) return;
    throw err;
  }
}

/** Change a login's email (the address it signs in with). */
export async function setAuthEmail(sa: ServiceAccount, uid: string, email: string): Promise<void> {
  await accountsCall(sa, ':update', { localId: uid, email, emailVerified: true });
}

/** Remove every second factor from a login (someone who lost their phone),
 *  and check it took. Returns the login's email. */
export async function resetTwoStep(sa: ServiceAccount, uid: string): Promise<string> {
  await accountsCall(sa, ':update', { localId: uid, mfa: { enrollments: [] } });
  const data = await accountsCall(sa, ':lookup', { localId: [uid] });
  const u = data?.users?.[0];
  if (!u) throw new HttpError('That login no longer exists.', 404);
  if (Array.isArray(u.mfaInfo) && u.mfaInfo.length > 0) throw new HttpError('Firebase didn’t remove the authenticator app. Please try again.', 502);
  return String(u.email || '');
}

/** The uid of the login with this email, or '' when there is none. */
export async function findAuthUserByEmail(sa: ServiceAccount, email: string): Promise<string> {
  const data = await accountsCall(sa, ':lookup', { email: [email] });
  return String(data?.users?.[0]?.localId || '');
}
