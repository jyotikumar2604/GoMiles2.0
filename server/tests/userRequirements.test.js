// USER REQUIREMENTS COMPREHENSIVE VERIFICATION SUITE
// Tests all required scenarios explicitly specified in the project requirements.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('./support/memoryMongoose');
const mm = install();

const { estimateTrip } = require('../src/services/pricingEngine');
const { makePublicController } = require('../src/controllers/publicController');
const { makePaymentController } = require('../src/controllers/paymentController');
const { makeOwnerOpsController } = require('../src/controllers/ownerOpsController');
const owner = require('../src/controllers/ownerController');
const notifications = require('../src/services/notifications');
const { hmac } = require('../src/services/razorpay');
const { futureDate, fakeRes, km, loc, completeSettings: S } = require('./helpers');
const M = (n) => require('../src/models/' + n);

const SECRET = 'test_secret_value', WH = 'whsec_test';
const cfg = () => ({ keyId: 'rzp_test_FAKEKEY1', keySecret: SECRET, webhookSecret: WH });
const OWNER = { email: 'owner@test.example', name: 'Owner' };
const call = async (fn, req = {}) => {
  const res = fakeRes();
  await fn({ body: {}, query: {}, params: {}, owner: OWNER, get: (h) => (req.headers || {})[h.toLowerCase()], ...req }, res);
  return res;
};

function fakeClient() {
  const c = { orders: [], refunds: [], failRefund: false, refundStatus: 'processed' };
  c.createOrder = async ({ amountPaise, receipt }) => {
    const id = 'order_REQ' + (c.orders.length + 1);
    c.orders.push({ id, amountPaise, receipt });
    return { ok: true, order: { id } };
  };
  c.refund = async (a) => {
    c.refunds.push(a);
    return c.failRefund ? { ok: false, reason: 'api_error' } : { ok: true, refund: { id: 'rfnd_REQ' + c.refunds.length, status: c.refundStatus } };
  };
  return c;
}

// -------------------------------------------------------------
// SECTION 12 REQUIRED FARE EXAMPLES
// -------------------------------------------------------------
test('Example A: Distance = 200 km, Owner rate = ₹15/km, Expected base fare = ₹3,000', () => {
  const settings = S({
    vehicleCategories: [{ key: 'sedan', label: 'Sedan', seats: 4, ratePerKmPaise: 1500, active: true }],
  });
  const input = {
    tripType: 'one-way',
    categoryKey: 'sedan',
    passengers: 2,
    stopsCount: 0,
    multiDayFlag: false,
    departureAt: new Date('2030-01-10T04:30:00Z'),
    returnAt: null,
    route: { outboundMeters: km(200), returnMeters: null, durationSeconds: 7200 },
  };
  const result = estimateTrip(input, settings);
  assert.equal(result.status, 'complete');
  assert.equal(result.lines[0].code, 'BASE_FARE');
  assert.equal(result.lines[0].amountPaise, 300000); // 300,000 paise = ₹3,000
  assert.equal(result.totalPaise, 300000);
});

test('Example B: Distance = 350 km, SUV approved rate = ₹18/km, Expected base fare = ₹6,300', () => {
  const settings = S({
    vehicleCategories: [{ key: 'suv', label: 'SUV', seats: 6, ratePerKmPaise: 2000, active: true }],
  });
  const input = {
    tripType: 'one-way',
    categoryKey: 'suv',
    passengers: 4,
    stopsCount: 0,
    multiDayFlag: false,
    departureAt: new Date('2030-01-10T04:30:00Z'),
    returnAt: null,
    route: { outboundMeters: km(350), returnMeters: null, durationSeconds: 12600 },
  };
  const result = estimateTrip(input, settings);
  assert.equal(result.status, 'complete');
  assert.equal(result.lines[0].code, 'BASE_FARE');
  assert.equal(result.lines[0].amountPaise, 630000); // 630,000 paise = ₹6,300
  assert.equal(result.totalPaise, 630000);
});

test('Example C: Round trip: Outbound = 200 km, Return = 200 km, Owner rate = ₹15/km, sum_of_legs billing: Expected base fare = ₹6,000', () => {
  const settings = S({
    roundTripBilling: 'sum_of_legs',
    vehicleCategories: [{ key: 'sedan', label: 'Sedan', seats: 4, ratePerKmPaise: 1500, active: true }],
  });
  const input = {
    tripType: 'round-trip',
    categoryKey: 'sedan',
    passengers: 2,
    stopsCount: 0,
    multiDayFlag: false,
    departureAt: new Date('2030-01-10T04:30:00Z'),
    returnAt: new Date('2030-01-10T14:00:00Z'),
    route: { outboundMeters: km(200), returnMeters: km(200), durationSeconds: 14400 },
  };
  const result = estimateTrip(input, settings);
  assert.equal(result.status, 'complete');
  assert.equal(result.lines[0].code, 'BASE_FARE');
  assert.equal(result.billableMeters, km(400));
  assert.equal(result.lines[0].amountPaise, 600000); // 600,000 paise = ₹6,000
  assert.equal(result.totalPaise, 600000);
});

// -------------------------------------------------------------
// REQUIRED SCENARIO TESTS FROM SECTION 12
// -------------------------------------------------------------
test('Scenario: No owner rate configured -> the approved rate still applies (rates are fixed in the backend)', () => {
  const settings = S({
    vehicleCategories: [{ key: 'sedan', label: 'Sedan', seats: 4, ratePerKmPaise: null, active: true }],
  });
  const input = {
    tripType: 'one-way',
    categoryKey: 'sedan',
    passengers: 2,
    stopsCount: 0,
    departureAt: new Date('2030-01-10T04:30:00Z'),
    route: { outboundMeters: km(200), returnMeters: null, durationSeconds: 7200 },
  };
  const result = estimateTrip(input, settings);
  assert.equal(result.status, 'complete');
  assert.equal(result.ratePerKmPaise, 1500);
  assert.equal(result.totalPaise, 300000);
});

test('Scenario: Missing route -> estimate unavailable, no numbers invented', () => {
  const settings = S();
  const input = {
    tripType: 'one-way',
    categoryKey: 'sedan',
    passengers: 2,
    stopsCount: 0,
    departureAt: new Date('2030-01-10T04:30:00Z'),
    route: null,
  };
  const result = estimateTrip(input, settings);
  assert.equal(result.status, 'unavailable');
  assert.equal(result.reasons[0].code, 'ROUTE_UNAVAILABLE');
  assert.equal(result.totalPaise, undefined);
});

test('Scenario: Invalid location -> rejected with validation error', async () => {
  const pub = makePublicController({ dbState: () => 'connected' });
  const badTrip = {
    tripType: 'one-way',
    pickup: null, // missing pickup
    destination: loc('Rajkot'),
    date: futureDate(5),
    time: '09:30',
    passengers: 2,
  };
  const res = await call(pub.estimate, { body: badTrip });
  assert.equal(res.code, 400);
  assert.equal(res.body.error, 'validation');
  assert.ok(res.body.errors.pickup);
});

test('Scenario: Round-trip route -> sums outbound and return legs without doubling one-way', () => {
  const settings = S({
    roundTripBilling: 'sum_of_legs',
    vehicleCategories: [{ key: 'sedan', label: 'Sedan', seats: 4, ratePerKmPaise: 1200, active: true }],
  });
  const input = {
    tripType: 'round-trip',
    categoryKey: 'sedan',
    passengers: 2,
    stopsCount: 0,
    departureAt: new Date('2030-01-10T04:30:00Z'),
    returnAt: new Date('2030-01-10T18:00:00Z'),
    route: { outboundMeters: km(180), returnMeters: km(190), durationSeconds: 14000 },
  };
  const result = estimateTrip(input, settings);
  assert.equal(result.status, 'complete');
  assert.equal(result.billableMeters, km(370)); // 180 + 190 km
  assert.equal(result.lines[0].amountPaise, 555000); // 370 * 15 = ₹5,550 (not 180 * 2 * 15 = ₹5,400)
});

test('Scenario: Multiple stops -> fare is the whole routed distance x rate; no per-stop charge is added', () => {
  const inputWithStops = {
    tripType: 'one-way',
    categoryKey: 'sedan',
    passengers: 2,
    stopsCount: 3,
    departureAt: new Date('2030-01-10T04:30:00Z'),
    route: { outboundMeters: km(150), returnMeters: null, durationSeconds: 6000 },
  };
  // Even when the owner has set an extra-stop charge (or left it undecided), the customer estimate adds nothing for stops
  for (const extra of [null, 0, 25000]) {
    const res = estimateTrip(inputWithStops, S({ extraStopChargePaise: extra }));
    assert.equal(res.status, 'complete');
    assert.ok(res.manualReviewReasons.includes('MULTI_STOP')); // the owner still reviews multi-stop requests
    assert.equal(res.lines.find((l) => l.code === 'EXTRA_STOPS'), undefined);
    assert.equal(res.totalPaise, 225000); // 150 km (stops included in the route) x Rs 15
  }
});

test('Scenario: Changed route after estimate -> quote cannot be accepted until revised', async () => {
  mm.reset();
  const client = fakeClient();
  const notify = (ev, ctx) => notifications.safeNotify(ev, ctx, { cfg: { provider: 'smtp', ownerEmail: 'owner@test.example' }, provider: { send: async () => ({ ok: true }) } });
  const w = {
    pub: makePublicController({ getRoute: async () => ({ ok: true, outboundMeters: km(200), durationSeconds: 7200, source: 'geoapify' }), notify }),
    pay: makePaymentController({ cfg, client: () => client, notify }),
    ops: makeOwnerOpsController({ cfg, client: () => client, notify }),
  };
  await call(owner.putSettings, { body: S({ vehicleCategories: [{ key: 'sedan', label: 'Sedan', seats: 4, ratePerKmPaise: 1000 }] }) });

  // Submit booking
  const subRes = await call(w.pub.submit, { body: { trip: { tripType: 'one-way', pickup: loc('Ahmedabad'), destination: loc('Vadodara'), date: futureDate(4), time: '10:00', passengers: 2, vehicle: 'sedan' }, contact: { name: 'Customer', phone: '9876543210' } } });
  assert.equal(subRes.code, 201);
  const ref = subRes.body.reference;
  const token = subRes.body.trackingToken;
  const booking = [...M('Booking').__store.values()].find((b) => b.reference === ref);

  // Owner issues quote
  const draft = await call(owner.createQuoteDraft, { params: { id: booking._id } });
  await call(owner.updateQuote, { params: { id: draft.body.quote._id }, body: { lineItems: draft.body.quote.lineItems, advanceRequiredPaise: 50000 } });
  await call(owner.issueQuote, { params: { id: draft.body.quote._id }, body: { noExpiry: true } });

  // Simulate route changed after quote on the current booking in store
  const bAfterQuote = M('Booking').__store.get(booking._id);
  bAfterQuote.routeChangedAfterQuote = true;
  M('Booking').__store.set(bAfterQuote._id, bAfterQuote);

  // Customer tries to accept quote -> rejected
  const acceptRes = await call(w.pub.respondToQuote, { params: { reference: ref }, body: { token, action: 'accept' } });
  assert.equal(acceptRes.code, 409);
  assert.equal(acceptRes.body.error, 'quote_needs_revision');
});

test('Scenario: Missing Razorpay credentials -> app handles gracefully, returns 503 payments_not_configured', async () => {
  mm.reset();
  const noKeysCfg = () => ({ keyId: '', keySecret: '', webhookSecret: '' });
  const w = {
    pub: makePublicController({ getRoute: async () => ({ ok: true, outboundMeters: km(200), durationSeconds: 7200, source: 'geoapify' }) }),
    pay: makePaymentController({ cfg: noKeysCfg }),
  };
  await call(owner.putSettings, { body: S() });

  const subRes = await call(w.pub.submit, { body: { trip: { tripType: 'one-way', pickup: loc('Ahmedabad'), destination: loc('Surat'), date: futureDate(5), time: '08:00', passengers: 3, vehicle: 'sedan' }, contact: { name: 'Test User', phone: '9876543210' } } });
  const orderRes = await call(w.pay.createOrder, { params: { reference: subRes.body.reference }, body: { token: subRes.body.trackingToken } });
  assert.equal(orderRes.code, 503);
  assert.equal(orderRes.body.error, 'payments_not_configured');
  assert.match(orderRes.body.message, /not set up yet/i);
});

test('Scenario: Successful sandbox/mock payment -> verified and recorded', async () => {
  mm.reset();
  const client = fakeClient();
  const notify = (ev, ctx) => notifications.safeNotify(ev, ctx, { cfg: { provider: 'smtp', ownerEmail: 'owner@test.example' }, provider: { send: async () => ({ ok: true }) } });
  const w = {
    pub: makePublicController({ getRoute: async () => ({ ok: true, outboundMeters: km(100), durationSeconds: 3600, source: 'geoapify' }), notify }),
    pay: makePaymentController({ cfg, client: () => client, notify }),
    ops: makeOwnerOpsController({ cfg, client: () => client, notify }),
  };
  await call(owner.putSettings, { body: S({ vehicleCategories: [{ key: 'sedan', label: 'Sedan', seats: 4, ratePerKmPaise: 1000 }] }) });

  const sub = await call(w.pub.submit, { body: { trip: { tripType: 'one-way', pickup: loc('CityA'), destination: loc('CityB'), date: futureDate(3), time: '11:00', passengers: 2, vehicle: 'sedan' }, contact: { name: 'Payer', phone: '9876543210' } } });
  const booking = [...M('Booking').__store.values()][0];
  const draft = await call(owner.createQuoteDraft, { params: { id: booking._id } });
  await call(owner.updateQuote, { params: { id: draft.body.quote._id }, body: { lineItems: draft.body.quote.lineItems, advanceRequiredPaise: 30000 } });
  await call(owner.issueQuote, { params: { id: draft.body.quote._id }, body: { noExpiry: true } });
  await call(w.pub.respondToQuote, { params: { reference: sub.body.reference }, body: { token: sub.body.trackingToken, action: 'accept' } });

  // Create order
  const ord = await call(w.pay.createOrder, { params: { reference: sub.body.reference }, body: { token: sub.body.trackingToken } });
  assert.equal(ord.code, 201);
  assert.equal(ord.body.amountPaise, 30000);

  // Verify signature
  const orderId = ord.body.orderId;
  const payId = 'pay_VALID123';
  const sig = hmac(SECRET, `${orderId}|${payId}`);
  const vRes = await call(w.pay.verify, { params: { reference: sub.body.reference }, body: { token: sub.body.trackingToken, razorpay_order_id: orderId, razorpay_payment_id: payId, razorpay_signature: sig } });
  assert.equal(vRes.code, 200);
  assert.equal(vRes.body.status, 'verified');

  const pRecord = [...M('Payment').__store.values()][0];
  assert.equal(pRecord.status, 'verified');
  assert.equal(pRecord.signatureVerified, true);
  assert.equal(pRecord.amountPaise, 30000);
});

test('Scenario: Failed payment & Invalid signature -> rejected safely without marking paid', async () => {
  mm.reset();
  const client = fakeClient();
  const w = {
    pub: makePublicController({ getRoute: async () => ({ ok: true, outboundMeters: km(100), durationSeconds: 3600, source: 'geoapify' }) }),
    pay: makePaymentController({ cfg, client: () => client }),
    ops: makeOwnerOpsController({ cfg, client: () => client }),
  };
  await call(owner.putSettings, { body: S({ vehicleCategories: [{ key: 'sedan', label: 'Sedan', seats: 4, ratePerKmPaise: 1000 }] }) });

  const sub = await call(w.pub.submit, { body: { trip: { tripType: 'one-way', pickup: loc('CityA'), destination: loc('CityB'), date: futureDate(3), time: '11:00', passengers: 2, vehicle: 'sedan' }, contact: { name: 'Payer', phone: '9876543210' } } });
  const booking = [...M('Booking').__store.values()][0];
  const draft = await call(owner.createQuoteDraft, { params: { id: booking._id } });
  await call(owner.updateQuote, { params: { id: draft.body.quote._id }, body: { lineItems: draft.body.quote.lineItems, advanceRequiredPaise: 30000 } });
  await call(owner.issueQuote, { params: { id: draft.body.quote._id }, body: { noExpiry: true } });
  await call(w.pub.respondToQuote, { params: { reference: sub.body.reference }, body: { token: sub.body.trackingToken, action: 'accept' } });

  const ord = await call(w.pay.createOrder, { params: { reference: sub.body.reference }, body: { token: sub.body.trackingToken } });
  const orderId = ord.body.orderId;

  // Invalid signature
  const badSig = 'tampered_signature_hex_12345';
  const badRes = await call(w.pay.verify, { params: { reference: sub.body.reference }, body: { token: sub.body.trackingToken, razorpay_order_id: orderId, razorpay_payment_id: 'pay_FAIL', razorpay_signature: badSig } });
  assert.equal(badRes.code, 400);
  assert.equal(badRes.body.error, 'invalid_signature');

  // Verify payment record is still 'created', NOT verified
  const pRecord = [...M('Payment').__store.values()][0];
  assert.equal(pRecord.status, 'created');
});

test('Scenario: Duplicate webhook -> handled idempotently without duplicate charges', async () => {
  mm.reset();
  const client = fakeClient();
  const w = {
    pub: makePublicController({ getRoute: async () => ({ ok: true, outboundMeters: km(100), durationSeconds: 3600, source: 'geoapify' }) }),
    pay: makePaymentController({ cfg, client: () => client }),
    ops: makeOwnerOpsController({ cfg, client: () => client }),
  };
  await call(owner.putSettings, { body: S({ vehicleCategories: [{ key: 'sedan', label: 'Sedan', seats: 4, ratePerKmPaise: 1000 }] }) });

  const sub = await call(w.pub.submit, { body: { trip: { tripType: 'one-way', pickup: loc('CityA'), destination: loc('CityB'), date: futureDate(3), time: '11:00', passengers: 2, vehicle: 'sedan' }, contact: { name: 'Payer', phone: '9876543210' } } });
  const booking = [...M('Booking').__store.values()][0];
  const draft = await call(owner.createQuoteDraft, { params: { id: booking._id } });
  await call(owner.updateQuote, { params: { id: draft.body.quote._id }, body: { lineItems: draft.body.quote.lineItems, advanceRequiredPaise: 30000 } });
  await call(owner.issueQuote, { params: { id: draft.body.quote._id }, body: { noExpiry: true } });
  await call(w.pub.respondToQuote, { params: { reference: sub.body.reference }, body: { token: sub.body.trackingToken, action: 'accept' } });
  const ord = await call(w.pay.createOrder, { params: { reference: sub.body.reference }, body: { token: sub.body.trackingToken } });

  const evt = { event: 'payment.captured', payload: { payment: { entity: { id: 'pay_HOOK1', order_id: ord.body.orderId, amount: 30000, currency: 'INR', method: 'upi' } } } };
  const raw = Buffer.from(JSON.stringify(evt));
  const sig = hmac(WH, raw);

  // First webhook
  const r1 = await call(w.pay.webhook, { rawBody: raw, headers: { 'x-razorpay-signature': sig } });
  assert.equal(r1.code, 200);
  assert.equal(r1.body.ok, true);

  // Duplicate webhook delivery
  const r2 = await call(w.pay.webhook, { rawBody: raw, headers: { 'x-razorpay-signature': sig } });
  assert.equal(r2.code, 200);
  assert.equal(r2.body.duplicate, true);
});

test('Scenario: Refund pending -> processing status; Refund completed -> completed status', async () => {
  mm.reset();
  const client = fakeClient();
  const w = {
    pub: makePublicController({ getRoute: async () => ({ ok: true, outboundMeters: km(100), durationSeconds: 3600, source: 'geoapify' }), notify: () => {} }),
    pay: makePaymentController({ cfg, client: () => client, notify: () => {} }),
    ops: makeOwnerOpsController({ cfg, client: () => client, notify: () => {} }),
  };
  await call(owner.putSettings, { body: S({ vehicleCategories: [{ key: 'sedan', label: 'Sedan', seats: 4, ratePerKmPaise: 1000 }] }) });

  const sub = await call(w.pub.submit, { body: { trip: { tripType: 'one-way', pickup: loc('CityA'), destination: loc('CityB'), date: futureDate(3), time: '11:00', passengers: 2, vehicle: 'sedan' }, contact: { name: 'Payer', phone: '9876543210' } } });
  const booking = [...M('Booking').__store.values()][0];
  const draft = await call(owner.createQuoteDraft, { params: { id: booking._id } });
  await call(owner.updateQuote, { params: { id: draft.body.quote._id }, body: { lineItems: draft.body.quote.lineItems, advanceRequiredPaise: 30000 } });
  await call(owner.issueQuote, { params: { id: draft.body.quote._id }, body: { noExpiry: true } });
  await call(w.pub.respondToQuote, { params: { reference: sub.body.reference }, body: { token: sub.body.trackingToken, action: 'accept' } });
  const ord = await call(w.pay.createOrder, { params: { reference: sub.body.reference }, body: { token: sub.body.trackingToken } });
  await call(w.pay.verify, { params: { reference: sub.body.reference }, body: { token: sub.body.trackingToken, razorpay_order_id: ord.body.orderId, razorpay_payment_id: 'pay_REFUND', razorpay_signature: hmac(SECRET, `${ord.body.orderId}|pay_REFUND`) } });

  const payment = [...M('Payment').__store.values()][0];

  // Set gateway to leave refund as pending
  client.refundStatus = 'pending';
  const rf = await call(w.ops.createRefund, { params: { id: payment._id }, body: { amountPaise: 15000, note: 'Partial refund' } });
  assert.equal(rf.code, 201);
  assert.equal(rf.body.refund.status, 'approved');

  // Process refund -> stays 'processing' while pending at gateway
  const proc = await call(w.ops.processRefund, { params: { id: rf.body.refund._id } });
  assert.equal(proc.body.refund.status, 'processing');

  // Gateway webhook arrives: refund.processed -> completed
  const refundEvt = { event: 'refund.processed', payload: { refund: { entity: { id: 'rfnd_REQ1', payment_id: 'pay_REFUND', amount: 15000, status: 'processed' } } } };
  const raw = Buffer.from(JSON.stringify(refundEvt));
  const sig = hmac(WH, raw);
  const hookRes = await call(w.pay.webhook, { rawBody: raw, headers: { 'x-razorpay-signature': sig } });
  assert.equal(hookRes.code, 200);

  const updatedRefund = M('Refund').__store.get(rf.body.refund._id);
  assert.equal(updatedRefund.status, 'completed');
  assert.ok(updatedRefund.completedAt);
});
