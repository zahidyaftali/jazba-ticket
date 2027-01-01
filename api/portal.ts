// Vercel serverless function behind the admin and organiser portal routes.
// Vercel's Hobby plan allows 12 functions per deployment, so these routes share
// one: vercel.json rewrites /api/admin-media, /api/organizer-portal, … here
// with ?route=<name>, and the URLs the browser uses stay the same. Each
// route's own code lives in api/_routes/ (folders starting with _ aren't
// turned into functions).
import adminAnnounce from './_routes/admin-announce.js';
import unsubscribe from './_routes/unsubscribe.js';
import adminArtistDrafts from './_routes/admin-artist-drafts.js';
import adminMedia from './_routes/admin-media.js';
import adminOrders from './_routes/admin-orders.js';
import adminPayments from './_routes/admin-payments.js';
import adminPromos from './_routes/admin-promos.js';
import adminSeating from './_routes/admin-seating.js';
import adminSecurityRules from './_routes/admin-security-rules.js';
import adminUsers from './_routes/admin-users.js';
import availability from './_routes/availability.js';
import myTicket from './_routes/my-ticket.js';
import organizerTools from './_routes/organizer-tools.js';
import promoCheck from './_routes/promo-check.js';
import doorStaff from './_routes/door-staff.js';
import door from './_routes/door.js';
import track from './_routes/track.js';
import freeOrder from './_routes/free-order.js';
import organizerNotify from './_routes/organizer-notify.js';
import organizerPortal from './_routes/organizer-portal.js';
import seats from './_routes/seats.js';
import syncCodeEvents from './_routes/sync-code-events.js';
import clientError from './_routes/client-error.js';
import guestSession from './_routes/guest-session.js';
import mySettings from './_routes/my-settings.js';
import reviews from './_routes/reviews.js';
import siteConfig from './_routes/site-config.js';
import sitemap from './_routes/sitemap.js';
import ticket from './_routes/ticket.js';

const ROUTES: Record<string, (req: any, res: any) => Promise<void>> = {
  'admin-announce': adminAnnounce,
  unsubscribe,
  'admin-artist-drafts': adminArtistDrafts,
  'admin-media': adminMedia,
  'admin-orders': adminOrders,
  'admin-payments': adminPayments,
  'admin-promos': adminPromos,
  'admin-seating': adminSeating,
  'admin-security-rules': adminSecurityRules,
  'admin-users': adminUsers,
  availability,
  'my-ticket': myTicket,
  'organizer-tools': organizerTools,
  'promo-check': promoCheck,
  'door-staff': doorStaff,
  door,
  track,
  'free-order': freeOrder,
  'organizer-notify': organizerNotify,
  'organizer-portal': organizerPortal,
  seats,
  'sync-code-events': syncCodeEvents,
  'client-error': clientError,
  'guest-session': guestSession,
  'my-settings': mySettings,
  reviews,
  'site-config': siteConfig,
  sitemap,
  ticket,
};

/** The route name from ?route=, or else from the request path (/api/<name>). */
function routeOf(req: any): string {
  const q = req.query?.route;
  if (typeof q === 'string' && q) return q;
  const path = String(req.url || '').split('?')[0];
  return path.replace(/^\/api\//, '').replace(/\/+$/, '');
}

export default async function handler(req: any, res: any) {
  const route = ROUTES[routeOf(req)];
  if (!route) {
    res.status(404).json({ error: 'Not found' });
    return;
  }
  await route(req, res);
}
