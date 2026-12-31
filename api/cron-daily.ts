// Vercel cron (vercel.json): GET /api/cron-daily, every morning, with a
// second run an hour later for anything the first didn't get through.
// Reminds ticket holders the day before their event, asks for a review the
// day after, and clears old request counters. Calling it again sends nothing
// twice (api/_lib/dailyEmails.ts). With CRON_SECRET set, only Vercel may.
import { alertTeam } from './_lib/alerts.js';
import { sendDailyEmails } from './_lib/dailyEmails.js';
import { serviceAccountFromEnv } from './_lib/firebaseAuthUsers.js';
import { commitWrites, queryDocuments } from './_lib/firestoreAdmin.js';
import { overLimit } from './_lib/guard.js';
import { publicEvents } from './_lib/publicEvents.js';
import { mailConfigFromEnv, openMailer } from './_lib/sendEmail.js';

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  const secret = process.env.CRON_SECRET;
  if (secret ? req.headers?.authorization !== `Bearer ${secret}` : overLimit('cron', 4, 3600000)) {
    res.status(401).json({ error: 'Not allowed' });
    return;
  }
  const deadline = Date.now() + 45_000;
  try {
    const sa = serviceAccountFromEnv(process.env);
    const mail = mailConfigFromEnv(process.env);
    if (!sa || !mail) throw new Error('The database or the mailbox isn’t set up on the server.');
    const { events, complete } = await publicEvents(sa, ['published', 'completed']);
    const mailer = openMailer(mail);
    const sent = await sendDailyEmails(sa, events, mailer.send, { deadline }).finally(mailer.close);
    if (sent.failed) await alertTeam('Daily reminder emails', new Error('Some reminder emails could not be sent'), { Failed: String(sent.failed), Sent: String(sent.reminders + sent.reviews) });
    if (!complete) await alertTeam('Daily reminder emails', new Error('One of the event lists could not be read, so some reminders may be missing'));
    const day = new Date(Date.now() - 86400000 * 2).toISOString().slice(0, 10);
    const old = await queryDocuments(sa, 'rateLimits', [{ field: 'day', op: 'EQUAL', value: day }]).catch(() => []);
    await commitWrites(sa, old.map((d) => ({ remove: `rateLimits/${d.id}` }))).catch(() => undefined);
    console.log('Daily emails:', JSON.stringify(sent));
    res.status(200).json({ ok: true });
  } catch (err: any) {
    console.error('cron-daily failed:', err?.message || err);
    await alertTeam('Daily reminder emails', err);
    res.status(500).json({ error: 'The daily job failed.' });
  }
}
