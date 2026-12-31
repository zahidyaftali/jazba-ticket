// Which emails the signed-in person wants (api/_routes/my-settings.ts).
import { auth } from '../firebase';

export interface EmailPrefs { eventReminders: boolean; followedEvents: boolean; reviewRequests: boolean }

async function call(body: Record<string, unknown>): Promise<EmailPrefs> {
  const idToken = await auth.currentUser?.getIdToken();
  const res = await fetch('/api/my-settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, idToken }) });
  if (!res.ok) throw new Error('Not saved');
  return (await res.json()).prefs;
}
export const loadPrefs = () => call({ action: 'get' });
export const savePrefs = (prefs: EmailPrefs) => call({ action: 'save', prefs });
