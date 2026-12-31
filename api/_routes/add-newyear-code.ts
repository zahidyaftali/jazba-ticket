// POST /api/portal?route=add-newyear-code   (temporary, removed after one use)
// Public and takes no input. Adds NEWYEAR27 to the three Mehak Ali events as
// ordinary event codes, the documents Admin → Events → Promo codes makes, so
// the code can be changed there instead of being built into the site. All or
// nothing, and does nothing when they are there already.
import { serviceAccountFromEnv } from '../_lib/firebaseAuthUsers.js';
import { createDocuments } from '../_lib/firestoreAdmin.js';
import { eventPromoPath } from '../_lib/promoCodes.js';

const CODE = 'NEWYEAR27';
const EVENTS = ['karachi', 'islamabad', 'lahore'].map((city) => `shaam-e-jazba-mehak-ali-${city}-2027`);

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  try {
    const now = new Date().toISOString();
    const result = await createDocuments(serviceAccountFromEnv(process.env), EVENTS.map((eventId) => ({
      path: eventPromoPath(eventId, CODE),
      data: {
        code: CODE,
        eventId,
        eventIds: [eventId],
        organizerId: 'admin',
        off: { type: 'percent', value: 30 },
        offByTier: null,
        maxUses: 0,
        uses: 0,
        startsAt: '',
        // Tuesday 5 January 2027, 11:59 PM in Pakistan
        endsAt: new Date('2027-01-05T23:59:00+05:00').toISOString(),
        label: 'New Year offer',
        active: true,
        createdAt: now,
        updatedAt: now,
        updatedBy: 'Jazba Tickets',
      },
    })));
    res.status(200).json({ ok: true, result });
  } catch (err: any) {
    console.error('add-newyear-code failed:', err?.message || err);
    res.status(502).json({ error: 'Could not add the code.' });
  }
}
