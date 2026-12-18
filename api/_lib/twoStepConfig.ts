// Two-step sign-in (authenticator-app codes, "TOTP") for the whole site.
// Firebase keeps it off until it is switched on for the project; there is
// no switch for it in the Firebase console, so a full admin does it from
// the admin Account page, through the Identity Toolkit admin API with the
// Firebase service account. It needs Firebase Authentication with Identity
// Platform (Firebase console → Authentication → Settings).
import { FIREBASE, HttpError } from './adminAuth.js';
import { serviceAccountToken, type ServiceAccount } from './firebaseAuthUsers.js';

const CONFIG = `https://identitytoolkit.googleapis.com/admin/v2/projects/${FIREBASE.projectId}/config`;

export interface TwoStepStatus {
  /** People can turn on two-step sign-in for their accounts. */
  enabled: boolean;
}

async function call(sa: ServiceAccount, url: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; data: any }> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await serviceAccountToken(sa)}`, ...(init.headers || {}) },
  });
  const data: any = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

const totpOf = (config: any) =>
  (Array.isArray(config?.mfa?.providerConfigs) ? config.mfa.providerConfigs : []).find((p: any) => p && p.totpProviderConfig);

async function readConfig(sa: ServiceAccount): Promise<any> {
  const r = await call(sa, CONFIG);
  if (r.ok) return r.data;
  console.error('Auth config read failed:', r.status, r.data?.error?.message);
  if (r.status === 403) throw new HttpError('The Firebase admin key isn’t allowed to read the sign-in settings. Give it the “Firebase Authentication Admin” role.', 502);
  if (r.status === 404 || /CONFIGURATION_NOT_FOUND|IDENTITY_PLATFORM/i.test(String(r.data?.error?.message || ''))) {
    throw new HttpError('Turn on Identity Platform first: Firebase console → Authentication → Settings → Upgrade. Then try again.', 409);
  }
  throw new HttpError('Could not read the sign-in settings from Firebase.', 502);
}

export async function twoStepStatus(sa: ServiceAccount): Promise<TwoStepStatus> {
  const status = { enabled: totpOf(await readConfig(sa))?.state === 'ENABLED' };
  known = { at: Date.now(), enabled: status.enabled };
  return status;
}

// The public answer (are the two-step settings worth showing?), kept for a
// few minutes so page views don't each ask Firebase.
let known: { at: number; enabled: boolean } | null = null;
const KEEP_MS = 5 * 60_000;

/** For anyone: is two-step sign-in on? Any problem reading it counts as no. */
export async function twoStepOnForSite(sa: ServiceAccount): Promise<TwoStepStatus> {
  if (known && Date.now() - known.at < KEEP_MS) return { enabled: known.enabled };
  try {
    return await twoStepStatus(sa);
  } catch {
    known = { at: Date.now(), enabled: false };
    return { enabled: false };
  }
}

/** Switch two-step sign-in on, keeping any other multi-factor settings. */
export async function enableTwoStep(sa: ServiceAccount): Promise<TwoStepStatus> {
  const config = await readConfig(sa);
  if (totpOf(config)?.state === 'ENABLED') return { enabled: true };
  const mfa = config?.mfa && typeof config.mfa === 'object' ? config.mfa : {};
  const others = (Array.isArray(mfa.providerConfigs) ? mfa.providerConfigs : []).filter((p: any) => !p?.totpProviderConfig);
  // Codes up to a minute either side of now are accepted too (phones whose
  // clocks are a little out).
  const next = { ...mfa, providerConfigs: [...others, { state: 'ENABLED', totpProviderConfig: { adjacentIntervals: 2 } }] };
  const r = await call(sa, `${CONFIG}?updateMask=mfa`, { method: 'PATCH', body: JSON.stringify({ mfa: next }) });
  if (!r.ok) {
    const message = String(r.data?.error?.message || '');
    console.error('Two-step switch-on failed:', r.status, message);
    if (/IDENTITY_PLATFORM|BILLING|UPGRADE|not enabled/i.test(message)) {
      throw new HttpError('Turn on Identity Platform first: Firebase console → Authentication → Settings → Upgrade. Then try again.', 409);
    }
    if (r.status === 403) throw new HttpError('The Firebase admin key isn’t allowed to change the sign-in settings. Give it the “Firebase Authentication Admin” role.', 502);
    throw new HttpError('Firebase didn’t accept the change. Nothing was changed.', 502);
  }
  const check = await twoStepStatus(sa);
  if (!check.enabled) throw new HttpError('Firebase didn’t switch two-step sign-in on. Please try again.', 502);
  return check;
}
