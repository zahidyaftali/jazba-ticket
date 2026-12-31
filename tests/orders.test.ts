// Buying, refunding and sending tickets, through the real server code.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { confirmCheckoutSession } from '../api/_lib/orderConfirmation';
import { refundOrder, syncStripeRefund } from '../api/_lib/refunds';
import { createCheckoutSession } from '../api/_lib/stripePayment';
import { buildAvailability } from '../api/_lib/availability';
import { ticketKey } from '../api/_lib/ticketLink';
import { addReview, claimOrder, movePass, openTicket, pdfFields, ticketView } from '../api/_lib/ticketPage';
import { docs, get, list, pay, put, sa, startFakes, stripe } from './fakes';

let stop = () => {};
before(async () => void (stop = await startFakes()));
after(() => stop());

const EVENT = {
  title: 'Test Night', status: 'published', category: 'music', fullDate: '20 June 2099', time: '19:00', location: 'Hall, Lahore', capacity: 12, price: 10,
  ticketOptions: [
    { id: 'silver', name: 'Silver', price: 10, capacity: 0 },
    { id: 'gold', name: 'Gold', price: 25, capacity: 4 },
    { id: 'cheap', name: 'Cheap', price: 0.01 },
  ],
};
beforeEach(() => {
  docs.clear();
  stripe.refunds.length = 0;
  put('events/ev1', EVENT);
});

const order = (over: any = {}) =>
  createCheckoutSession('sk_test', { eventId: 'ev1', tier: 'silver', quantity: 2, currency: 'GBP', idToken: 'buyer', fullName: 'Ayesha Khan', email: 'ayesha@example.com', acceptedTerms: true, ...over }, 'https://jazbatickets.com');
const buy = async (over: any = {}) => {
  const { url } = await order(over);
  const id = url.split('/').pop()!;
  const charge = pay(id);
  const o = await confirmCheckoutSession('sk_test', id, null, 'https://jazbatickets.com', sa);
  return { session: id, charge, o, id: o.orderId };
};
const admin = { uid: 'a', email: 'team@example.com' };

test('one ticket type: priced on the server, saved once', async () => {
  const { o, session, charge } = await buy();
  assert.equal(charge.amount, 1560); // 2 × $10 at 0.78
  assert.equal(o.bookingSaved, true);
  await confirmCheckoutSession('sk_test', session, null, 'x', sa);
  assert.equal(list('bookings').length, 1);
  assert.equal(list('tickets').length, 2);
  const b = get(`bookings/${o.orderId}`);
  assert.equal(b.orderGroup, undefined);
  assert.equal(b.amountLocal, 15.6);
  assert.equal(o.ticketUrl, undefined);
});

test('several ticket types: one payment, one booking each, sums match', async () => {
  const { id, charge } = await buy({ lines: [{ tier: 'silver', quantity: 2 }, { tier: 'gold', quantity: 3 }] });
  assert.equal(charge.amount, 1560 + 5850);
  const [a, b] = [get(`bookings/${id}`), get(`bookings/${id}-2`)];
  assert.deepEqual([a.tier, a.quantity, a.amountLocal, b.tier, b.quantity, b.amountLocal], ['silver', 2, 15.6, 'gold', 3, 58.5]);
  assert.equal(a.stripeTransactionId, b.stripeTransactionId);
  assert.equal(list('tickets').length, 5);
  const avail = buildAvailability({ ...EVENT, id: 'ev1' }, list('bookings'));
  assert.deepEqual([avail.sold, avail.tiers.gold.left, avail.left], [5, 1, 7]);
});

test('orders that must be refused', async () => {
  await assert.rejects(order({ lines: [{ tier: 'silver', quantity: 6 }, { tier: 'gold', quantity: 5 }] }), /up to 10/);
  await assert.rejects(order({ lines: [{ tier: 'silver', quantity: 1 }, { tier: 'silver', quantity: 1 }] }), /up to 10/);
  await assert.rejects(order({ lines: [{ tier: 'gold', quantity: 5 }] }), /Only 4 Gold/);
  await assert.rejects(order({ tier: 'cheap', quantity: 10 }), /aren't on sale/);
  await assert.rejects(order({ tier: 'nope' }), /not available/);
  await assert.rejects(order({ quantity: 0 }), /quantity/);
  await assert.rejects(order({ acceptedTerms: false }), /terms/);
  await assert.rejects(order({ idToken: 'stranger' }), /signed in/);
  put('events/ev1', { ...EVENT, capacity: 5 });
  await assert.rejects(order({ lines: [{ tier: 'silver', quantity: 4 }, { tier: 'gold', quantity: 2 }] }), /Only 5 tickets left/);
  put('events/ev1', { ...EVENT, seating: true });
  await assert.rejects(order({ lines: [{ tier: 'silver', quantity: 1 }, { tier: 'gold', quantity: 1 }] }), /one ticket type/);
  put('events/ev1', { ...EVENT, status: 'draft' });
  await assert.rejects(order(), /not on sale/);
});

test('a guest needs a real email and gets a private link', async () => {
  await assert.rejects(order({ idToken: 'guest', email: 'nope' }), /valid email/);
  const { o, id } = await buy({ idToken: 'guest' });
  assert.equal(o.ticketUrl, `https://jazbatickets.com/ticket/${id}?k=${ticketKey(sa, id)}`);
  await assert.rejects(openTicket(sa, id, 'x'.repeat(24), null), /doesn’t work/);
  await assert.rejects(openTicket(sa, id, ticketKey(sa, `${id}-2`), null), /doesn’t work/);
  const open = await openTicket(sa, id, ticketKey(sa, id), null);
  assert.equal((await ticketView(sa, open)).guest, true);
  await claimOrder(sa, open, { uid: 'u2', email: 'other@example.com' } as any);
  assert.equal(get(`bookings/${id}`).userId, 'u2');
  assert.ok(list('tickets').every((t) => t.userId === 'u2'));
  await assert.rejects(claimOrder(sa, await openTicket(sa, id, ticketKey(sa, id), null), { uid: 'u1' } as any), /already in an account/);
});

test('refunding one type leaves the other alone', async () => {
  const { id, charge } = await buy({ lines: [{ tier: 'silver', quantity: 2 }, { tier: 'gold', quantity: 2 }] });
  const r = await refundOrder(sa, null, 'sk_test', admin, { orderId: `${id}-2`, mode: 'full' });
  assert.equal(r.refunded, 39);
  assert.equal(r.fullyRefunded, true);
  assert.equal(get(`bookings/${id}-2`).bookingStatus, 'cancelled');
  assert.equal(get(`bookings/${id}`).bookingStatus, 'active');
  assert.equal(await syncStripeRefund('sk_test', sa, null, charge.id), 'unchanged');
  await assert.rejects(refundOrder(sa, null, 'sk_test', admin, { orderId: id, mode: 'custom', amount: 16 }), /more than is left/);
  const rest = await refundOrder(sa, null, 'sk_test', admin, { orderId: id, mode: 'less-fee' });
  assert.equal(rest.refunded, 14.04);
  assert.equal(charge.amount_refunded, 3900 + 1404);
});

test('a refund made in Stripe reaches every type on the payment', async () => {
  const { id, charge } = await buy({ lines: [{ tier: 'silver', quantity: 1 }, { tier: 'gold', quantity: 1 }] });
  charge.amount_refunded = 1000;
  assert.equal(await syncStripeRefund('sk_test', sa, null, charge.id), 'recorded');
  assert.deepEqual([get(`bookings/${id}`).refundedMinor, get(`bookings/${id}-2`).refundedMinor], [780, 220]);
  assert.equal(get(`bookings/${id}`).bookingStatus, 'active');
  charge.amount_refunded = charge.amount;
  charge.refunded = true;
  assert.equal(await syncStripeRefund('sk_test', sa, null, charge.id), 'cancelled');
  assert.ok(list('bookings').every((b) => b.bookingStatus === 'cancelled'));
  assert.ok(list('tickets').every((t) => t.status === 'cancelled'));
});

test('single order refunds work as before', async () => {
  const { id, charge } = await buy();
  charge.amount_refunded = 100;
  assert.equal(await syncStripeRefund('sk_test', sa, null, charge.id), 'recorded');
  const r = await refundOrder(sa, null, 'sk_test', admin, { orderId: id, mode: 'full' });
  assert.equal(r.refunded, 14.6);
  assert.equal(r.passesCancelled, 2);
});

test('sending a ticket retires the old one', async () => {
  const { id } = await buy();
  const mail: any = { host: '127.0.0.1', user: 'info@jazbatickets.com', pass: 'x' }; // nothing listens there
  const mine = () => openTicket(sa, id, ticketKey(sa, id), null);
  await assert.rejects(movePass(sa, mail, await mine(), `${id}-T9`, { name: 'A', email: 'a@b.co' }), /isn’t in this order/);
  await assert.rejects(movePass(sa, mail, await mine(), `${id}-T1`, { name: 'A', email: 'nope' }), /email/);
  const sent = await movePass(sa, mail, await mine(), `${id}-T1`, { name: 'Bilal', email: 'Bilal@Example.com' });
  assert.equal(get(`tickets/${id}-T1`).status, 'cancelled');
  const pass = get(`tickets/${sent.id}`);
  assert.deepEqual([pass.status, pass.holderEmail, pass.bookingId, pass.qrCode], ['active', 'bilal@example.com', id, sent.id]);
  await assert.rejects(movePass(sa, mail, await mine(), `${id}-T1`, { name: 'C', email: 'c@d.co' }), /cancelled/);
  assert.equal((await pdfFields(sa, await mine())).quantity, 1);

  const friend = await openTicket(sa, sent.id, ticketKey(sa, sent.id), null);
  const view = await ticketView(sa, friend);
  assert.deepEqual([view.kind, view.holderName, view.quantity, view.passes.length], ['ticket', 'Bilal', 1, 0]);
  await assert.rejects(movePass(sa, mail, friend, sent.id, null), /Only the person who booked/);
  await assert.rejects(openTicket(sa, sent.id, ticketKey(sa, id), null), /doesn’t work/);

  const back = await movePass(sa, mail, await mine(), sent.id, null);
  assert.equal(get(`tickets/${sent.id}`).status, 'cancelled');
  assert.equal(get(`tickets/${back.id}`).transferredTo, undefined);
  assert.equal((await pdfFields(sa, await mine())).quantity, 2);
});

test('used and cancelled tickets can’t be sent', async () => {
  const { id } = await buy();
  put(`tickets/${id}-T1`, { ...get(`tickets/${id}-T1`), status: 'scanned' });
  const mail: any = { host: '127.0.0.1', user: 'info@jazbatickets.com', pass: 'x' };
  await assert.rejects(movePass(sa, mail, await openTicket(sa, id, ticketKey(sa, id), null), `${id}-T1`, { name: 'A', email: 'a@b.co' }), /already been used/);
});

test('refunding an order also stops tickets sent to friends', async () => {
  const { id } = await buy();
  const sent = await movePass(sa, { host: '127.0.0.1', user: 'info@jazbatickets.com', pass: 'x' }, await openTicket(sa, id, ticketKey(sa, id), null), `${id}-T1`, { name: 'Bilal', email: 'b@example.com' });
  await refundOrder(sa, null, 'sk_test', admin, { orderId: id, mode: 'full' });
  assert.equal(get(`tickets/${sent.id}`).status, 'cancelled');
});

test('reviews: only after the event, once', async () => {
  const { id } = await buy();
  const open = () => openTicket(sa, id, ticketKey(sa, id), null);
  await assert.rejects(addReview(sa, null, await open(), { rating: 5 }), /once it has happened/);
  put('events/ev1', { ...EVENT, fullDate: '1 March 2026' });
  await assert.rejects(addReview(sa, null, await open(), { rating: 6 }), /1 and 5/);
  await addReview(sa, null, await open(), { rating: 5, text: 'Great' });
  assert.deepEqual([get(`reviews/${id}`).status, get(`reviews/${id}`).name], ['pending', 'Ayesha K.']);
  await assert.rejects(addReview(sa, null, await open(), { rating: 4 }), /already reviewed/);
});
