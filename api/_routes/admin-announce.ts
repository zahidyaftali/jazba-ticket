// POST /api/admin-announce  { idToken, action }
// The Mehak Ali email to buyers, newsletter subscribers, followers
// and account holders (api/_lib/announcement.ts). Full admins only.
//   import  { text }  adds the newsletter addresses found in a pasted text
//   status  how many people get it, and the email as they will see it
//   test    { to }  sends it to one address: the admin's own when empty
//   send    sends the next batch; the page repeats it until none are left
import { logActivity } from '../_lib/activityLog.js';
import { HttpError, verifyAdmin } from '../_lib/adminAuth.js';
import { DAILY_LIMIT, addressesIn, announcementEmail, audience, readCampaign, saveSubscribers, sendAnnouncement } from '../_lib/announcement.js';
import { serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';
import { isValidEmail, mailConfigFromEnv, openMailer } from '../_lib/sendEmail.js';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  const deadline = Date.now() + 15_000;
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const admin = await verifyAdmin(typeof body.idToken === 'string' ? body.idToken : '', 'Only full admins can email buyers.');
    const sa = serviceAccountFromEnv(process.env);
    const mail = mailConfigFromEnv(process.env);
    if (!sa || !mail) throw new HttpError('The database or the mailbox isn’t set up on the server.', 500);
    const campaign = await readCampaign(sa);
    if (body.action === 'import') {
      const emails = addressesIn(typeof body.text === 'string' ? body.text : '');
      if (!emails.length) throw new HttpError('No email addresses were found in that text.');
      await saveSubscribers(sa, emails, 'admin');
      await logActivity(sa, { by: admin.email, byUid: admin.uid, actor: 'admin', action: 'newsletter.import', summary: `Added ${emails.length} newsletter addresses` });
      res.status(200).json({ found: emails.length });
      return;
    }
    if (body.action === 'status') {
      const who = await audience(sa);
      const email = announcementEmail(sa, { email: admin.email, name: '', source: 'buyer' }, campaign);
      res.status(200).json({ total: who.total, groups: who.groups, sent: who.sent, left: campaign.shows.length ? who.left.length : 0, today: who.today, dailyLimit: DAILY_LIMIT, subject: email.subject, html: email.html, testTo: admin.email });
      return;
    }
    if (!campaign.shows.length) throw new HttpError('All the Mehak Ali shows have started or passed.');
    if (body.action !== 'test' && body.action !== 'send') throw new HttpError('Unknown action.');
    const mailer = openMailer(mail);
    try {
      if (body.action === 'test') {
        const to = (typeof body.to === 'string' && body.to.trim().toLowerCase()) || admin.email;
        if (!isValidEmail(to)) throw new HttpError('That email address doesn’t look right.');
        try {
          await mailer.send(announcementEmail(sa, { email: to, name: '', source: 'buyer' }, campaign));
        } catch (err: any) {
          console.error('Announcement test failed:', err?.message || err);
          // An admin needs the mailbox's own reason to fix it.
          throw new HttpError(`The mailbox refused it: ${String(err?.response || err?.message || 'no reason given').slice(0, 300)}`, 502);
        }
        res.status(200).json({ to });
        return;
      }
      const out = await sendAnnouncement(sa, mailer.send, { deadline });
      if (out.sent) {
        await logActivity(sa, { by: admin.email, byUid: admin.uid, actor: 'admin', action: 'email.announcement', summary: `Emailed ${out.sent} people about Mehak Ali Live` });
      }
      res.status(200).json(out);
    } finally {
      mailer.close();
    }
  } catch (err: any) {
    if (!(err instanceof HttpError)) console.error('admin-announce failed:', err?.message || err);
    res.status(err instanceof HttpError ? err.status : 502).json({ error: err instanceof HttpError ? err.message : 'The email could not be sent. Please try again.' });
  }
}
