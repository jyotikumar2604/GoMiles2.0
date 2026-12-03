// END-TO-END (offline): runs the REAL models, hooks and controllers against an in-memory database stand-in.
// Google and Razorpay are FAKES. This proves our workflow logic, not the live services (see docs/TESTING.md).
const test = require('node:test'); const assert = require('node:assert/strict');
const { install } = require('./support/memoryMongoose'); const mm = install();   // must come before the controllers are loaded
const { makePublicController } = require('../src/controllers/publicController');
const { makePaymentController } = require('../src/controllers/paymentController');
const { makeOwnerOpsController } = require('../src/controllers/ownerOpsController');
const { makeContactController } = require('../src/controllers/contactController');
const owner = require('../src/controllers/ownerController');
const notifications = require('../src/services/notifications');
const { hmac } = require('../src/services/razorpay');
const { futureDate, fakeRes, km, loc } = require('./helpers');
const M = (n) => require('../src/models/' + n);

const SECRET = 'test_secret_value', WH = 'whsec_test';
const cfg = () => ({ keyId: 'rzp_test_FAKEKEY1', keySecret: SECRET, webhookSecret: WH });
const OWNER = { email: 'owner@test.example', name: 'Owner' };
const call = async (fn, req = {}) => { const res = fakeRes(); await fn({ body: {}, query: {}, params: {}, owner: OWNER, get: (h) => (req.headers || {})[h.toLowerCase()], ...req }, res); return res; };
const route = () => ({ ok: true, source: 'geoapify', provider: 'geoapify_routing', fetchedAt: new Date(), outboundMeters: km(200), returnMeters: null, durationSeconds: 9000, distanceKm: 200, oneLegKm: 200, returnLegKm: null, durationMinutes: 150, durationText: '2 h 30 min', polyline: 'PATH' });
function fakeClient() {
  const c = { orders: [], refunds: [], failRefund: false, refundStatus: 'processed' };
  c.createOrder = async ({ amountPaise, receipt }) => { const id = 'order_T' + (c.orders.length + 1); c.orders.push({ id, amountPaise, receipt }); return { ok: true, order: { id } }; };
  c.refund = async (a) => { c.refunds.push(a); return c.failRefund ? { ok: false, reason: 'api_error' } : { ok: true, refund: { id: 'rfnd_T' + c.refunds.length, status: c.refundStatus } }; };
  return c;
}
// TEST VALUES ONLY (fake rate so the arithmetic can be checked). These are not real prices.
const TEST_SETTINGS = { vehicleCategories: [{ key: 'sedan', label: 'Sedan', seats: 4, ratePerKmPaise: 1000 }], maxOneWayKm: 1000, maxDistanceConfirmed: true, distanceLimitAppliesTo: 'perLeg', roundTripBilling: 'sum_of_legs',
  emptyReturn: { mode: 'none' }, tax: { mode: 'none' }, driverAllowancePerDayPaise: 0, driverAllowanceMode: 'multi_day_only', overnightChargePerNightPaise: 0, extraStopChargePaise: 0 };

async function world({ settings = TEST_SETTINGS, payCfg = cfg } = {}) {
  mm.reset(); const client = fakeClient(), sent = [];
  const provider = { send: async (m) => { sent.push(m); return { ok: true }; } };
  const notify = (ev, ctx) => notifications.safeNotify(ev, ctx, { cfg: { provider: 'smtp', ownerEmail: 'owner@test.example' }, provider });
  const w = { client, sent, pub: makePublicController({ getRoute: async () => route(), notify }), pay: makePaymentController({ cfg: payCfg, client: () => client, notify }), ops: makeOwnerOpsController({ cfg: payCfg, client: () => client, notify }), contact: makeContactController({ notify }) };
  if (settings) assert.equal((await call(owner.putSettings, { body: settings })).code, 200);
  return w;
}
const trip = (o = {}) => ({ tripType: 'one-way', pickup: loc('Ahmedabad'), destination: loc('Rajkot'), date: futureDate(5), time: '09:30', passengers: 3, vehicle: 'sedan', ...o });
const contact = { name: 'Test Customer', phone: '9876543210', email: 'customer@test.example' };

async function submit(w, t = trip()) { const r = await call(w.pub.submit, { body: { trip: t, contact } }); assert.equal(r.code, 201, JSON.stringify(r.body)); return { ref: r.body.reference, token: r.body.trackingToken }; }
async function toQuoted(w, { advance = 50000, t } = {}) {
  const { ref, token } = await submit(w, t);
  const booking = [...M('Booking').__store.values()].find((b) => b.reference === ref);
  const draft = await call(owner.createQuoteDraft, { params: { id: booking._id } }); assert.equal(draft.code, 201);
  const q = draft.body.quote;
  const upd = await call(owner.updateQuote, { params: { id: q._id }, body: { lineItems: q.lineItems, advanceRequiredPaise: advance, notes: 'Test quote' } }); assert.equal(upd.code, 200, JSON.stringify(upd.body));
  const iss = await call(owner.issueQuote, { params: { id: q._id }, body: { noExpiry: true } }); assert.equal(iss.code, 200, JSON.stringify(iss.body));
  return { ref, token, bookingId: booking._id, quoteId: q._id };
}
async function toAccepted(w, o) { const x = await toQuoted(w, o); const r = await call(w.pub.respondToQuote, { params: { reference: x.ref }, body: { token: x.token, action: 'accept' } }); assert.equal(r.code, 200, JSON.stringify(r.body)); return x; }
const status = (id) => M('Booking').__store.get(id).status;
const pay = async (w, x, orderId = 'order_T1', payId = 'pay_T1') => call(w.pay.verify, { params: { reference: x.ref }, body: { token: x.token, razorpay_order_id: orderId, razorpay_payment_id: payId, razorpay_signature: hmac(SECRET, `${orderId}|${payId}`) } });
const hook = (w, evt, sig) => { const raw = Buffer.from(JSON.stringify(evt)); return call(w.pay.webhook, { rawBody: raw, headers: { 'x-razorpay-signature': sig === undefined ? hmac(WH, raw) : sig } }); };

test('FULL WORKFLOW: estimate -> request -> owner quote -> customer accepts -> advance paid -> owner confirms -> trip -> balance -> refund', async () => {
  const w = await world();
  // 1. customer: server-calculated estimate, then the request
  const est = await call(w.pub.estimate, { body: trip({ fare: 1, distanceKm: 1 }) });
  assert.equal(est.body.distanceKm, 200); assert.equal(est.body.fareEstimate, 3000); assert.equal(est.body.estimateIsNotAQuote, true);
  const { ref, token } = await submit(w);
  const stored = [...M('Booking').__store.values()][0];
  assert.equal(stored.status, 'pending'); assert.equal(stored.estimate.totalPaise, 300000); assert.notEqual(stored.trackingTokenHash, token); assert.equal(stored.routeSnapshot.source, 'geoapify');
  // 2. owner reviews
  const list = await call(owner.listBookings); assert.equal(list.body.bookings.length, 1); assert.equal(list.body.bookings[0].status, 'pending');
  const detail = await call(owner.getBooking, { params: { id: stored._id } }); assert.equal(detail.body.booking.reference, ref);
  // 3. owner drafts, prices, issues a quote (draft is pre-filled from the estimate; advance is the owner's explicit choice)
  const draft = await call(owner.createQuoteDraft, { params: { id: stored._id } }); assert.equal(draft.body.quote.lineItems[0].code, 'BASE_FARE'); assert.equal(draft.body.quote.totalPaise, 300000);
  const q = draft.body.quote;
  assert.equal((await call(owner.issueQuote, { params: { id: q._id }, body: {} })).code, 400); // validity is unresolved: must be explicit
  await call(owner.updateQuote, { params: { id: q._id }, body: { lineItems: q.lineItems, advanceRequiredPaise: 50000 } });
  assert.equal((await call(owner.issueQuote, { params: { id: q._id }, body: { noExpiry: true } })).code, 200); assert.equal(status(stored._id), 'quoted');
  const seen = await call(w.pub.getBooking, { params: { reference: ref }, query: { token } });
  assert.equal(seen.body.quote.totalPaise, 300000); assert.equal(seen.body.quote.advanceRequiredPaise, 50000); assert.equal(seen.body.payment.outstandingPaise, 300000);
  // 4. customer accepts. Accepted is NOT confirmed.
  const acc = await call(w.pub.respondToQuote, { params: { reference: ref }, body: { token, action: 'accept' } }); assert.equal(acc.code, 200); assert.equal(status(stored._id), 'accepted');
  // 5. owner cannot confirm before the advance is verified
  const early = await call(w.ops.confirm, { params: { id: stored._id } }); assert.equal(early.code, 409); assert.equal(early.body.error, 'advance_not_paid');
  // 6. payment: amount comes from the server, never from the browser
  const order = await call(w.pay.createOrder, { params: { reference: ref }, body: { token, amountPaise: 1, amount: 1 } });
  assert.equal(order.code, 201); assert.equal(order.body.amountPaise, 50000); assert.equal(w.client.orders[0].amountPaise, 50000); assert.equal(JSON.stringify(order.body).includes(SECRET), false);
  const again = await call(w.pay.createOrder, { params: { reference: ref }, body: { token } }); assert.equal(again.body.orderId, order.body.orderId); assert.equal(w.client.orders.length, 1); // no duplicate orders
  const forged = await call(w.pay.verify, { params: { reference: ref }, body: { token, razorpay_order_id: 'order_T1', razorpay_payment_id: 'pay_T1', razorpay_signature: 'f'.repeat(64) } });
  assert.equal(forged.code, 400); assert.equal([...M('Payment').__store.values()][0].status, 'created'); // a forged browser "success" proves nothing
  const ok = await pay(w, { ref, token }); assert.equal(ok.code, 200); assert.equal(ok.body.status, 'verified');
  assert.equal([...M('Payment').__store.values()][0].status, 'verified'); assert.equal(status(stored._id), 'accepted'); // paying does NOT confirm
  assert.equal((await pay(w, { ref, token })).body.alreadyRecorded, true); assert.equal(M('Payment').__store.size, 1);
  // 7. webhooks: duplicate is harmless, a different second payment is flagged, a bad signature is refused
  const evt = (id, amt = 50000) => ({ event: 'payment.captured', payload: { payment: { entity: { id, order_id: 'order_T1', amount: amt, currency: 'INR', method: 'upi' } } } });
  assert.equal((await hook(w, evt('pay_T1'))).body.duplicate, true);
  assert.equal((await hook(w, evt('pay_OTHER'))).body.flagged, 'duplicate_payment');
  assert.equal((await hook(w, evt('pay_T1'), 'deadbeef')).code, 401);
  // 8. owner confirms; trip runs
  const conf = await call(w.ops.confirm, { params: { id: stored._id } }); assert.equal(conf.code, 200); assert.equal(status(stored._id), 'confirmed'); assert.ok(M('Booking').__store.get(stored._id).confirmedAt);
  assert.equal((await call(w.ops.trip, { params: { id: stored._id }, body: { action: 'complete' } })).code, 409); // cannot skip 'active'
  assert.equal((await call(w.ops.trip, { params: { id: stored._id }, body: { action: 'start' } })).code, 200);
  assert.equal((await call(w.ops.trip, { params: { id: stored._id }, body: { action: 'complete' } })).code, 200); assert.equal(status(stored._id), 'completed');
  assert.equal((await call(owner.setStatus, { params: { id: stored._id }, body: { status: 'pending' } })).code, 409); // completed can never go back
  assert.equal((await call(w.ops.cancel, { params: { id: stored._id }, body: { reason: 'x' } })).code, 409);
  // 9. balance: owner records the rest offline; overpaying is refused
  const m1 = await call(w.ops.money, { params: { id: stored._id } }); assert.equal(m1.body.summary.paidPaise, 50000); assert.equal(m1.body.summary.outstandingPaise, 250000);
  assert.equal((await call(w.ops.recordOffline, { params: { id: stored._id }, body: { amountPaise: 250001, method: 'cash', note: 'r1' } })).code, 409);
  assert.equal((await call(w.ops.recordOffline, { params: { id: stored._id }, body: { amountPaise: 250000, method: 'cash', note: 'receipt 77' } })).body.summary.outstandingPaise, 0);
  // 10. trip expense
  assert.equal((await call(w.ops.addExpense, { params: { id: stored._id }, body: { type: 'toll', amountPaise: 12000, paidBy: 'driver', recoverableFromCustomer: true, note: 'plaza' } })).code, 201);
  assert.equal((await call(w.ops.listExpenses, { params: { id: stored._id } })).body.expenses.length, 1);
  assert.equal((await call(w.ops.addExpense, { params: { id: stored._id }, body: { type: 'toll', amountPaise: -5, paidBy: 'driver' } })).code, 400);
  // 11. refund: owner decides the amount; capped by what was paid; gateway call is fake
  const online = [...M('Payment').__store.values()].find((p) => p.gatewayName === 'razorpay');
  assert.equal((await call(w.ops.createRefund, { params: { id: online._id }, body: { amountPaise: 50001 } })).code, 409);
  const rf = await call(w.ops.createRefund, { params: { id: online._id }, body: { amountPaise: 20000, note: 'goodwill' } }); assert.equal(rf.code, 201); assert.equal(rf.body.refund.status, 'approved');
  assert.equal((await call(w.ops.createRefund, { params: { id: online._id }, body: { amountPaise: 30001 } })).code, 409); // 20000 already reserved
  const proc = await call(w.ops.processRefund, { params: { id: rf.body.refund._id } }); assert.equal(proc.body.refund.status, 'completed'); assert.equal(w.client.refunds[0].paymentId, 'pay_T1'); assert.equal(w.client.refunds[0].amountPaise, 20000);
  assert.equal(M('Payment').__store.get(online._id).status, 'partially_refunded');
  // 12. every step was messaged (fake provider); no secret or tracking code ever appears in a message
  const events = [...M('Notification').__store.values()].map((n) => n.event);
  for (const e of ['request_received', 'new_request', 'quote_issued', 'quote_accepted', 'payment_received', 'payment_received_owner', 'payment_attention', 'booking_confirmed']) assert.ok(events.includes(e), 'missing notification ' + e);
  const all = JSON.stringify(w.sent) + JSON.stringify([...M('Notification').__store.values()]); assert.equal(all.includes(token), false); assert.equal(all.includes(SECRET), false);
});

test('refund that the gateway leaves pending stays "processing" until the signed webhook completes it, and is idempotent', async () => {
  const w = await world(); const x = await toAccepted(w); await call(w.pay.createOrder, { params: { reference: x.ref }, body: { token: x.token } }); await pay(w, x);
  const p = [...M('Payment').__store.values()][0]; w.client.refundStatus = 'pending';
  const rf = await call(w.ops.createRefund, { params: { id: p._id }, body: { amountPaise: 50000 } });
  const proc = await call(w.ops.processRefund, { params: { id: rf.body.refund._id } }); assert.equal(proc.body.refund.status, 'processing');
  const evt = { event: 'refund.processed', payload: { refund: { entity: { id: 'rfnd_T1', payment_id: 'pay_T1', amount: 50000, status: 'processed' } } } };
  assert.equal((await hook(w, evt)).code, 200); assert.equal(M('Refund').__store.get(rf.body.refund._id).status, 'completed'); assert.equal(M('Payment').__store.get(p._id).status, 'refunded');
  await hook(w, evt); assert.equal([...M('Notification').__store.values()].filter((n) => n.event === 'refund_completed').length, 1); // second delivery sends nothing new
  w.client.failRefund = true; const rf2 = await call(w.ops.createRefund, { params: { id: p._id }, body: { amountPaise: 1 } }); assert.equal(rf2.code, 409); // nothing left to refund
});
test('gateway refund failure is recorded, not hidden; offline payments are refunded by hand with a note', async () => {
  const w = await world(); const x = await toAccepted(w); await call(w.ops.recordOffline, { params: { id: x.bookingId }, body: { amountPaise: 50000, method: 'cash', note: 'receipt 1', purpose: 'advance' } });
  const off = [...M('Payment').__store.values()][0]; const rf = await call(w.ops.createRefund, { params: { id: off._id }, body: { amountPaise: 10000 } });
  assert.equal((await call(w.ops.processRefund, { params: { id: rf.body.refund._id } })).body.error, 'not_a_gateway_payment');
  assert.equal((await call(w.ops.completeRefundManually, { params: { id: rf.body.refund._id }, body: {} })).code, 400);
  assert.equal((await call(w.ops.completeRefundManually, { params: { id: rf.body.refund._id }, body: { note: 'cash returned 5 Nov' } })).body.refund.status, 'completed');
  const w2 = await world(); const y = await toAccepted(w2); await call(w2.pay.createOrder, { params: { reference: y.ref }, body: { token: y.token } }); await pay(w2, y);
  const p = [...M('Payment').__store.values()][0]; const r2 = await call(w2.ops.createRefund, { params: { id: p._id }, body: { amountPaise: 100 } }); w2.client.failRefund = true;
  const bad = await call(w2.ops.processRefund, { params: { id: r2.body.refund._id } }); assert.equal(bad.code, 502); assert.equal(M('Refund').__store.get(r2.body.refund._id).status, 'failed');
  w2.client.failRefund = false; assert.equal((await call(w2.ops.processRefund, { params: { id: r2.body.refund._id } })).body.refund.status, 'completed'); // retry works
});

test('guard rails: payments need configuration, an accepted quote and an owner-set advance; confirmation needs an advance rule', async () => {
  let w = await world({ payCfg: () => ({ keyId: '', keySecret: '', webhookSecret: '' }) }); let x = await toAccepted(w);
  assert.equal((await call(w.pay.createOrder, { params: { reference: x.ref }, body: { token: x.token } })).body.error, 'payments_not_configured');
  assert.equal((await call(w.pay.webhook, { rawBody: Buffer.from('{}'), headers: {} })).code, 503);
  w = await world(); x = await toQuoted(w); // quoted, not accepted
  assert.equal((await call(w.pay.createOrder, { params: { reference: x.ref }, body: { token: x.token } })).body.error, 'not_awaiting_payment');
  assert.equal((await call(w.pay.createOrder, { params: { reference: x.ref }, body: { token: 'wrong' } })).code, 404);
  w = await world(); x = await toAccepted(w, { advance: null }); // owner never set an advance
  assert.equal((await call(w.pay.createOrder, { params: { reference: x.ref }, body: { token: x.token } })).body.error, 'advance_not_set');
  assert.equal((await call(w.ops.confirm, { params: { id: x.bookingId } })).body.error, 'advance_not_set');
  w = await world(); x = await toAccepted(w, { advance: 0 }); // owner explicitly chose "no advance"
  assert.equal((await call(w.ops.confirm, { params: { id: x.bookingId } })).code, 200);
});
test('webhook: amount mismatch is flagged and not counted; failed payment is recorded; unknown events are acknowledged', async () => {
  const w = await world(); const x = await toAccepted(w); await call(w.pay.createOrder, { params: { reference: x.ref }, body: { token: x.token } });
  const mm1 = await hook(w, { event: 'payment.captured', payload: { payment: { entity: { id: 'pay_X', order_id: 'order_T1', amount: 100, currency: 'INR' } } } });
  assert.equal(mm1.body.flagged, 'amount_mismatch'); const p = [...M('Payment').__store.values()][0]; assert.equal(p.status, 'created'); assert.ok(p.flags.includes('amount_mismatch'));
  assert.equal((await hook(w, { event: 'payment.failed', payload: { payment: { entity: { id: 'pay_F', order_id: 'order_T1', error_description: 'bank declined' } } } })).code, 200); assert.equal(M('Payment').__store.get(p._id).status, 'failed');
  assert.equal((await pay(w, x)).code, 200); // the customer can still complete the same order afterwards
  assert.equal((await hook(w, { event: 'something.else', payload: {} })).body.ignored, 'something.else');
  assert.equal((await hook(w, { event: 'payment.captured', payload: { payment: { entity: { id: 'p', order_id: 'unknown', amount: 1 } } } })).body.ignored, 'unknown_order');
  assert.equal((await call(w.pay.webhook, { headers: { 'x-razorpay-signature': 'x' } })).code, 401); // no raw body
});
test('cancel releases reservations and tells the owner a refund decision is needed; it never refunds by itself', async () => {
  const w = await world(); const x = await toAccepted(w); await call(w.pay.createOrder, { params: { reference: x.ref }, body: { token: x.token } }); await pay(w, x); await call(w.ops.confirm, { params: { id: x.bookingId } });
  const v = await call(owner.createVehicle, { body: { registrationNumber: 'gj01ab1234', displayName: 'Test car', categoryKey: 'sedan', seats: 4 } }); assert.equal(v.code, 201);
  const d = await call(owner.createDriver, { body: { name: 'Test Driver' } }); assert.equal(d.code, 201);
  const start = new Date(Date.now() + 5 * 864e5), end = new Date(start.getTime() + 6 * 3600e3);
  const r1 = await call(owner.createReservation, { body: { bookingId: x.bookingId, vehicleId: v.body.item._id, driverId: d.body.item._id, type: 'confirmed', startAt: start, endAt: end } }); assert.equal(r1.code, 201);
  const clash = await call(owner.createReservation, { body: { bookingId: x.bookingId, vehicleId: v.body.item._id, type: 'confirmed', startAt: new Date(start.getTime() + 3600e3), endAt: end } }); assert.equal(clash.code, 409);
  const c = await call(w.ops.cancel, { params: { id: x.bookingId }, body: { reason: 'Customer asked' } }); assert.equal(c.body.status, 'cancelled'); assert.equal(c.body.refundDecisionNeeded, true);
  assert.equal([...M('Reservation').__store.values()][0].status, 'released'); assert.equal([...M('Refund').__store.values()].length, 0);
  assert.equal((await call(w.ops.cancel, { params: { id: x.bookingId }, body: {} })).code, 400);
});
test('quote safeguards: expired or route-changed quotes cannot be accepted; a revised quote supersedes the old one', async () => {
  const w = await world(); const x = await toQuoted(w); const b = M('Booking').__store.get(x.bookingId);
  b.routeChangedAfterQuote = true; M('Booking').__store.set(b._id, b);
  assert.equal((await call(w.pub.respondToQuote, { params: { reference: x.ref }, body: { token: x.token, action: 'accept' } })).body.error, 'quote_needs_revision');
  b.routeChangedAfterQuote = false; M('Booking').__store.set(b._id, b); const q = M('Quote').__store.get(x.quoteId); q.noExpiry = false; q.validUntil = new Date(Date.now() - 1000); M('Quote').__store.set(q._id, q);
  assert.equal((await call(w.pub.respondToQuote, { params: { reference: x.ref }, body: { token: x.token, action: 'accept' } })).body.error, 'quote_expired');
  const d2 = await call(owner.createQuoteDraft, { params: { id: x.bookingId } }); assert.equal(d2.body.quote.versionNumber, 2);
  await call(owner.updateQuote, { params: { id: d2.body.quote._id }, body: { lineItems: d2.body.quote.lineItems, advanceRequiredPaise: 1000 } }); assert.equal((await call(owner.issueQuote, { params: { id: d2.body.quote._id }, body: { noExpiry: true } })).code, 200);
  assert.equal(M('Quote').__store.get(x.quoteId).status, 'superseded'); assert.equal((await call(w.pub.respondToQuote, { params: { reference: x.ref }, body: { token: x.token, action: 'decline' } })).code, 200); assert.equal(status(x.bookingId), 'pending');
});
test('customers, settings and contact form: owner views, honest unresolved-policy list, validated public form', async () => {
  const w = await world(); const x = await toQuoted(w);
  const cs = await call(w.ops.listCustomers, { query: { q: 'Test' } }); assert.equal(cs.body.customers.length, 1); assert.equal(cs.body.customers[0].mobile, '+919876543210');
  const one = await call(w.ops.getCustomer, { params: { id: cs.body.customers[0]._id } }); assert.equal(one.body.bookings[0].reference, x.ref);
  const s = await call(owner.getSettings); assert.ok(s.body.unresolved.some((u) => u.code === 'QUOTE_VALIDITY')); assert.equal(s.body.settings.version, 1); // created by the first save
  assert.equal((await call(owner.putSettings, { body: { minimumFarePaise: 5000 } })).body.settings.version, 2); // each later save bumps the version
  assert.equal((await call(owner.getSettings)).body.settings.minimumFarePaise, 5000);
  assert.equal((await call(owner.putSettings, { body: { minimumFarePaise: 12.5 } })).code, 400);
  assert.equal((await call(w.contact.submit, { body: { name: 'A', email: 'bad', message: 'short' } })).code, 400);
  assert.equal((await call(w.contact.submit, { body: { name: 'Asha', email: 'asha@test.example', message: 'Do you travel to Diu?' } })).code, 201);
  const pl = await call(w.ops.listPayments); assert.ok(Array.isArray(pl.body.payments));
  assert.equal(M('ContactMessage').__store.size, 1); assert.ok([...M('Notification').__store.values()].some((n) => n.event === 'contact_message'));
  const sys = await call(w.ops.system); assert.equal(typeof sys.body.geoapifyRoutes, 'boolean'); assert.equal(JSON.stringify(sys.body).includes('rzp_'), false);
});
