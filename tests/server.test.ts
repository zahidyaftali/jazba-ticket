// Dates, reminders, search engine data, settings, limits.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createVerify, createPublicKey } from 'node:crypto';
import { descriptionText } from '../api/_lib/descriptionText';
import { faultKey } from '../api/_lib/alerts';
import { sendDailyEmails } from '../api/_lib/dailyEmails';
import { clockTime, daysUntil, parseDay } from '../api/_lib/eventDay';
import { eventJsonLd, jsonLdText } from '../api/_lib/eventSchema';
import { limitRequests, overLimit } from '../api/_lib/guard';
import { guestCustomToken } from '../api/_lib/guest';
import { linesFromMetadata, linesToMetadata, readLines } from '../api/_lib/orderLines';
import { toPublicEvents } from '../api/_lib/publicEvents';
import { cleanConfig, withDefaults } from '../api/_lib/siteConfig';
import { readSiteOffer } from '../api/_lib/siteOffer';
import { googleWalletUrl } from '../api/_lib/wallet';
import { PROMO_CODES as SERVER_CODES, SALES as SERVER_SALES, computeTotalUsd, promoRate } from '../api/_lib/stripePayment';
import { CODE_EVENTS, MEHAK_ALI_EVENTS } from '../api/_lib/codeEvents';
import syncCodeEvents from '../api/_routes/sync-code-events';
import { eventSchedule } from '../src/eventDates';
import { SALES, computeOrderTotals, promoRate as siteRate } from '../src/types';
import { docs, list, put, sa, startFakes } from './fakes';

let stop = () => {};
before(async () => void (stop = await startFakes()));
after(() => stop());
beforeEach(() => docs.clear());

test('dates', () => {
  assert.equal(parseDay('16 January 2027'), '2027-01-16');
  assert.equal(parseDay('Sat 5 Feb 2027'), '2027-02-05');
  assert.equal(parseDay('TBA', '2 Mar 2027'), '2027-03-02');
  assert.equal(parseDay('Date TBA'), '');
  assert.equal(clockTime('Doors 7:30 PM'), '19:30');
  assert.equal(clockTime('Time to be announced'), '');
  // 22:00 in London on the 14th is already the 15th in Karachi.
  const now = new Date('2027-01-14T22:00:00Z');
  assert.equal(daysUntil('2027-01-16', 'Asia/Karachi', now), 1);
  assert.equal(daysUntil('2027-01-16', 'Europe/London', now), 2);
  assert.ok(Number.isNaN(daysUntil('', 'Europe/London', now)));
});

const EV: any = { id: 'ev1', slug: 'test-night', title: 'Test Night', image: '', firstDay: '2027-01-16', lastDay: '2027-01-16', place: 'Hall, Karachi', time: '19:00', dateText: '16 January 2027', organizerId: '', linkOnly: false };
const booking = (id: string, over: any = {}) => put(`bookings/${id}`, { eventId: 'ev1', paymentStatus: 'paid', bookingStatus: 'active', billingEmail: `${id}@example.com`, billingName: 'Ayesha Khan', quantity: 2, tierName: 'Silver', userId: `u-${id}`, ...over });

test('reminders: once each, to valid ticket holders only', async () => {
  booking('a');
  booking('b', { bookingStatus: 'cancelled' });
  booking('c', { paymentStatus: 'pending' });
  booking('d');
  booking('e', { billingEmail: 'a@example.com', quantity: 1 });
  put('userPrefs/u-d', { eventReminders: false });
  put('tickets/a-T1', { bookingId: 'a', eventId: 'ev1', status: 'cancelled' });
  put('tickets/a-T1-X', { bookingId: 'a', eventId: 'ev1', status: 'active', transferredTo: 'f@example.com', holderEmail: 'f@example.com', holderName: 'Fatima' });
  put('tickets/a-T2', { bookingId: 'a', eventId: 'ev1', status: 'active' });
  const sent: any[] = [];
  const run = (now: string) => sendDailyEmails(sa, [EV], async (m) => void sent.push(m), { now: new Date(now) });
  await run('2027-01-14T07:00:00Z');
  assert.equal(sent.length, 0);
  await run('2027-01-15T07:00:00Z');
  assert.deepEqual(sent.map((m) => m.to).sort(), ['a@example.com', 'f@example.com']);
  assert.match(sent.find((m) => m.to === 'a@example.com').html, /1 × Silver<br\/>1 × Silver/);
  await run('2027-01-15T08:00:00Z');
  assert.equal(sent.length, 2);
  await run('2027-01-17T07:00:00Z'); // reviews: buyers, not friends
  assert.deepEqual(sent.slice(2).map((m) => m.to).sort(), ['a@example.com', 'd@example.com']);
});

test('a reminder that failed goes out on the next run', async () => {
  booking('a');
  let fail = true;
  let ok = 0;
  const send = async () => {
    if (fail) throw new Error('mailbox down');
    ok++;
  };
  const now = new Date('2027-01-15T07:00:00Z');
  assert.equal((await sendDailyEmails(sa, [EV], send, { now })).failed, 1);
  assert.equal(list('mailLog').length, 0);
  fail = false;
  await sendDailyEmails(sa, [EV], send, { now });
  assert.equal(ok, 1);
});

test('event details for Google', () => {
  const ld: any = eventJsonLd(CODE_EVENTS[0], 'https://jazbatickets.com/events/x');
  assert.equal(ld.startDate, '2027-01-16T19:30:00+05:00');
  assert.equal((eventJsonLd({ ...CODE_EVENTS[0], time: 'Time to be announced' }, '') as any).startDate, '2027-01-16'); // no made-up time
  assert.equal(ld.offers.priceCurrency, 'PKR');
  assert.equal(ld.offers.lowPrice, 2350);
  assert.equal(ld.location.address.addressCountry, 'PK');
  assert.equal(eventJsonLd({ title: 'X', location: 'London', date: 'TBA' }, ''), null);
  assert.equal((eventJsonLd({ title: 'X', location: 'Hall, London', fullDate: '1 July 2027', time: '19:30', price: 10 }, '') as any).startDate, '2027-07-01T19:30:00+01:00');
  assert.ok(!jsonLdText({ a: '</script>' }).includes('</script>'));
});

test('public event list', () => {
  const out = toPublicEvents([[{ id: 'wp-1', title: 'One', slug: 'one' }], [{ id: 'abc123', title: 'one' }, { id: 'abc999', title: 'Òne!' }, { id: CODE_EVENTS[0].id, title: CODE_EVENTS[0].title, date: '1 Feb', location: 'London' }]]);
  assert.deepEqual(out.map((e) => e.slug), ['shaam-e-jazba-mehak-ali-karachi', 'one', 'one-abc999']);
  assert.equal(out[0].firstDay, '2027-01-16'); // the code's own date wins
});

test('site prices match what the server charges', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(SERVER_SALES)), SALES.map(({ endsLabel: _e, ...s }: any) => s));
  const now = Date.now();
  for (const code of SERVER_CODES.keys()) {
    for (const e of CODE_EVENTS) for (const o of e.ticketOptions!) assert.equal(promoRate(code, e.id, o.id, o.price, now), siteRate(code, e.id, o.id, o.price), `${code} ${e.id} ${o.id}`);
  }
  assert.equal(computeTotalUsd(8.39, 3, 0.3), computeOrderTotals(8.39, 3, 0.3).total);
});

test('withdrawn codes give nothing', () => {
  for (const code of ['EVENT18', 'HAMILTON18', 'JAZBA20', 'EARLYBIRD20', 'NEWYEAR27']) {
    assert.ok(!SERVER_CODES.has(code));
    for (const e of CODE_EVENTS) for (const o of e.ticketOptions!) {
      assert.equal(promoRate(code, e.id, o.id, o.price), 0);
      assert.equal(siteRate(code, e.id, o.id, o.price), 0);
    }
  }
});

test('the advertised offer follows the code in the portal', async () => {
  assert.equal(await readSiteOffer(sa), null);
  const code = { code: 'NEWYEAR27', eventId: 'a', eventIds: ['a'], organizerId: 'admin', off: { type: 'percent', value: 30 }, endsAt: new Date(Date.now() + 60000).toISOString(), active: true };
  put('promoCodes/a__NEWYEAR27', code);
  put('promoCodes/b__NEWYEAR27', { ...code, eventId: 'b', eventIds: ['b'], active: false });
  put('promoCodes/c__NEWYEAR27', { ...code, eventId: 'c', eventIds: ['c'], endsAt: new Date(Date.now() - 1000).toISOString() });
  put('promoCodes/NEWYEAR27', { ...code, eventId: '', organizerId: 'someone' });
  assert.deepEqual(await readSiteOffer(sa), { code: 'NEWYEAR27', events: [{ eventId: 'a', off: code.off, endsAt: code.endsAt }] });
});

test('ticket types in one order survive Stripe', () => {
  const lines = [{ tier: 'gold', tierName: 'Gold “VIP”', quantity: 2, amountUsd: 12.3457, amountMinor: 963, promo: true }];
  assert.deepEqual(linesFromMetadata(linesToMetadata(lines)), lines);
  assert.equal(readLines([{ tier: 'a', quantity: 11 }]), null);
  assert.equal(readLines([{ tier: 'A B', quantity: 1 }]), null);
  assert.ok(JSON.stringify(linesToMetadata([{ ...lines[0], tier: 'x'.repeat(64), tierName: 'é'.repeat(80) }])).length < 500);
});

test('settings only accept real ids', () => {
  assert.equal(cleanConfig({ ga4: 'g-ab12cd34' }).ga4, 'G-AB12CD34');
  assert.equal(cleanConfig({ metaPixel: '1"><script>' }).metaPixel, '');
  assert.throws(() => cleanConfig({ ga4: 'UA-1' }, true), /Google Analytics/);
  assert.match(withDefaults(null).ga4, /^G-/);
  assert.equal(withDefaults({ ga4: '' }).ga4, '');
  assert.equal(withDefaults({ ga4: 'G-OTHER123' }).ga4, 'G-OTHER123');
});

test('limits', () => {
  const req = { headers: { 'x-real-ip': '1.2.3.4' } };
  for (let i = 0; i < 3; i++) limitRequests(req, 't', 3);
  assert.throws(() => limitRequests(req, 't', 3), /Too many/);
  limitRequests({ headers: { 'x-real-ip': '5.6.7.8' } }, 't', 3);
  assert.equal(overLimit('k', 1, 1000, 0), false);
  assert.equal(overLimit('k', 1, 1000, 10), true);
  assert.equal(overLimit('k', 1, 1000, 1000), false);
  assert.equal(faultKey('a', 'Order TT-AB12 failed 3'), faultKey('a', 'Order TT-ZZ99 failed 4'));
});

test('signed tokens', () => {
  const pub = createPublicKey(sa.private_key);
  for (const jwt of [guestCustomToken(sa, 'guest-1'), googleWalletUrl(sa, '3388000000012345678', { code: 'TT-1', eventId: 'ev', eventTitle: 'E', date: '16 January 2027', time: '19:00', venue: 'Hall, Karachi', holderName: 'A', tierName: 'Gold', seat: '' }).split('/save/')[1]]) {
    const [h, b, s] = jwt.split('.');
    assert.ok(createVerify('RSA-SHA256').update(`${h}.${b}`).verify(pub, Buffer.from(s, 'base64url')));
  }
  assert.equal(googleWalletUrl(sa, '', {} as any), '');
});

test('a formatted description reads as plain text in previews', () => {
  const plain = 'Doors 6pm.\nPrices < £20 & rising <3';
  assert.equal(descriptionText(plain), plain);
  const html = '<h3>About</h3><p>A <strong>big</strong> night &amp; <em>more</em>.</p><ul><li>One</li><li>Two</li></ul><script>alert(1)</script>';
  assert.equal(descriptionText(html), 'About\nA big night & more.\nOne\nTwo');
  assert.equal(descriptionText(html, { skipHeadings: true }).split('\n')[0], 'A big night & more.');
  assert.equal(descriptionText('<p>&lt;b&gt; &#8364;5</p>'), '<b> €5');
  const started = Date.now();
  descriptionText('<script'.repeat(100000) + '<p>');
  assert.ok(Date.now() - started < 1000);
});

test('Mehak Ali events start at 7:30 PM everywhere the time is read', () => {
  for (const e of MEHAK_ALI_EVENTS) {
    assert.match(String((eventJsonLd(e as any, '') as any).startDate), /T19:30:00\+05:00$/);
    const s = eventSchedule(e)!;
    assert.deepEqual([s.allDay, s.start.h, s.start.min, s.end.h, s.end.min], [false, 19, 30, 22, 30]);
  }
});

test('the sync replaces an event\'s performers once and leaves the rest', async () => {
  const before = process.env.FIREBASE_SERVICE_ACCOUNT;
  process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify(sa);
  const sync = async () => {
    const out: any = {};
    const res: any = { setHeader() {}, status: (n: number) => ((out.status = n), res), json: (b: any) => void Object.assign(out, b) };
    await syncCodeEvents({ method: 'POST' }, res);
    return out;
  };
  try {
    const { id } = MEHAK_ALI_EVENTS[0];
    put(`events/${id}`, { title: 'Kept', status: 'published', capacity: 250, description: 'Old', faqs: [{ question: 'Ours?', answer: 'Yes' }] });
    const first = await sync();
    assert.equal(first.status, 200, JSON.stringify(first));
    assert.ok(first.rewritten.includes(id));
    const doc = list('events').find((e) => e.id === id);
    assert.deepEqual([doc.title, doc.capacity, doc.status], ['Kept', 250, 'published']);
    assert.equal(doc.description, 'Old');
    assert.equal(doc.lineup[0].artistId, 'mehak-ali');
    assert.ok(list('artists').some((a) => a.id === 'mehak-ali'));
    assert.ok(doc.faqs.some((f: any) => f.question === 'Ours?'));
    put(`events/${id}`, { ...doc, lineup: [] });
    assert.deepEqual((await sync()).rewritten, []);
    assert.deepEqual(list('events').find((e) => e.id === id).lineup, []);
  } finally {
    if (before === undefined) delete process.env.FIREBASE_SERVICE_ACCOUNT;
    else process.env.FIREBASE_SERVICE_ACCOUNT = before;
  }
});
