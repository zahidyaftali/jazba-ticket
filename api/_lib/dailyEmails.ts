// The once-a-day emails (api/cron-daily.ts): a reminder the day before an
// event to everyone holding a ticket, and a request for a review the day
// after. Each person gets each email once per event: it is claimed in the
// database (mailLog) before it is sent, so running the job twice is harmless.
import type { ServiceAccount } from './firebaseAuthUsers.js';
import { createDocuments, deleteDocument, queryDocuments, type DocData } from './firestoreAdmin.js';
import { daysUntil, placeTimeZone } from './eventDay.js';
import { hashed } from './guard.js';
import { isGuestUid } from './guest.js';
import { ADMIN_INBOX, SITE, layout, para, row } from './organizerEmails.js';
import type { PublicEvent } from './publicEvents.js';
import { escapeHtml, isValidEmail, type SendEmailInput } from './sendEmail.js';
import { ticketUrl } from './ticketLink.js';
import { readPrefs, type UserPrefs } from './userPrefs.js';

export interface Holder {
  email: string;
  name: string;
  /** What they hold, e.g. "2 × Gold (VIP)". */
  tickets: string[];
  /** Orders bought here; empty for someone who was only sent a ticket. */
  orders: { id: string; userId: string }[];
  /** Tickets a friend sent them. */
  passes: string[];
}

/** Who holds a valid ticket, one entry per email address. */
export function holdersOf(bookings: DocData[], passes: DocData[]): Holder[] {
  const byEmail = new Map<string, Holder>();
  const holder = (email: string, name: string) => {
    const key = email.trim().toLowerCase();
    if (!isValidEmail(key)) return null;
    if (!byEmail.has(key)) byEmail.set(key, { email: key, name, tickets: [], orders: [], passes: [] });
    return byEmail.get(key)!;
  };
  for (const b of bookings) {
    if (b.bookingStatus === 'cancelled' || (b.paymentStatus !== 'paid' && b.paymentMethod !== 'complimentary')) continue;
    const mine = passes.filter((p) => p.bookingId === b.id && p.status !== 'cancelled');
    const all = passes.some((p) => p.bookingId === b.id);
    const kind = String(b.tierName || b.ticketType || 'ticket');
    const own = all ? mine.filter((p) => !p.transferredTo).length : Math.max(1, Number(b.quantity) || 1);
    if (own > 0) {
      const h = holder(String(b.billingEmail || ''), String(b.billingName || ''));
      h?.tickets.push(`${own} × ${kind}`);
      h?.orders.push({ id: b.id, userId: String(b.userId || '') });
    }
    for (const p of mine) {
      if (!p.transferredTo) continue;
      const h = holder(String(p.holderEmail || ''), String(p.holderName || ''));
      h?.tickets.push(`1 × ${kind}`);
      h?.passes.push(p.id);
    }
  }
  return [...byEmail.values()];
}

/** Someone with an account who turned these off. */
function turnedOff(h: Holder, prefs: Map<string, UserPrefs>, key: keyof UserPrefs): boolean {
  return h.orders.some((o) => prefs.get(o.userId)?.[key] === false);
}

const hello = (name: string) => para(`Hi ${name.trim().split(/\s+/)[0] || 'there'},`);
const linksFor = (sa: ServiceAccount, h: Holder) =>
  [...h.orders.map((o) => o.id), ...h.passes]
    .slice(0, 10)
    .map((id) => `<p style="font-size:14px;margin:0 0 8px"><a href="${escapeHtml(ticketUrl(sa, id))}" style="color:#000;font-weight:700">Open ticket ${escapeHtml(id)}</a></p>`)
    .join('');

export function reminderEmail(sa: ServiceAccount, ev: PublicEvent, h: Holder): SendEmailInput {
  const place = ev.place;
  const known = ev.time && !/announced|tba/i.test(ev.time);
  return {
    to: h.email,
    subject: `Tomorrow: ${ev.title}`,
    replyTo: ADMIN_INBOX,
    html: layout(
      `See you tomorrow at ${ev.title}`,
      hello(h.name) +
        para('Your event is tomorrow. Here is everything you need.') +
        `<table style="border-collapse:collapse;width:100%;margin-bottom:12px">${[
          row('Date', ev.dateText),
          row('Time', known ? ev.time : 'See the event page for the latest times'),
          row('Venue', place),
          row('Your tickets', h.tickets.join('\n')),
        ].join('')}</table>` +
        para('Have the QR code ready on your phone, or printed, when you reach the door:') +
        linksFor(sa, h) +
        (place ? `<p style="font-size:14px;margin:14px 0 0"><a href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(place)}" style="color:#000">Get directions</a></p>` : ''),
      { label: 'Event page', href: `${SITE}/events/${encodeURIComponent(ev.slug)}` },
      h.orders.some((o) => o.userId && !isGuestUid(o.userId)) ? 'You can turn reminders off in your account under Settings.' : 'You get this one reminder because you hold a ticket.',
    ),
  };
}

export function reviewEmail(sa: ServiceAccount, ev: PublicEvent, h: Holder): SendEmailInput {
  return {
    to: h.email,
    subject: `How was ${ev.title}?`,
    replyTo: ADMIN_INBOX,
    html: layout(
      `How was ${ev.title}?`,
      hello(h.name) + para('Thank you for coming. Would you give the event a star rating? It takes a few seconds and helps other people choose.'),
      { label: 'Rate the event', href: `${ticketUrl(sa, h.orders[0].id)}#review` },
      'You get this once because you bought a ticket. Account holders can turn these off under Settings.',
    ),
  };
}

export interface DailyResult {
  reminders: number;
  reviews: number;
  failed: number;
  /** Ran out of time: the rest goes out on the next run. */
  unfinished: boolean;
}

export async function sendDailyEmails(
  sa: ServiceAccount,
  events: PublicEvent[],
  send: (m: SendEmailInput) => Promise<void>,
  opts: { now?: Date; deadline?: number } = {},
): Promise<DailyResult> {
  const now = opts.now || new Date();
  const deadline = opts.deadline || Infinity;
  const out: DailyResult = { reminders: 0, reviews: 0, failed: 0, unfinished: false };
  const jobs: { path: string; kind: 'reminders' | 'reviews'; mail: SendEmailInput }[] = [];
  for (const ev of events) {
    const zone = placeTimeZone(ev.place);
    const starts = daysUntil(ev.firstDay, zone, now) === 1;
    const ended = daysUntil(ev.lastDay, zone, now) === -1;
    if (!starts && !ended) continue;
    const [bookings, passes] = await Promise.all([
      queryDocuments(sa, 'bookings', [{ field: 'eventId', op: 'EQUAL', value: ev.id }]),
      queryDocuments(sa, 'tickets', [{ field: 'eventId', op: 'EQUAL', value: ev.id }]),
    ]);
    const holders = holdersOf(bookings, passes);
    const uids = [...new Set(holders.flatMap((h) => h.orders.map((o) => o.userId)))].filter((u) => u && !isGuestUid(u));
    const prefs = new Map((await Promise.all(uids.map(async (uid) => [uid, await readPrefs(sa, uid)] as const))));
    for (const h of holders) {
      if (starts && !turnedOff(h, prefs, 'eventReminders')) {
        jobs.push({ path: `mailLog/remind-${ev.id}-${hashed(h.email)}`, kind: 'reminders', mail: reminderEmail(sa, ev, h) });
      }
      if (ended && h.orders.length && !turnedOff(h, prefs, 'reviewRequests')) {
        jobs.push({ path: `mailLog/review-${ev.id}-${hashed(h.email)}`, kind: 'reviews', mail: reviewEmail(sa, ev, h) });
      }
    }
  }
  // A few at a time: the mailbox refuses many connections at once.
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      if (Date.now() > deadline) {
        out.unfinished = true;
        return;
      }
      const job = jobs[next++];
      try {
        if ((await createDocuments(sa, [{ path: job.path, data: { kind: job.kind, at: new Date().toISOString() } }])) === 'exists') continue;
      } catch {
        out.failed++;
        continue;
      }
      try {
        await send(job.mail);
        out[job.kind]++;
      } catch (err: any) {
        out.failed++;
        console.error(`Daily email ${job.path} failed:`, err?.message || err);
        await deleteDocument(sa, job.path).catch(() => undefined);
      }
    }
  };
  await Promise.all(Array.from({ length: 3 }, worker));
  return out;
}
