// Who is buying: the signed-in account, or a guest. A guest gets a one-off
// token from the server (api/_lib/guest.ts), kept in this tab only, and used
// for the order exactly like an account's.
import { auth } from './firebase';

const KEY = 'jazba-guest';
type Guest = { idToken: string; uid: string; until: number };
let asking: Promise<Guest> | null = null;

function saved(): Guest | null {
  try {
    const g = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    return g?.idToken && g.until > Date.now() ? g : null;
  } catch {
    return null;
  }
}
let current: Guest | null = null;

async function guest(): Promise<Guest> {
  current = current && current.until > Date.now() ? current : saved();
  if (current) return current;
  asking ??= (async () => {
    let res: Response;
    try {
      res = await fetch('/api/guest-session', { method: 'POST' });
    } catch {
      throw new Error('Could not reach the server. Check your connection and try again.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.idToken) throw new Error(data.error || 'Please sign in to continue.');
    // Renewed a little early, so it can't run out half-way through paying.
    const g = { idToken: data.idToken, uid: data.uid, until: Date.now() + (data.expiresIn - 600) * 1000 };
    try {
      sessionStorage.setItem(KEY, JSON.stringify(g));
    } catch { /* private browsing: kept in memory */ }
    return (current = g);
  })().finally(() => (asking = null));
  return asking;
}

/** The token an order is placed with. */
export async function buyerToken(): Promise<string> {
  await auth.authStateReady();
  return auth.currentUser ? auth.currentUser.getIdToken() : (await guest()).idToken;
}

/** The guest token only if there already is one (to give back held seats). */
export async function existingBuyerToken(): Promise<string> {
  await auth.authStateReady();
  return auth.currentUser ? auth.currentUser.getIdToken() : (current || saved())?.idToken || '';
}
