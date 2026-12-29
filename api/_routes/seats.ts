// The seating plan of an event, for buyers.
//
// GET  /api/seats?eventId=<id>
//   Public: { map, taken: [seat ids], areaLeft: { <area id>: n } } for a
//   published event with seat selection, else 404. Never who has a seat.
// POST /api/seats  { idToken, action, eventId, ... }
//   hold     { tier, quantity, seats }  keeps those seats for the signed-in
//            buyer for a few minutes: { seats, label, expiresAt }
//   release  gives back whatever they were holding (they went back)
//   preview  the same as GET for an event that isn't published (the team)
import { HttpError, hasPermission, verifyAccount } from '../_lib/adminAuth.js';
import { eventTiers } from '../_lib/availability.js';
import { serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';
import { getDocument, type DocData } from '../_lib/firestoreAdmin.js';
import { HOLD_MINUTES, closeOldCheckouts, loadSeating, releaseHolds, publicSeats, takeSeats } from '../_lib/seating.js';
import { expireStripeSession, seatIds } from '../_lib/stripePayment.js';

export default async function handler(req: any, res: any) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = req.method === 'GET' ? req.query || {} : typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const eventId = typeof body.eventId === 'string' ? body.eventId : '';
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(eventId) || eventId.startsWith('wp-')) throw new HttpError('Unknown event.', 404);
    const sa = serviceAccountFromEnv(process.env);
    if (!sa && !process.env.FIRESTORE_EMULATOR_HOST) throw new HttpError('Seats can’t be shown right now.', 503);

    const seatedEvent = async (needPublished: boolean): Promise<DocData> => {
      const event = await getDocument(sa, `events/${eventId}`);
      if (!event || (needPublished && event.status !== 'published')) throw new HttpError('Unknown event.', 404);
      if (event.seating !== true) throw new HttpError('This event has no seat selection.', 404);
      return event;
    };
    const plan = async () => {
      const seating = await loadSeating(sa, eventId);
      if (!seating) throw new HttpError('This event has no seat selection.', 404);
      return publicSeats(seating);
    };

    if (req.method === 'GET') {
      await seatedEvent(true);
      const view = await plan();
      res.setHeader('Cache-Control', 'public, s-maxage=5, stale-while-revalidate=10');
      res.status(200).json(view);
      return;
    }

    const account = await verifyAccount(typeof body.idToken === 'string' ? body.idToken : '', 'Please sign in to choose your seats.');
    if (body.action === 'preview') {
      const event = await seatedEvent(false);
      if (!hasPermission(account, 'events') && event.organizerId !== account.uid) throw new HttpError('Unknown event.', 404);
      res.status(200).json(await plan());
      return;
    }

    const secretKey = process.env.STRIPE_SECRET_KEY || '';
    const expire = (id: string) => expireStripeSession(secretKey, id);
    if (body.action === 'release') {
      const keep = await closeOldCheckouts(sa, eventId, account.uid, expire);
      await releaseHolds(sa, eventId, account.uid, keep);
      res.status(200).json({ released: true });
      return;
    }
    if (body.action !== 'hold') throw new HttpError('Unknown action.');

    const event = await seatedEvent(true);
    const tier = typeof body.tier === 'string' ? body.tier : '';
    if (!eventTiers({ ...event, id: eventId }).some((t) => t.id === tier)) throw new HttpError('That ticket type isn’t sold for this event.');
    const quantity = Number(body.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) throw new HttpError('Invalid ticket quantity.');
    const options: any[] = Array.isArray(event.ticketOptions) ? event.ticketOptions : [];
    const keep = await closeOldCheckouts(sa, eventId, account.uid, expire);
    const assigned = await takeSeats(sa, eventId, {
      id: `hold-${account.uid}`, status: 'held', tier, quantity, seats: seatIds(body.seats),
      groupSize: Number(options.find((o) => o?.id === tier)?.groupSize) || 1, uid: account.uid, minutes: HOLD_MINUTES, keep,
    });
    if (!assigned) {
      // This package has no numbered places: nothing to keep.
      res.status(200).json({ seats: [], label: '', expiresAt: '' });
      return;
    }
    res.status(200).json({ seats: assigned.seats, label: assigned.label, minutes: HOLD_MINUTES, expiresAt: new Date(Date.now() + HOLD_MINUTES * 60000).toISOString() });
  } catch (err: any) {
    const status = Number(err?.status) || 0;
    if (!status) console.error('seats failed:', err?.message || err);
    res.status(status || 502).json({ error: status ? err.message : 'Seats can’t be shown right now. Please try again.' });
  }
}
