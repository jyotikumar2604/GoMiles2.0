// API-level checks for automatic distance-based fares and intermediate stops. Real controller code, FAKE route service and database.
// The fake route follows the places in order (pickup > stops > destination) so adding, removing or editing a stop really changes the distance.
require('./support/memoryMongoose').install();
const test = require('node:test'); const assert = require('node:assert/strict');
const { makePublicController } = require('../src/controllers/publicController');
const { completeSettings: S, futureDate, fakeRes, loc } = require('./helpers');
const { verifySelection } = require('../src/services/placeSelection');
// As in production once the Geoapify key is set: every place must carry a server-issued signature.
// const strictVerify = (trip) => [trip.pickup, trip.destination, ...(trip.stops || [])].every((p) => verifySelection(p, 'test-geoapify-key'));
const strictVerify = (trip) => [trip.pickup, trip.destination, ...(trip.stops || [])].every((p) => verifySelection(p, require('../src/config').geoapifyApiKey || 'test-geoapify-key'));

const hav = (a, b) => { const R = 6371000, r = (x) => (x * Math.PI) / 180, dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)) * 1.3; };
const leg = (pts) => Math.round(pts.slice(1).reduce((t, p, i) => t + hav(pts[i], p), 0));
let routeCalls = [];
const fakeRoute = async (trip) => {
  routeCalls.push(trip); const stops = trip.stops || [];
  const out = leg([trip.pickup, ...stops, trip.destination]);
  const ret = trip.tripType === 'round-trip' ? leg([trip.destination, ...[...stops].reverse(), trip.pickup]) + 1000 : null; // the real return route is not assumed identical
  return { ok: true, source: 'geoapify', provider: 'geoapify_routing', fetchedAt: new Date(), outboundMeters: out, returnMeters: ret, durationSeconds: 7200 };
};
const A = loc('Muradnagar'), B = loc('Delhi'), G = loc('Ghaziabad'), M = loc('Meerut'), J = loc('Jaipur');
const body = (o = {}) => ({ pickup: A, destination: B, stops: [], tripType: 'one-way', date: futureDate(5), time: '09:30', passengers: 2, vehicle: 'sedan', ...o });
const ctl = (o = {}) => makePublicController({ getSettings: async () => S({ vehicleCategories: [{ key: 'sedan', label: 'Sedan', seats: 4 }, { key: 'suv', label: 'SUV', seats: 5 }, { key: 'group', label: 'Larger group', seats: 12 }, { key: 'van', label: 'Van', seats: 14 }] }), getRoute: fakeRoute, ...o });
const call = async (fn, req) => { const res = fakeRes(); await fn({ body: {}, query: {}, params: {}, ...req }, res); return res; };
const est = async (b, o) => (await call(ctl(o).estimate, { body: b })).body;
const km1 = (m) => Math.round(m / 100) / 10;
const rupees = (km, rate) => Math.round(km * rate * 100) / 100;

test('each vehicle category gets its approved rate on the same server-calculated distance', async () => {
  const fares = {}; let distance;
  for (const v of ['sedan', 'suv', 'group', 'van']) { const r = await est(body({ vehicle: v })); fares[v] = r.fareEstimate; distance = r.estimate.billableKm; }
  assert.deepEqual(fares, { sedan: rupees(distance, 15), suv: rupees(distance, 18), group: rupees(distance, 20), van: rupees(distance, 25) });
});
test('one-way fare = server distance x rate; response shows rate, distance and INR', async () => {
  const r = await est(body());
  assert.equal(r.estimate.ratePerKmPaise, 1500); assert.equal(r.estimate.currency, 'INR'); assert.equal(r.estimate.category.key, 'sedan'); assert.equal(r.fareEstimate, rupees(r.distanceKm, 15));
  assert.equal(r.estimate.returnKm, null);
});
test('round trip: outbound + actual return, each shown, total billed once', async () => {
  const r = await est(body({ tripType: 'round-trip', returnDate: futureDate(5), returnTime: '20:00' }));
  assert.ok(r.returnLegKm > r.outboundKm); // the fake return route is 1 km longer
  assert.equal(r.distanceKm, Math.round((r.outboundKm + r.returnLegKm) * 10) / 10); assert.equal(r.fareEstimate, rupees(r.estimate.outboundKm + r.estimate.returnKm, 15));
});
test('intermediate stops: the route goes pickup > stop 1 > stop 2 > destination and the whole distance is billed', async () => {
  routeCalls = [];
  const r = await est(body({ stops: [G, M] }));
  assert.deepEqual(routeCalls[0].stops.map((s) => s.label), ['Ghaziabad', 'Meerut']);
  const expectedKm = km1(leg([A, G, M, B])); assert.equal(r.distanceKm, expectedKm); assert.equal(r.fareEstimate, rupees(expectedKm, 15));
  assert.equal(r.estimate.stopsCount, 2); assert.deepEqual(r.trip.stops, ['Ghaziabad', 'Meerut']);
});
test('adding a stop updates the distance and fare', async () => {
  const before = await est(body()), after = await est(body({ stops: [J] }));
  assert.notEqual(before.fareEstimate, after.fareEstimate); assert.ok(after.distanceKm > before.distanceKm);
});
test('removing a stop updates the distance and fare', async () => {
  const two = await est(body({ stops: [J, G] })), one = await est(body({ stops: [J] }));
  assert.equal(two.distanceKm, km1(leg([A, J, G, B]))); assert.equal(one.distanceKm, km1(leg([A, J, B]))); assert.notEqual(two.fareEstimate, one.fareEstimate);
});
test('editing a stop updates the distance and fare', async () => {
  const a = await est(body({ stops: [G] })), b = await est(body({ stops: [J] }));
  assert.notEqual(a.distanceKm, b.distanceKm); assert.notEqual(a.fareEstimate, b.fareEstimate);
});
test('reordering stops is a different route and is recalculated, never reused', async () => {
  const x = await est(body({ stops: [G, J] })), y = await est(body({ stops: [J, G] }));
  assert.equal(x.distanceKm, km1(leg([A, G, J, B]))); assert.equal(y.distanceKm, km1(leg([A, J, G, B]))); assert.notEqual(x.distanceKm, y.distanceKm);
});
test('round trip with stops: return leg uses the reversed stops, nothing counted twice', async () => {
  routeCalls = [];
  const r = await est(body({ tripType: 'round-trip', returnDate: futureDate(5), returnTime: '20:00', stops: [G, M] }));
  assert.equal(r.outboundKm, km1(leg([A, G, M, B]))); assert.equal(r.returnLegKm, km1(leg([B, M, G, A]) + 1000));
  assert.equal(r.fareEstimate, rupees(r.estimate.outboundKm + r.estimate.returnKm, 15));
});
test('changing the vehicle changes the fare for the same trip', async () => {
  const s = await est(body({ vehicle: 'sedan' })), u = await est(body({ vehicle: 'suv' }));
  assert.equal(s.distanceKm, u.distanceKm); assert.ok(u.fareEstimate > s.fareEstimate); assert.equal(u.estimate.ratePerKmPaise, 1800);
});
test('no vehicle selected: no single fare; every category is listed with its own approved fare', async () => {
  const r = await est(body({ vehicle: '' }));
  assert.equal(r.fareEstimate, null); assert.equal(r.estimate, null);
  assert.deepEqual(r.estimates.map((e) => [e.categoryKey, e.ratePerKmPaise]), [['sedan', 1500], ['suv', 1800], ['group', 2000], ['van', 2500]]);
  assert.ok(r.estimates.every((e) => e.status === 'complete' && e.totalPaise > 0));
});
test('an unknown vehicle is refused, not treated as "no preference"', async () => {
  const res = await call(ctl().estimate, { body: body({ vehicle: 'hoverboard' }) }); assert.equal(res.code, 400); assert.ok(res.body.errors.vehicle);
});
test('invalid or incomplete routes cannot produce a fare', async () => {
  for (const route of [{ ok: false, reason: 'no_route' }, { ok: false, reason: 'not_configured' }, { ok: true, outboundMeters: 0, returnMeters: null }, { ok: true, outboundMeters: NaN }]) {
    const r = await est(body(), { getRoute: async () => route }); assert.equal(r.fareEstimate, null); assert.notEqual(r.estimate && r.estimate.status, 'complete');
  }
  const noReturn = await est(body({ tripType: 'round-trip', returnDate: futureDate(5), returnTime: '20:00' }), { getRoute: async () => ({ ok: true, outboundMeters: 50000, returnMeters: null, durationSeconds: 1 }) });
  assert.equal(noReturn.fareEstimate, null);
});
test('unselected, unsigned or tampered places are rejected before any fare', async () => {
  assert.equal((await call(ctl({ verifyTrip: strictVerify }).estimate, { body: body() })).code, 200); // properly signed places pass
  for (const pickup of [{ placeId: 'x', label: 'Typed text' }, { ...A, lat: A.lat + 1 }, { ...A, selectionToken: 'f'.repeat(64) }]) {
    const res = await call(ctl({ verifyTrip: strictVerify }).estimate, { body: body({ pickup }) }); assert.equal(res.code, 400); assert.equal(res.body.fareEstimate, undefined);
  }
  const bad = await call(ctl({ verifyTrip: strictVerify }).estimate, { body: body({ stops: [{ placeId: 'y', label: 'Not a real selection' }] }) }); assert.equal(bad.code, 400);
});
test('browser-submitted distance, fare and rate are ignored', async () => {
  const honest = await est(body()), fake = await est(body({ distanceKm: 1, fare: 1, fareEstimate: 1, ratePerKm: 1, ratePerKmPaise: 1, totalPaise: 1, estimate: { totalPaise: 1 }, distance: { billableMeters: 1 } }));
  assert.equal(fake.fareEstimate, honest.fareEstimate); assert.equal(fake.distanceKm, honest.distanceKm); assert.equal(fake.estimate.ratePerKmPaise, 1500);
});

function store() {
  const s = { booking: null };
  return { s, deps: { upsertCustomer: async (c) => ({ _id: 'c1', ...c }), createBooking: async (d) => { s.booking = { ...d, statusHistory: [...d.statusHistory], save: async () => {} }; return s.booking; } } };
}
const contact = { name: 'Test', phone: '9876543210' };
test('booking stores the server-calculated distance, category, applied rate and fare (fake browser values ignored)', async () => {
  const { s, deps } = store();
  const trip = body({ vehicle: 'suv', stops: [G, M], distanceKm: 1, fare: 1, ratePerKmPaise: 1, estimate: { totalPaise: 1 } });
  const res = await call(ctl(deps).submit, { body: { trip, contact } });
  assert.equal(res.code, 201);
  const km = km1(leg([A, G, M, B])), e = s.booking.estimate;
  assert.equal(e.status, 'complete'); assert.equal(e.category.key, 'suv'); assert.equal(e.ratePerKmPaise, 1800); assert.equal(e.billableKm, km); assert.equal(e.totalPaise, Math.round(km * 1800)); assert.equal(e.currency, 'INR');
  assert.equal(s.booking.vehicleCategoryKey, 'suv'); assert.equal(s.booking.routeSnapshot.outboundMeters, leg([A, G, M, B])); assert.equal(s.booking.stops.length, 2);
  assert.equal(s.booking.status, 'pending');
});
test('booking with no vehicle stores NO single-vehicle fare', async () => {
  const { s, deps } = store();
  const res = await call(ctl(deps).submit, { body: { trip: body({ vehicle: '' }), contact } });
  assert.equal(res.code, 201); assert.equal(s.booking.estimate, null); assert.ok(s.booking.manualReviewReasons.includes('NO_COMPLETE_ESTIMATE')); assert.equal(s.booking.routeSnapshot.source, 'geoapify');
});
test('booking with an unknown vehicle or unselected place is refused and nothing is stored', async () => {
  for (const trip of [body({ vehicle: 'hoverboard' }), body({ pickup: { placeId: 'x', label: 'typed' } })]) {
    const { s, deps } = store(); const res = await call(ctl(deps).submit, { body: { trip, contact } }); assert.equal(res.code, 400); assert.equal(s.booking, null);
  }
});
test('booking with an unusable route is accepted for owner review with no fare', async () => {
  const { s, deps } = store();
  const res = await call(ctl({ ...deps, getRoute: async () => ({ ok: false, reason: 'no_route' }) }).submit, { body: { trip: body(), contact } });
  assert.equal(res.code, 201); assert.notEqual(s.booking.estimate && s.booking.estimate.status, 'complete'); assert.equal(s.booking.routeSnapshot.source, 'unavailable');
});
test('vehicle category list exposes names and seats only (no rates)', async () => {
  const r = await call(ctl().vehicleCategories, {}); assert.deepEqual(r.body.categories.map((c) => c.key), ['sedan', 'suv', 'group', 'van']); assert.equal(JSON.stringify(r.body).includes('ratePerKm'), false);
});
