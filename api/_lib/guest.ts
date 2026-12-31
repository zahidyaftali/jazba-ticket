// Buying without an account. The server makes a one-off guest login (its id
// starts with "guest-") and hands back the same kind of token a signed-in
// buyer has, so prices, seats, holds and payment run through exactly the same
// checks. The guest never sees it: their order opens from the link in their
// email (ticketLink.ts), and can be moved to an account later.
import { createSign, randomBytes } from 'node:crypto';
import { FIREBASE, HttpError } from './adminAuth.js';
import type { ServiceAccount } from './firebaseAuthUsers.js';

export const isGuestUid = (uid: unknown): boolean => typeof uid === 'string' && uid.startsWith('guest-');

const b64 = (v: string | Buffer) => Buffer.from(v).toString('base64url');

export function guestCustomToken(sa: ServiceAccount, uid: string, nowSec = Math.floor(Date.now() / 1000)): string {
  const head = b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64(
    JSON.stringify({
      iss: sa.client_email,
      sub: sa.client_email,
      aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
      iat: nowSec,
      exp: nowSec + 600,
      uid,
    }),
  );
  const signer = createSign('RSA-SHA256');
  signer.update(`${head}.${body}`);
  return `${head}.${body}.${b64(signer.sign(sa.private_key))}`;
}

export async function startGuest(sa: ServiceAccount): Promise<{ idToken: string; uid: string; expiresIn: number }> {
  const uid = `guest-${randomBytes(12).toString('hex')}`;
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${FIREBASE.apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: guestCustomToken(sa, uid), returnSecureToken: true }),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok || !data.idToken) {
    console.error('Guest checkout login failed:', res.status, data?.error?.message);
    throw new HttpError('Guest checkout isn’t available right now. Please sign in to continue.', 503);
  }
  return { idToken: data.idToken, uid, expiresIn: Number(data.expiresIn) || 3600 };
}
