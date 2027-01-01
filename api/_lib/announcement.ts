// One email about Shaam-e-Jazba: Mehak Ali Live to everyone who has bought a
// ticket on the site, signed up to the newsletter, follows the shows'
// organiser or has an account on the site, sent by a full admin from Admin → Marketing. Each
// address gets it once: it is claimed in the database (mailLog) before it is
// sent, like the daily emails. Left out: people who unsubscribed or turned
// off event news in their settings, cancelled orders, free and complimentary
// tickets, and anyone who already has a ticket to one of these shows.
import { MEHAK_ALI_EVENTS } from './codeEvents.js';
import { daysUntil, eventFirstDay, eventPlace, placeTimeZone } from './eventDay.js';
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { commitWrites, createDocuments, deleteDocument, getDocument, queryDocuments, type DocData } from './firestoreAdmin.js';
import { hashed } from './guard.js';
import { ADMIN_INBOX, SITE, layout, para } from './organizerEmails.js';
import { escapeHtml, isValidEmail, type SendEmailInput } from './sendEmail.js';
import { readSiteOffer } from './siteOffer.js';
import { ticketKey, ticketKeyMatches } from './ticketLink.js';

const CAMPAIGN = 'mehak-ali-2027-01';
/** Ticket emails use the same mailbox: never fill its daily allowance. */
export const DAILY_LIMIT = 200;

/** Why someone is on the list. In more than one group: the first of these. */
export type Source = 'buyer' | 'newsletter' | 'follower' | 'account';
export interface Recipient { email: string; name: string; source: Source }

// ── Newsletter sign-ups ────────────────────────────────────────────────────
// Saved when someone signs up in the footer; older ones, which only arrived
// by email, are pasted in by an admin. An unsubscribe always wins over these.

/** Every address in a pasted text, once each. */
export function addressesIn(text: string): string[] {
  const found = text.slice(0, 300_000).split(/[\s,;:<>"'()[\]|]+/).map((w) => w.replace(/^[.–—-]+|[.–—-]+$/g, '').toLowerCase());
  return [...new Set(found.filter((w) => w.includes('@') && isValidEmail(w) && w !== ADMIN_INBOX))].slice(0, 5000);
}

export async function saveSubscribers(sa: ServiceAccount, emails: string[], from: 'footer' | 'admin'): Promise<void> {
  const at = new Date().toISOString();
  for (let i = 0; i < emails.length; i += 200) {
    await commitWrites(sa, emails.slice(i, i + 200).map((email) => ({ set: { path: `newsletter/${hashed(email)}`, data: { email, from, at } } })));
  }
}

// ── Unsubscribing ──────────────────────────────────────────────────────────
// The link carries a hash of the address and a key only the server can make.
const optOutPath = (hash: string) => `mailOptOuts/${hash}`;

export function unsubscribeUrl(sa: ServiceAccount, email: string): string {
  const hash = hashed(email.trim().toLowerCase());
  return `${SITE}/api/unsubscribe?u=${hash}&k=${ticketKey(sa, `unsubscribe:${hash}`)}`;
}

export function unsubscribeLinkValid(sa: ServiceAccount, hash: unknown, key: unknown): hash is string {
  return typeof hash === 'string' && /^[0-9a-f]{16}$/.test(hash) && ticketKeyMatches(sa, `unsubscribe:${hash}`, key);
}

export async function optOut(sa: ServiceAccount, hash: string): Promise<void> {
  await createDocuments(sa, [{ path: optOutPath(hash), data: { at: new Date().toISOString() } }]);
}

// ── Who gets it ────────────────────────────────────────────────────────────

/** Buyers, and the addresses that must be left out whatever group they're in. */
export function buyersOf(bookings: DocData[], turnedOff: Set<string>): { buyers: Recipient[]; skip: Set<string> } {
  const shows = new Set(MEHAK_ALI_EVENTS.map((e) => e.id));
  const skip = new Set<string>();
  const buyers = new Map<string, Recipient>();
  for (const b of bookings) {
    const email = String(b.billingEmail || '').trim().toLowerCase();
    if (!isValidEmail(email) || b.bookingStatus === 'cancelled') continue;
    if (shows.has(String(b.eventId)) || turnedOff.has(String(b.userId || ''))) skip.add(email);
    if (b.paymentStatus !== 'paid' || b.paymentMethod === 'free' || b.paymentMethod === 'complimentary') continue;
    if (!buyers.has(email)) buyers.set(email, { email, name: String(b.billingName || ''), source: 'buyer' });
  }
  return { buyers: [...buyers.values()], skip };
}

/** People who follow the organiser of these shows and kept its emails on. */
async function followersOf(sa: ServiceAccount, accounts: (Recipient & { uid: string })[]): Promise<Recipient[]> {
  const events = await Promise.all(MEHAK_ALI_EVENTS.map((e) => getDocument(sa, `events/${e.id}`)));
  const organizers = [...new Set(events.map((e) => String(e?.organizerId || '')).filter(Boolean))];
  const follows = await queryDocuments(sa, 'follows', [
    { field: 'targetType', op: 'EQUAL', value: 'organizer' },
    { field: 'targetId', op: 'IN', value: organizers },
  ]);
  const uids = new Set(follows.map((f) => String(f.followerId || '')));
  return accounts.filter((a) => uids.has(a.uid)).map((a) => ({ ...a, source: 'follower' }));
}

export interface Audience { total: number; sent: number; left: Recipient[]; today: number; groups: Record<Source, number> }

export async function audience(sa: ServiceAccount, now = new Date()): Promise<Audience> {
  const [bookings, prefs, optOuts, log, subscribers, users] = await Promise.all([
    queryDocuments(sa, 'bookings', [{ field: 'paymentStatus', op: 'IN', value: ['paid'] }]),
    queryDocuments(sa, 'userPrefs', [{ field: 'followedEvents', op: 'EQUAL', value: false }]),
    queryDocuments(sa, 'mailOptOuts', []),
    queryDocuments(sa, 'mailLog', [{ field: 'campaign', op: 'EQUAL', value: CAMPAIGN }]),
    queryDocuments(sa, 'newsletter', []),
    queryDocuments(sa, 'users', []),
  ]);
  const out = new Set(optOuts.map((d) => d.id));
  const done = new Set(log.map((d) => d.id));
  const turnedOff = new Set(prefs.map((p) => p.id));
  const { buyers, skip } = buyersOf(bookings, turnedOff);
  // Everyone with an account, unless it's suspended or has event news off.
  const accounts = users
    .filter((u) => u.status !== 'suspended' && !turnedOff.has(u.id))
    .map((u) => ({ uid: u.id, email: String(u.email || '').trim().toLowerCase(), name: String(u.name || ''), source: 'account' as const }));
  const people = new Map<string, Recipient>();
  for (const r of [
    ...buyers,
    ...subscribers.map((s): Recipient => ({ email: String(s.email || ''), name: '', source: 'newsletter' })),
    ...(await followersOf(sa, accounts)),
    ...accounts,
  ]) {
    if (isValidEmail(r.email) && !people.has(r.email) && !skip.has(r.email) && !out.has(hashed(r.email))) people.set(r.email, r);
  }
  const all = [...people.values()];
  const count = (s: Source) => all.filter((r) => r.source === s).length;
  const dayAgo = new Date(now.getTime() - 86400000).toISOString();
  return {
    total: all.length,
    sent: log.length,
    left: all.filter((r) => !done.has(logId(r.email))),
    today: log.filter((d) => String(d.at) > dayAgo).length,
    groups: { buyer: count('buyer'), newsletter: count('newsletter'), follower: count('follower'), account: count('account') },
  };
}

const logId = (email: string) => `announce-${CAMPAIGN}-${hashed(email)}`;

// ── The email ──────────────────────────────────────────────────────────────

/** The shows still to come, and the discount code while it runs. */
export async function readCampaign(sa: ServiceAccount, now = new Date()) {
  const shows = MEHAK_ALI_EVENTS.filter((e) => daysUntil(eventFirstDay(e as any), placeTimeZone(eventPlace(e as any)), now) > 0);
  const offer = await readSiteOffer(sa).catch(() => null);
  const offers = shows.map((e) => offer?.events.find((o) => o.eventId === e.id));
  const first = offers[0];
  // Only an offer that is the same on every show can be stated once.
  const same = first?.off?.type === 'percent' && offers.every((o) => o?.off?.type === 'percent' && o.off.value === first.off!.value && o.endsAt === first.endsAt);
  return { shows, offer: same ? { code: offer!.code, percent: first!.off!.value, endsAt: first!.endsAt } : null };
}
type Campaign = Awaited<ReturnType<typeof readCampaign>>;

const OPENING: Record<Source, string> = {
  buyer: 'You have bought tickets with us before, so we wanted you to know about our next shows.',
  newsletter: 'You asked to hear about new shows first, so here are our next ones.',
  follower: 'You follow Jazba Entertainment, so we wanted you to know about our next shows.',
  account: 'You have an account with Jazba Tickets, so we wanted you to know about our next shows.',
};
const REASON: Record<Source, string> = {
  buyer: 'you bought a ticket on Jazba Tickets',
  newsletter: 'you signed up to the Jazba Tickets newsletter',
  follower: 'you follow Jazba Entertainment on Jazba Tickets',
  account: 'you have an account on Jazba Tickets',
};

export function announcementEmail(sa: ServiceAccount, to: Recipient, { shows, offer }: Campaign): SendEmailInput {
  const stop = unsubscribeUrl(sa, to.email);
  const ends = offer?.endsAt
    ? `${new Date(offer.endsAt).toLocaleString('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true })} (Pakistan time)`
    : '';
  const showRows = shows
    .map((e) => {
      const place = e.location.split(',').map((p) => p.trim());
      return `<div style="border:1px solid #e4e4e4;padding:14px 16px;margin:0 0 10px">
        <p style="font-size:16px;font-weight:bold;margin:0 0 4px">${escapeHtml(place[place.length - 1])}</p>
        <p style="font-size:14px;line-height:1.55;margin:0 0 12px;color:#333">Saturday ${escapeHtml(e.fullDate || '')}, 7:30 PM<br/>Doors open 6:45 PM<br/>${escapeHtml(place.slice(0, -1).join(', '))}</p>
        <a href="${SITE}/events/${encodeURIComponent(e.slug || e.id)}" style="background:#ffed00;color:#000;text-decoration:none;font-weight:bold;font-size:14px;padding:10px 16px;display:inline-block">Get tickets</a>
      </div>`;
    })
    .join('');
  return {
    to: to.email,
    subject: offer ? `Mehak Ali live this January: ${offer.percent}% off tickets` : 'Mehak Ali live this January',
    replyTo: ADMIN_INBOX,
    headers: { 'List-Unsubscribe': `<${stop}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    html: layout(
      'Shaam-e-Jazba: Mehak Ali Live',
      `<img src="${SITE}/images/events/shaam-e-jazba-poster.jpg" width="526" alt="Shaam-e-Jazba: Mehak Ali Live" style="display:block;width:100%;height:auto;margin:0 0 18px"/>` +
        para(`Hi ${to.name.trim().split(/\s+/)[0] || 'there'},`) +
        para(OPENING[to.source] + ' Mehak Ali, the voice of Lahore Terey Tay, Kameez Teri Kaali and Baandi, is performing live for an evening of Sufi, folk and film songs.') +
        (offer
          ? `<div style="background:#000;color:#fff;padding:14px 16px;margin:0 0 14px;font-size:14px;line-height:1.55"><strong style="color:#ffed00;font-size:16px">${offer.percent}% off every package</strong><br/>Use code <strong>${escapeHtml(offer.code)}</strong> at checkout${ends ? `. Ends ${escapeHtml(ends)}` : ''}.</div>`
          : '') +
        showRows +
        para('Tickets start from PKR 2,350. Groups of 4 start from PKR 8,200.'),
      undefined,
      `You get this because ${REASON[to.source]}. <a href="${escapeHtml(stop)}" style="color:#666">Unsubscribe from event news</a>`,
    ),
  };
}

// ── Sending ────────────────────────────────────────────────────────────────

/** Sends to the next `max` people who haven't had it. Stops early when the
 *  mailbox starts refusing, at the daily limit, or at the deadline. */
export async function sendAnnouncement(
  sa: ServiceAccount,
  send: (m: SendEmailInput) => Promise<void>,
  opts: { now?: Date; deadline?: number; max?: number } = {},
): Promise<{ sent: number; failed: number; left: number; limited: boolean }> {
  const now = opts.now || new Date();
  const campaign = await readCampaign(sa, now);
  const who = await audience(sa, now);
  const out = { sent: 0, failed: 0, left: who.left.length, limited: false };
  if (!campaign.shows.length) return { ...out, left: 0 };
  const room = Math.max(0, DAILY_LIMIT - who.today);
  const batch = who.left.slice(0, Math.min(opts.max ?? 20, room));
  for (const r of batch) {
    if (out.failed >= 3 || Date.now() > (opts.deadline || Infinity)) break;
    const path = `mailLog/${logId(r.email)}`;
    if (await getDocument(sa, optOutPath(hashed(r.email)))) continue;
    if ((await createDocuments(sa, [{ path, data: { kind: 'announcement', campaign: CAMPAIGN, at: now.toISOString() } }])) === 'exists') continue;
    try {
      await send(announcementEmail(sa, r, campaign));
      out.sent++;
    } catch (err: any) {
      out.failed++;
      console.error(`Announcement ${path} failed:`, err?.message || err);
      await deleteDocument(sa, path).catch(() => undefined);
    }
  }
  out.left = Math.max(0, out.left - out.sent);
  out.limited = out.left > 0 && room - out.sent <= 0;
  return out;
}
