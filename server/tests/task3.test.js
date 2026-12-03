// Task 3 checks. Run with fakes: there is no MongoDB, Express or internet in the test environment.
require('./support/memoryMongoose').install();
const test = require('node:test'); const assert = require('node:assert/strict');
const redact = require('../src/utils/redact');
const { clean } = require('../src/utils/sanitize');
const { connectDB, dbState } = require('../src/db');
const { canTransition, isTerminal } = require('../src/services/bookingStatus');
const { errorHandler } = require('../src/middleware/errorHandler');
const { makePublicController, createWithUniqueReference } = require('../src/controllers/publicController');
const { completeSettings: S, futureDate, fakeRes, km, loc } = require('./helpers');

const route = (m = 200) => ({ ok: true, source: 'geoapify', provider: 'geoapify_routing', fetchedAt: new Date(), outboundMeters: km(m), returnMeters: null, durationSeconds: 9000 });
const body = (o = {}) => ({ pickup: loc('A'), destination: loc('B'), tripType: 'one-way', date: futureDate(5), time: '09:30', passengers: 3, vehicle: 'sedan', ...o });
const contact = { name: 'Test', phone: '9876543210' };
const ctl = (o = {}) => makePublicController({ getSettings: async () => S(), getRoute: async () => route(), dbState: () => 'connected', ...o });
const call = async (fn, req) => { const res = fakeRes(); await fn({ body: {}, query: {}, params: {}, ...req }, res); return res; };
const store = () => { const s = { booking: null }; return { s, deps: { upsertCustomer: async (c) => ({ _id: 'c1', ...c }), createBooking: async (d) => { s.booking = { ...d, save: async () => {} }; return s.booking; }, findBooking: async (r) => (s.booking && s.booking.reference === r ? s.booking : null), findQuote: async () => null } }; };

// 2 + 3: health and database connection safety
test('health: 200 when the database is connected, 503 "degraded" when it is not, and no secrets either way', async () => {
  const up = await call(ctl().health, {}); assert.equal(up.code, 200); assert.equal(up.body.database, 'connected');
  const down = await call(ctl({ dbState: () => 'disconnected' }).health, {}); assert.equal(down.code, 503); assert.equal(down.body.status, 'degraded');
  assert.equal(/mongodb|password|key/i.test(JSON.stringify(down.body)), false);
});
test('connectDB: missing URI gives a clear message; a failed connection never leaks the connection string or password', async () => {
  await assert.rejects(() => connectDB(''), /MONGODB_URI is not set/);
  const fake = { connection: { on() {} }, connect: async () => { throw Object.assign(new Error('failed for mongodb+srv://owner:SuperSecret@cluster0.abc.mongodb.net/db'), { name: 'MongoServerSelectionError' }); } };
  await assert.rejects(() => connectDB('mongodb+srv://owner:SuperSecret@cluster0.abc.mongodb.net/db', fake), (e) => { assert.equal(e.safe, true); assert.equal(/SuperSecret|owner:/.test(e.message), false); assert.match(e.message, /Could not connect/); return true; });
  assert.equal(redact('x mongodb://u:p@h/db y'), 'x mongodb://[redacted] y');
  assert.equal(dbState({ connection: { readyState: 1 } }), 'connected'); assert.equal(dbState({ connection: { readyState: 0 } }), 'disconnected');
});

// 5, 6, 7: invalid bookings rejected
test('invalid bookings are rejected and nothing is saved: missing fields, bad passengers, round trip without return', async () => {
  const { s, deps } = store(); const c = ctl(deps);
  for (const [name, trip] of [['no pickup', body({ pickup: '' })], ['0 passengers', body({ passengers: 0 })], ['negative passengers', body({ passengers: -2 })], ['too many', body({ passengers: 21 })],
    ['fractional', body({ passengers: 2.5 })], ['text passengers', body({ passengers: 'many' })], ['bad type', body({ tripType: 'weekly' })], ['past date', body({ date: '2020-01-01' })],
    ['round trip, no return', body({ tripType: 'round-trip' })], ['return before departure', body({ tripType: 'round-trip', returnDate: futureDate(4), returnTime: '10:00' })]]) {
    const res = await call(c.submit, { body: { trip, contact } }); assert.equal(res.code, 400, name); assert.equal(s.booking, null, name);
  }
  const rt = await call(c.submit, { body: { trip: body({ tripType: 'round-trip', returnDate: futureDate(6), returnTime: '10:00' }), contact } });
  assert.equal(rt.code, 201); assert.equal(s.booking.tripDays, 2);
});
test('a valid request is accepted as PENDING with derived days and audit info', async () => {
  const { s, deps } = store(); const res = await call(ctl(deps).submit, { body: { trip: body(), contact } });
  assert.equal(res.code, 201); assert.equal(s.booking.status, 'pending'); assert.equal(s.booking.tripDays, 1); assert.equal(s.booking.createdBy, 'customer');
});

// 8 + 9: distance rule and no fabricated estimate
test('maximum distance applies when trustworthy route data exists; request still goes to the owner for review', async () => {
  const far = ctl({ getRoute: async () => route(1001), ...store().deps });
  const est = await call(far.estimate, { body: body() });
  assert.equal(est.body.estimate.status, 'unavailable'); assert.equal(est.body.estimate.reasons[0].code, 'OUT_OF_RANGE'); assert.equal(est.body.fareEstimate, null);
  const { s, deps } = store(); const sub = await call(ctl({ ...deps, getRoute: async () => route(1001) }).submit, { body: { trip: body(), contact } });
  assert.equal(sub.code, 201); assert.ok(s.booking.manualReviewReasons.includes('OUT_OF_RANGE'));
  const limit = await call(ctl({ getSettings: async () => S({ maxOneWayKm: 500 }) }).estimate, { body: body() }); assert.equal(limit.body.fareEstimate, 3000); // 200 km is within a lower configured limit
  assert.equal((await call(ctl({ getSettings: async () => S({ maxOneWayKm: 100 }) }).estimate, { body: body() })).body.fareEstimate, null); // the limit is configurable
});
test('missing owner pricing configuration does not block the estimate: approved rates and built-in categories apply', async () => {
  for (const settings of [null, S({ vehicleCategories: [] }), S({ vehicleCategories: [{ key: 'sedan', label: 'Sedan', seats: 4, ratePerKmPaise: null }] })]) {
    const r = await call(ctl({ getSettings: async () => settings }).estimate, { body: body() }); assert.equal(r.body.fareEstimate, 3000);
  }
});
test('no usable route -> no fare even though rates are fixed', async () => {
  const r = await call(ctl({ getRoute: async () => ({ ok: false, reason: 'no_route' }) }).estimate, { body: body() }); assert.equal(r.body.fareEstimate, null); assert.equal(r.body.estimate.status, 'unavailable');
});

// 10: identifiers and injection
test('junk references, tokens and operator-injection attempts are all handled as plain "not found"', async () => {
  const { s, deps } = store(); const c = ctl(deps); await call(c.submit, { body: { trip: body(), contact } });
  for (const [ref, token] of [['$ne', 'x'], ['A'.repeat(5000), 'x'], [s.booking.reference, { $ne: '' }], [s.booking.reference, ['a']], [s.booking.reference, undefined], ['../../etc', 'x']]) {
    const r = await call(c.getBooking, { params: { reference: ref }, query: { token } }); assert.equal(r.code, 404);
  }
  assert.deepEqual(clean({ a: 1, $where: 'x', 'b.c': 2, n: { $gt: 1, ok: [{ $x: 1, y: 2 }] } }), { a: 1, n: { ok: [{ y: 2 }] } });
});
test('duplicate booking reference: retried with a new reference; other errors are not hidden; gives up after 3 tries', async () => {
  let n = 0; const dup = () => Object.assign(new Error('E11000 duplicate key index: reference_1'), { code: 11000 });
  const ok = await createWithUniqueReference(async (d) => { if (n++ === 0) throw dup(); return d; }, { reference: 'B-1' }, () => 'B-2'); assert.equal(ok.reference, 'B-2');
  await assert.rejects(() => createWithUniqueReference(async () => { throw new Error('disk full'); }, {}, () => 'x'), /disk full/);
  await assert.rejects(() => createWithUniqueReference(async () => { throw dup(); }, {}, () => 'x'), /unique booking reference/);
});

// status rules and public vehicle data
test('status moves: completed can never return to pending; nothing skips to confirmed; terminal states stay terminal', () => {
  assert.equal(canTransition('completed', 'pending'), false); assert.equal(canTransition('cancelled', 'pending'), false);
  assert.equal(canTransition('pending', 'confirmed'), false); assert.equal(canTransition('quoted', 'confirmed'), false);
  assert.equal(canTransition('pending', 'quoted'), true); assert.equal(canTransition('quoted', 'accepted'), true); assert.equal(canTransition('accepted', 'confirmed'), true);
  assert.equal(canTransition('quoted', 'pending'), true); // customer declined
  for (const t of ['completed', 'cancelled', 'rejected', 'expired']) assert.equal(isTerminal(t), true);
});
test('public vehicle endpoints expose display fields only, hide inactive vehicles and reject bad ids', async () => {
  const v = { _id: 'a'.repeat(24), displayName: 'Demo car', categoryKey: 'sedan', seats: 4, status: 'active', registrationNumber: 'GJ01SECRET', notes: 'private' };
  const c = ctl({ listVehicles: async () => [v], findVehicle: async (id) => (id === v._id ? v : id === 'b'.repeat(24) ? { ...v, status: 'maintenance' } : null) });
  const list = await call(c.listVehicles, {}); assert.equal(JSON.stringify(list.body).includes('SECRET'), false); assert.equal(list.body.vehicles[0].seats, 4);
  assert.equal((await call(c.getVehicle, { params: { id: v._id } })).code, 200); assert.equal(JSON.stringify((await call(c.getVehicle, { params: { id: v._id } })).body).includes('private'), false);
  for (const id of ['nope', '$ne', 'b'.repeat(24), 'c'.repeat(24)]) assert.equal((await call(c.getVehicle, { params: { id } })).code, 404, id);
});
test('error handler: deliberate conflicts are shown, unexpected errors are not leaked', () => {
  const r1 = fakeRes(); errorHandler(Object.assign(new Error('A booking cannot move from completed to pending.'), { status: 409, expose: true }), {}, r1, () => {}); assert.equal(r1.code, 409); assert.match(r1.body.message, /cannot move/);
  const r2 = fakeRes(); const orig = console.error; console.error = () => {}; errorHandler(new Error('secret db detail mongodb://u:p@h'), {}, r2, () => {}); console.error = orig;
  assert.equal(r2.code, 500); assert.equal(JSON.stringify(r2.body).includes('secret'), false);
});
