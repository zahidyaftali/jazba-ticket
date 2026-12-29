// POST /api/admin-seating  { idToken, action, eventId, ... }
// The seating layout of an event and who has which place, for the team.
// Managers need "events" to change a layout and "tickets" to give out seats.
// An organiser may read and change the layout of their own events (get and
// save); seats kept for a payment are the team's to release.
//   get      { map, enabled, revision, orders }
//   save     { map, enabled, revision }  refused if someone saved it meanwhile
//   release  { orderId }                 an Easypaisa or checkout hold only
//   assign   { orderId, tier, quantity, seats?, ref? }  seats for a ticket
//            issued by hand; ref = the Easypaisa reference they were kept for
//   sync     { orderId }                 after an order was cancelled,
//            deleted or brought back
import { HttpError, hasPermission, verifyAccount } from '../_lib/adminAuth.js';
import { serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';
import { logActivity } from '../_lib/activityLog.js';
import { getDocument } from '../_lib/firestoreAdmin.js';
import { EMPTY_MAP } from '../_lib/seatMap.js';
import { loadSeating, releaseSeats, saveSeating, syncOrderSeats, takeSeats } from '../_lib/seating.js';
import { seatIds } from '../_lib/stripePayment.js';

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const account = await verifyAccount(typeof body.idToken === 'string' ? body.idToken : '', 'Please sign in to the admin portal again.');
    const events = hasPermission(account, 'events');
    const tickets = hasPermission(account, 'tickets');
    const action = String(body.action || '');
    const asOrganizer = account.isOrganizer && (action === 'get' || action === 'save');
    if (!asOrganizer && !(action === 'save' ? events : action === 'get' || action === 'sync' ? events || tickets : tickets || (action === 'release' && events))) {
      throw new HttpError('Your account doesn’t have access to that.', 403);
    }
    const sa = serviceAccountFromEnv(process.env);
    if (!sa && !process.env.FIRESTORE_EMULATOR_HOST) throw new HttpError('FIREBASE_SERVICE_ACCOUNT is not set on the server.', 500);
    const eventId = String(body.eventId || '');
    if (!ID_RE.test(eventId) || eventId.startsWith('wp-')) throw new HttpError('Seating layouts are for events made on this site.', 404);
    const own = asOrganizer ? await getDocument(sa, `events/${eventId}`) : null;
    if (asOrganizer) {
      if (!own || own.organizerId !== account.uid) throw new HttpError('That isn’t one of your events.', 403);
      if (action === 'save' && (own.status === 'cancelled' || own.status === 'completed')) throw new HttpError(`This event is ${own.status}, so its seating can’t be changed.`, 409);
    }
    const orderId = String(body.orderId || '');
    if (action !== 'get' && action !== 'save' && !ID_RE.test(orderId)) throw new HttpError('Unknown order.');

    const state = async () => {
      const [event, seating] = await Promise.all([getDocument(sa, `events/${eventId}`), loadSeating(sa, eventId)]);
      const now = Date.now();
      return {
        saved: !!event,
        enabled: event?.seating === true,
        map: seating?.map || EMPTY_MAP,
        revision: seating?.revision || 0,
        orders: (seating?.orders || []).filter((o) => o.s === 'sold' || !o.exp || o.exp > now).map(({ uid: _u, sid: _s, ...o }) => o),
      };
    };

    if (action === 'get') {
      res.status(200).json(await state());
    } else if (action === 'save') {
      await saveSeating(sa, eventId, body.map, Math.floor(Number(body.revision) || 0), body.enabled === true, account.email);
      if (own) {
        const on = body.enabled === true;
        await logActivity(sa, {
          by: account.email || account.uid,
          byUid: account.uid,
          actor: 'organizer',
          action: 'event.seating',
          summary: `${on === (own.seating === true) ? 'Changed the seating map' : on ? 'Turned seat selection on' : 'Turned seat selection off'} for “${String(own.title || 'Event')}”`,
          eventId,
          organizerId: account.uid,
        });
      }
      res.status(200).json(await state());
    } else if (action === 'release') {
      const seating = await loadSeating(sa, eventId);
      const order = seating?.orders.find((o) => o.id === orderId);
      if (order?.s === 'sold') throw new HttpError('Those seats belong to an order. Cancel the order to free them.', 409);
      if (order?.sid) throw new HttpError('This buyer is on the card payment page. Their seats free up by themselves if they don’t pay.', 409);
      if (order) await releaseSeats(sa, eventId, orderId);
      res.status(200).json(await state());
    } else if (action === 'assign') {
      const event = await getDocument(sa, `events/${eventId}`);
      if (!event || event.seating !== true) throw new HttpError('This event has no seat selection.', 404);
      if (await getDocument(sa, `bookings/${orderId}`)) throw new HttpError('Please try again.', 409);
      const tier = String(body.tier || '');
      const quantity = Math.floor(Number(body.quantity));
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) throw new HttpError('Quantity must be between 1 and 100.');
      const options: any[] = Array.isArray(event.ticketOptions) ? event.ticketOptions : [];
      const ref = String(body.ref || '').trim().toUpperCase();
      let seats = seatIds(body.seats);
      if (ref && !seats.length) {
        const kept = (await loadSeating(sa, eventId))?.orders.find((o) => o.id === ref && o.s === 'pending');
        if (!kept) throw new HttpError(`No seats are being kept for ${ref}. Choose seats for this buyer instead.`, 404);
        if (kept.tier && kept.tier !== tier) throw new HttpError(`${ref} was for a different ticket package.`, 409);
        seats = kept.seats;
      }
      const assigned = await takeSeats(sa, eventId, {
        id: orderId, status: 'sold', tier, quantity, groupSize: Number(options.find((o) => o?.id === tier)?.groupSize) || 1,
        ...(seats.length ? { seats } : {}), name: String(body.name || ''), allowTeamHolds: seats.length > 0, replaces: ref ? [ref] : [],
      });
      res.status(200).json({ assigned });
    } else if (action === 'sync') {
      await syncOrderSeats(sa, eventId, orderId);
      res.status(200).json({ synced: true });
    } else {
      throw new HttpError('Unknown action.');
    }
  } catch (err: any) {
    const status = Number(err?.status) || 0;
    if (!status) console.error('admin-seating failed:', err?.message || err);
    const changed = err?.message === 'changed' || err?.message === 'exists';
    res.status(status || 502).json({ error: changed ? 'Someone else changed this at the same moment. Please try again.' : status ? err.message : 'Something went wrong. Please try again.' });
  }
}
