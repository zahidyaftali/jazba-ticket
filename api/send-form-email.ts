// The .js extension is required: this repo is ESM ("type": "module") and
// Vercel compiles each TS file separately, so Node needs the exact path.
import { sendFormEmail, FormEmailError } from './_lib/formEmail.js';
import { mailConfigFromEnv } from './_lib/sendEmail.js';
import { HttpError } from './_lib/adminAuth.js';
import { serviceAccountFromEnv } from './_lib/firebaseAuthUsers.js';
import { limitShared } from './_lib/guard.js';
import { addressesIn, saveSubscribers } from './_lib/announcement.js';

// Vercel serverless function: POST /api/send-form-email
// Body: { formName, name?, email, phone?, subject?, message? }
// Every form on the site (Contact, Book-an-artist, Help, Newsletter) posts
// here; the message always lands in info@jazbatickets.com with the sender's
// address set as Reply-To.
export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const mail = mailConfigFromEnv(process.env);
  if (!mail) {
    res.status(500).json({ error: 'Could not send your message right now. Please email us directly at info@jazbatickets.com.' });
    return;
  }

  try {
    // A field people can't see: only a form-filling script writes in it.
    if (typeof req.body?.website === 'string' && req.body.website.trim()) {
      res.status(200).json({ ok: true });
      return;
    }
    const sa = serviceAccountFromEnv(process.env);
    await limitShared(sa, req, 'form', 15);
    await sendFormEmail(mail, req.body ?? {});
    // Also kept on the newsletter list. The team has the email either way.
    if (sa && req.body?.formName === 'newsletter') {
      await saveSubscribers(sa, addressesIn(String(req.body.email)).slice(0, 1), 'footer').catch((err) => console.error('Newsletter sign-up not saved:', err?.message || err));
    }
    res.status(200).json({ ok: true });
  } catch (err: any) {
    console.error('send-form-email failed:', err?.message || err);
    // Only validation messages are shown to visitors — provider errors stay in the logs.
    if (err instanceof FormEmailError || err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
    } else {
      res.status(502).json({ error: 'Could not send your message. Please try again, or email us directly at info@jazbatickets.com.' });
    }
  }
}
