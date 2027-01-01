// The email to past buyers: who gets it, once each, and unsubscribing.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { DAILY_LIMIT, addressesIn, announcementEmail, audience, readCampaign, saveSubscribers, sendAnnouncement, unsubscribeUrl } from '../api/_lib/announcement';
import { MEHAK_ALI_EVENTS } from '../api/_lib/codeEvents';
import adminAnnounce from '../api/_routes/admin-announce';
import unsubscribe from '../api/_routes/unsubscribe';
import { docs, list, put, sa, startFakes } from './fakes';

let stop = () => {};
before(async () => void (stop = await startFakes()));
after(() => stop());
beforeEach(() => docs.clear());

const now = new Date('2027-01-02T08:00:00Z');
const buy = (id: string, over: any = {}) => put(`bookings/${id}`, { eventId: 'old', paymentStatus: 'paid', bookingStatus: 'active', paymentMethod: 'stripe', billingEmail: `${id}@example.com`, billingName: 'Ayesha Khan', userId: `u-${id}`, ...over });
const reply = () => {
  const out: any = {};
  const res: any = { setHeader() {}, status: (n: number) => ((out.status = n), res), json: (b: any) => void (out.body = b), send: (b: any) => void (out.body = b) };
  return { out, res };
};

test('buyers only, once each', async () => {
  buy('a');
  buy('a2', { billingEmail: 'A@example.com' });
  buy('pending', { paymentStatus: 'pending' });
  buy('cancelled', { bookingStatus: 'cancelled' });
  buy('free', { paymentMethod: 'free' });
  buy('comp', { paymentMethod: 'complimentary' });
  buy('has', {});
  buy('has2', { billingEmail: 'has@example.com', eventId: MEHAK_ALI_EVENTS[1].id });
  buy('off');
  put('userPrefs/u-off', { followedEvents: false });
  buy('b');
  const sent: any[] = [];
  const send = async (m: any) => void sent.push(m);
  assert.deepEqual(await sendAnnouncement(sa, send, { now }), { sent: 2, failed: 0, left: 0, limited: false });
  assert.deepEqual(sent.map((m) => m.to).sort(), ['a@example.com', 'b@example.com']);
  assert.equal((await sendAnnouncement(sa, send, { now })).sent, 0);
  assert.equal(sent.length, 2);
});

test('a refused email is tried again; the daily limit holds', async () => {
  buy('a');
  assert.equal((await sendAnnouncement(sa, async () => { throw new Error('refused'); }, { now })).failed, 1);
  assert.equal(list('mailLog').length, 0);
  for (let i = 0; i < DAILY_LIMIT; i++) put(`mailLog/x${i}`, { campaign: 'mehak-ali-2027-01', at: now.toISOString() });
  const held = await sendAnnouncement(sa, async () => assert.fail('over the limit'), { now });
  assert.deepEqual([held.sent, held.left, held.limited], [0, 1, true]);
  assert.equal((await sendAnnouncement(sa, async () => {}, { now: new Date(now.getTime() + 2 * 86400000) })).sent, 1);
});

test('unsubscribing: asks first, then stops; a made-up link does nothing', async () => {
  buy('a');
  const url = new URL(unsubscribeUrl(sa, 'A@example.com'));
  const open = async (method: string, path: string) => { const { out, res } = reply(); await unsubscribe({ method, url: path }, res); return out.status; };
  assert.equal(await open('GET', url.pathname + url.search), 200);
  assert.equal((await audience(sa, now)).total, 1);
  assert.equal(await open('POST', `${url.pathname}?u=${url.searchParams.get('u')}&k=${'x'.repeat(24)}`), 400);
  assert.equal((await audience(sa, now)).total, 1);
  assert.equal(await open('POST', url.pathname + url.search), 200);
  assert.equal((await audience(sa, now)).total, 0);
});

test('shows that have passed are dropped, and only admins can send', async () => {
  const later = await readCampaign(sa, new Date('2027-01-17T08:00:00Z'));
  assert.deepEqual(later.shows.map((e) => e.date), ['23 Jan', '30 Jan']);
  const mail = announcementEmail(sa, { email: 'a@example.com', name: '<b>x</b>', source: 'buyer' }, later);
  assert.ok(!mail.html.includes('<b>x</b>') && !mail.html.includes('Karachi</p>') && /Unsubscribe/.test(mail.html));
  assert.equal((await sendAnnouncement(sa, async () => assert.fail('too late'), { now: new Date('2027-02-01T08:00:00Z') })).sent, 0);
  for (const idToken of ['', 'buyer']) {
    const { out, res } = reply();
    await adminAnnounce({ method: 'POST', body: { idToken, action: 'send' } }, res);
    assert.ok([401, 403].includes(out.status), String(out.status));
  }
});

test('newsletter and followers join buyers, one email each, opt-outs respected', async () => {
  assert.deepEqual(addressesIn('New newsletter subscriber — N@example.com\nFrom: <info@jazbatickets.com>, a@example.com; not-an@email. n@example.com.'), ['n@example.com', 'a@example.com']);
  buy('a');
  buy('has', { eventId: MEHAK_ALI_EVENTS[0].id });
  await saveSubscribers(sa, ['n@example.com', 'a@example.com', 'has@example.com', 'gone@example.com'], 'admin');
  put(`events/${MEHAK_ALI_EVENTS[0].id}`, { organizerId: 'org1' });
  const follow = (uid: string, targetId = 'org1') => {
    put(`follows/${uid}`, { followerId: uid, targetType: 'organizer', targetId });
    put(`users/${uid}`, { email: `${uid}@example.com`, name: 'Fan' });
  };
  follow('f');
  follow('n');
  follow('quiet');
  follow('elsewhere', 'org2');
  put('users/banned', { email: 'banned@example.com', status: 'suspended' });
  put('userPrefs/quiet', { followedEvents: false });
  const gone = new URL(unsubscribeUrl(sa, 'gone@example.com'));
  await unsubscribe({ method: 'POST', url: gone.pathname + gone.search }, reply().res);
  assert.deepEqual((await audience(sa, now)).groups, { buyer: 1, newsletter: 1, follower: 1, account: 1 });
  const sent: any[] = [];
  await sendAnnouncement(sa, async (m) => void sent.push(m), { now });
  assert.deepEqual(sent.map((m) => m.to), ['a@example.com', 'n@example.com', 'f@example.com', 'elsewhere@example.com']);
  assert.match(sent[1].html, /signed up to the Jazba Tickets newsletter/);
  assert.ok(!/bought/.test(sent[1].html + sent[2].html + sent[3].html));
  assert.match(sent[3].html, /you have an account on Jazba Tickets/);
});
