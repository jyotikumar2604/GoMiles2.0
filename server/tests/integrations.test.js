// Razorpay helpers, notification delivery and Google 403 diagnostics. All external services are FAKES.
const test = require('node:test'); const assert = require('node:assert/strict'); const crypto = require('crypto');
const rz = require('../src/services/razorpay'); const notifications = require('../src/services/notifications'); const { getRoute, clearCache } = require('../src/services/routeService');
const { summarize, refundable, statusAfterRefunds } = require('../src/services/paymentRules');
const { loc } = require('./helpers');
const independent = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex'); // computed here, NOT by the code under test

test('checkout signature = HMAC-SHA256(order_id|payment_id) with the key secret; every tampering is rejected', () => {
  const secret = 'k_secret', sig = independent(secret, 'order_1|pay_1');
  assert.equal(rz.verifyCheckoutSignature({ orderId: 'order_1', paymentId: 'pay_1', signature: sig, secret }), true);
  for (const bad of [{ orderId: 'order_2' }, { paymentId: 'pay_2' }, { signature: sig.slice(0, -1) + (sig.endsWith('0') ? '1' : '0') }, { signature: '' }, { signature: undefined }, { signature: sig + 'aa' }, { secret: 'other' }, { secret: '' }, { orderId: '' }])
    assert.equal(rz.verifyCheckoutSignature({ orderId: 'order_1', paymentId: 'pay_1', signature: sig, secret, ...bad }), false, JSON.stringify(bad));
});
test('webhook signature = HMAC-SHA256(raw body) with the webhook secret; a re-serialised body does NOT verify', () => {
  const raw = Buffer.from('{"event":"payment.captured","payload":{}}'), sig = independent('wh', raw);
  assert.equal(rz.verifyWebhookSignature(raw, sig, 'wh'), true); assert.equal(rz.verifyWebhookSignature(raw, sig, 'nope'), false); assert.equal(rz.verifyWebhookSignature(raw, sig, ''), false);
  assert.equal(rz.verifyWebhookSignature(Buffer.from('{"event": "payment.captured","payload":{}}'), sig, 'wh'), false); // one extra space = different bytes
  assert.equal(rz.verifyWebhookSignature(null, sig, 'wh'), false); assert.equal(rz.verifyWebhookSignature(raw, undefined, 'wh'), false);
});
test('client: sends Basic auth to the right URLs with the exact amount; maps failures; never returns or logs the secret', async () => {
  const seen = []; const mk = (resp) => rz.makeClient({ keyId: 'rzp_test_ID', keySecret: 'SECRETVALUE', fetchImpl: async (url, o) => { seen.push({ url, o, body: JSON.parse(o.body) }); return resp; } });
  const good = await mk({ ok: true, status: 200, json: async () => ({ id: 'order_9', status: 'created' }) }).createOrder({ amountPaise: 50000, receipt: 'B-1-A1', notes: { booking: 'B-1' } });
  assert.equal(good.ok, true); assert.equal(seen[0].url, 'https://api.razorpay.com/v1/orders'); assert.equal(seen[0].body.amount, 50000); assert.equal(seen[0].body.currency, 'INR');
  assert.equal(seen[0].o.headers.Authorization, 'Basic ' + Buffer.from('rzp_test_ID:SECRETVALUE').toString('base64')); assert.equal(JSON.stringify(good).includes('SECRETVALUE'), false);
  await mk({ ok: true, status: 200, json: async () => ({ id: 'rfnd_1', status: 'processed' }) }).refund({ paymentId: 'pay/../x', amountPaise: 100 }); assert.match(seen[1].url, /\/payments\/pay%2F\.\.%2Fx\/refund$/);
  for (const [status, reason] of [[401, 'auth_error'], [400, 'bad_request'], [429, 'rate_limited'], [503, 'api_error']]) { const r = await mk({ ok: false, status, json: async () => ({ error: { description: 'oops rzp_live_ABC123 detail' } }) }).createOrder({ amountPaise: 100 }); assert.equal(r.reason, reason); assert.equal(JSON.stringify(r).includes('rzp_live'), false); }
  assert.equal((await rz.makeClient({ keyId: 'a', keySecret: 'b', fetchImpl: async () => { throw new Error('ECONNRESET'); } }).createOrder({ amountPaise: 100 })).reason, 'network');
  assert.equal((await rz.makeClient({ keyId: '', keySecret: '' }).createOrder({ amountPaise: 100 })).reason, 'not_configured'); assert.equal(rz.isConfigured({ keyId: 'a', keySecret: '' }), false);
});
test('money rules: paid, refunded, outstanding and refundable amounts are computed from verified records only', () => {
  const q = { totalPaise: 200000, advanceRequiredPaise: 50000 };
  const pays = [{ _id: 'p1', status: 'verified', amountPaise: 50000 }, { _id: 'p2', status: 'created', amountPaise: 99999 }, { _id: 'p3', status: 'failed', amountPaise: 99999 }];
  const s = summarize({ quote: q, payments: pays }); assert.equal(s.paidPaise, 50000); assert.equal(s.outstandingPaise, 150000); assert.equal(s.advanceSatisfied, true);
  assert.equal(summarize({ quote: { totalPaise: 1000, advanceRequiredPaise: null }, payments: [] }).advanceSatisfied, false);
  assert.equal(summarize({ quote: { totalPaise: 1000, advanceRequiredPaise: 0 }, payments: [] }).advanceSatisfied, true);
  const refs = [{ paymentId: 'p1', status: 'completed', approvedAmountPaise: 10000 }, { paymentId: 'p1', status: 'processing', approvedAmountPaise: 5000 }, { paymentId: 'p1', status: 'denied', approvedAmountPaise: 30000 }, { paymentId: 'p1', status: 'failed', approvedAmountPaise: 30000 }];
  assert.equal(refundable(pays[0], refs), 35000); assert.equal(summarize({ quote: q, payments: pays, refunds: refs }).refundedPaise, 10000);
  assert.equal(statusAfterRefunds(pays[0], refs), 'partially_refunded'); assert.equal(statusAfterRefunds(pays[0], [{ paymentId: 'p1', status: 'completed', approvedAmountPaise: 50000 }]), 'refunded'); assert.equal(statusAfterRefunds(pays[0], []), 'verified');
});

const store = () => { const s = { rows: [] }; s.create = async (d) => { s.rows.push({ ...d, save: async () => {} }); return s.rows[s.rows.length - 1]; }; s.findRetryable = async (now, max) => s.rows.filter((r) => r.status === 'failed' && r.attempts < max && r.nextAttemptAt <= now); return s; };
test('notifications: with no channel the message is RECORDED as skipped (never lost, never faked as sent)', async () => {
  const st = store(); const d = await notifications.notify('quote_issued', { reference: 'B-1', route: 'A to B', totalPaise: 200000, advancePaise: 50000, customerEmail: 'c@x.co' }, { cfg: { provider: 'none', ownerEmail: 'o@x.co' }, store: st, provider: null });
  assert.equal(d.status, 'skipped'); assert.match(d.lastError, /No notification channel/); assert.match(d.body, /\u20B92,000/); assert.match(d.body, /Tolls are not included/);
  const noEmail = await notifications.notify('quote_issued', { reference: 'B-1', route: 'x', totalPaise: 1 }, { cfg: { provider: 'smtp', ownerEmail: '' }, store: st, provider: { send: async () => ({ ok: true }) } }); assert.match(noEmail.lastError, /no email/);
  const noOwner = await notifications.notify('new_request', { reference: 'B-1', route: 'x', when: 'now', passengers: 1 }, { cfg: { provider: 'smtp', ownerEmail: '' }, store: st, provider: { send: async () => ({ ok: true }) } }); assert.match(noOwner.lastError, /OWNER_NOTIFY_EMAIL/);
});
test('notifications: sent, failed and retried (max 3 attempts); a failing provider never throws into the booking flow', async () => {
  const st = store(); let ok = false, calls = 0; const provider = { send: async () => { calls++; return ok ? { ok: true } : { ok: false, error: 'smtp down' }; } };
  let t = new Date('2030-01-01T00:00:00Z'); const deps = { cfg: { provider: 'smtp', ownerEmail: 'o@x.co' }, store: st, provider, now: () => t };
  const d = await notifications.notify('new_request', { reference: 'B-1', route: 'A to B', when: 'soon', passengers: 2 }, deps); assert.equal(d.status, 'failed'); assert.equal(d.attempts, 1); assert.ok(d.nextAttemptAt > t);
  assert.equal((await notifications.retryFailed(deps)).retried, 0); // not due yet
  t = new Date(t.getTime() + 10 * 60000); ok = true; assert.deepEqual(await notifications.retryFailed(deps), { retried: 1, sent: 1 }); assert.equal(d.status, 'sent');
  ok = false; const f = await notifications.notify('new_request', { reference: 'B-2', route: 'x', when: 'x', passengers: 1 }, deps);
  for (let i = 0; i < 5; i++) { t = new Date(t.getTime() + 60 * 60000); await notifications.retryFailed(deps); } assert.equal(f.attempts, 3); assert.equal(f.status, 'failed'); // stops after 3 tries
  const boom = { cfg: { provider: 'smtp', ownerEmail: 'o@x.co' }, store: { create: async () => { throw new Error('db down mongodb://u:p@h/x'); } }, provider };
  const warn = console.warn; let logged = ''; console.warn = (...a) => { logged += a.join(' '); };
  assert.equal(await notifications.safeNotify('new_request', { reference: 'B', route: 'x', when: 'x', passengers: 1 }, boom), null); console.warn = warn; assert.equal(logged.includes('u:p@'), false);
});
test('smtp provider: sends through the transport; reports transport errors without secrets; unknown events are refused', async () => {
  const sent = []; const p = notifications.makeProvider({ provider: 'smtp', from: 'GoMiles <no-reply@x.co>', smtpUrl: 'smtps://u:pw@h' }, { transport: { sendMail: async (m) => { sent.push(m); } } });
  assert.deepEqual(await p.send({ to: 'a@b.co', subject: 'S', text: 'T' }), { ok: true }); assert.equal(sent[0].from, 'GoMiles <no-reply@x.co>');
  const bad = notifications.makeProvider({ provider: 'smtp', smtpUrl: 'x' }, { transport: { sendMail: async () => { throw new Error('auth failed for mongodb://u:p@h/db'); } } }); const r = await bad.send({ to: 'a@b.co', subject: 'S', text: 'T' }); assert.equal(r.ok, false); assert.equal(r.error.includes('u:p@'), false);
  assert.equal(notifications.makeProvider({ provider: 'none' }), null); assert.throws(() => notifications.render('nope', {}), /Unknown notification event/);
});

test('Geoapify 403: diagnostics redact the server key', async () => {
  clearCache(); const KEY = 'geoapify-secret-key';
  const f = async () => ({ ok: false, status: 403, json: async () => ({ message: `Permission denied for key ${KEY}` }) });
  const warn = console.warn; let logged = ''; console.warn = (...a) => { logged += a.join(' '); };
  const r = await getRoute({ pickup: loc('A'), destination: loc('B'), stops: [], tripType: 'one-way' }, { apiKey: KEY, fetchImpl: f, wait: async () => {} }); console.warn = warn;
  assert.equal(r.reason, 'auth_error'); assert.equal(JSON.stringify(r).includes(KEY), false); assert.equal(logged.includes(KEY), false);
});
