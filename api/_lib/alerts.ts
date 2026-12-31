// Tells the team by email when something breaks: a payment that couldn't
// start, an order that wasn't saved, a page that crashed for a visitor. The
// same problem is emailed at most once every six hours.
import { createHash } from 'node:crypto';
import { serviceAccountFromEnv } from './firebaseAuthUsers.js';
import { createDocuments } from './firestoreAdmin.js';
import { overLimit } from './guard.js';
import { mailConfigFromEnv, escapeHtml, sendEmail } from './sendEmail.js';

const SIX_HOURS = 6 * 60 * 60 * 1000;

/** The same fault with different numbers in it is one problem. */
export const faultKey = (area: string, message: string) =>
  createHash('sha256').update(`${area}|${message.replace(/[A-Z]{2}-[A-Z0-9]+|\d+/g, '#').slice(0, 200)}`).digest('hex').slice(0, 20);

/** Never throws. `facts` must not hold buyers' details or links with keys. */
export async function alertTeam(area: string, error: unknown, facts: Record<string, string> = {}): Promise<void> {
  try {
    const message = String((error as any)?.message || error || 'Unknown error').slice(0, 500);
    const key = faultKey(area, message);
    if (overLimit(`alert|${key}`, 1, SIX_HOURS)) return;
    const mail = mailConfigFromEnv(process.env);
    if (!mail) return;
    try {
      const now = Date.now();
      const made = await createDocuments(serviceAccountFromEnv(process.env), [
        { path: `alerts/${key}-${Math.floor(now / SIX_HOURS)}`, data: { area, message, at: new Date(now).toISOString(), ...facts } },
      ]);
      if (made === 'exists') return;
    } catch {
      // The database may be what's broken: email anyway.
    }
    const rows = Object.entries({ Where: area, Problem: message, ...facts, When: new Date().toUTCString() })
      .filter(([, v]) => v)
      .map(([k, v]) => `<tr><td style="padding:6px 12px 6px 0;color:#666;font-size:13px;vertical-align:top">${escapeHtml(k)}</td><td style="padding:6px 0;font-size:14px;word-break:break-word">${escapeHtml(String(v).slice(0, 1500))}</td></tr>`)
      .join('');
    await sendEmail(mail, {
      to: 'info@jazbatickets.com',
      subject: `Website problem — ${area}`,
      html: `<div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto"><h2 style="font-size:18px;margin:0 0 4px">Something went wrong on the website</h2><p style="font-size:13px;color:#666;margin:0 0 16px">You get this at most once every six hours for the same problem.</p><table style="border-collapse:collapse;width:100%">${rows}</table></div>`,
    });
  } catch (err: any) {
    console.error('Alert not sent:', err?.message || err);
  }
}
