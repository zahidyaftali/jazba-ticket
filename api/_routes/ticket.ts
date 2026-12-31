// POST /api/ticket  { action, id, k?, idToken?, … }
// An order (its number) or one sent ticket, opened with the key from its
// private link or by the signed-in buyer. See api/_lib/ticketPage.ts.
//   view      the order or ticket, for the page
//   link      { url }: the signed-in buyer's private link
//   pdf       the e-ticket as a PDF
//   transfer  { passId, name, email }   takeback { passId }
//   claim     { idToken }   review { rating, text }
import { HttpError, verifyAccount } from '../_lib/adminAuth.js';
import { serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';
import { limitRequests, limitShared } from '../_lib/guard.js';
import { mailConfigFromEnv } from '../_lib/sendEmail.js';
import { readSiteConfig } from '../_lib/siteConfig.js';
import { ticketUrl } from '../_lib/ticketLink.js';
import { addReview, claimOrder, movePass, openTicket, pdfFields, ticketPdf, ticketView } from '../_lib/ticketPage.js';
import { googleWalletUrl } from '../_lib/wallet.js';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    limitRequests(req, 'ticket', 120);
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const sa = serviceAccountFromEnv(process.env);
    if (!sa) throw new HttpError('Tickets can’t be opened right now. Please try again shortly.', 503);
    const account = typeof body.idToken === 'string' && body.idToken ? await verifyAccount(body.idToken) : null;
    const opened = await openTicket(sa, body.id, body.k, account);
    const mail = mailConfigFromEnv(process.env);
    switch (body.action) {
      case 'view': {
        const view = await ticketView(sa, opened);
        let wallet = '';
        if (!view.cancelled && view.paid && !view.past && view.quantity > 0) {
          const { walletIssuer } = await readSiteConfig(sa).catch(() => ({ walletIssuer: '' }));
          if (walletIssuer) {
            const f = await pdfFields(sa, opened);
            wallet = googleWalletUrl(sa, walletIssuer, { ...f, eventId: view.eventId });
          }
        }
        res.status(200).json({ ...view, wallet });
        return;
      }
      case 'link':
        res.status(200).json({ url: ticketUrl(sa, String(body.id)) });
        return;
      case 'pdf': {
        const bytes = await ticketPdf(sa, opened);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="Jazba-Ticket-${body.id}.pdf"`);
        res.status(200).send(Buffer.from(bytes));
        return;
      }
      case 'transfer':
      case 'takeback':
        await limitShared(sa, req, 'transfer', 20);
        res.status(200).json(await movePass(sa, mail, opened, body.passId, body.action === 'transfer' ? { name: body.name, email: body.email } : null));
        return;
      case 'claim':
        if (!account) throw new HttpError('Please sign in first.', 401);
        await claimOrder(sa, opened, account);
        res.status(200).json({ claimed: true });
        return;
      case 'review':
        await limitShared(sa, req, 'review', 10);
        await addReview(sa, mail, opened, body);
        res.status(200).json({ saved: true });
        return;
      default:
        throw new HttpError('Unknown action.');
    }
  } catch (err: any) {
    const known = err instanceof HttpError;
    if (!known) console.error('ticket failed:', err?.message || err);
    res.status(known ? err.status : 502).json({ error: known ? err.message : 'That didn’t work. Please try again.' });
  }
}
