// POST /api/my-ticket  { idToken, orderId }
// A buyer downloads their own e-ticket as a PDF (the same ticket that's
// emailed): only for an order on their own account.
import { HttpError, verifyAccount } from '../_lib/adminAuth.js';
import { serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';
import { openTicket, ticketPdf } from '../_lib/ticketPage.js';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const account = await verifyAccount(typeof body.idToken === 'string' ? body.idToken : '', 'Please sign in again to download your ticket.');
    const orderId = typeof body.orderId === 'string' ? body.orderId : '';
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(orderId)) throw new HttpError('Unknown order.');
    const sa = serviceAccountFromEnv(process.env);
    if (!sa) throw new HttpError('Downloads aren’t set up on the server yet.', 503);
    // Tickets sent on to friends are left out of it.
    const bytes = await ticketPdf(sa, await openTicket(sa, orderId, '', account));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Jazba-Ticket-${orderId}.pdf"`);
    res.status(200).send(Buffer.from(bytes));
  } catch (err: any) {
    if (!(err instanceof HttpError)) console.error('my-ticket failed:', err?.message || err);
    res.status(err instanceof HttpError ? err.status : 502).json({ error: err instanceof HttpError ? err.message : 'The ticket could not be created. Please try again.' });
  }
}
