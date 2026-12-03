// Geoapify autocomplete and routing integration tests. External HTTP calls are mocked.
require('./support/memoryMongoose').install();
const test = require('node:test'); const assert = require('node:assert/strict');
const { validateTrip, validateRoutePoints } = require('../src/services/tripValidation');
const { getRoute, clearCache } = require('../src/services/routeService');
const { autocomplete } = require('../src/services/geoapifyPlaces');
const { makePublicController } = require('../src/controllers/publicController');
const { completeSettings: S, futureDate, fakeRes, km, loc } = require('./helpers');
test.beforeEach(() => clearCache());
const good = (o = {}) => ({ tripType: 'one-way', pickup: loc('Ahmedabad'), destination: loc('Rajkot'), date: futureDate(5), time: '09:30', passengers: 3, vehicle: 'sedan', ...o });
const feature = (m = 100000) => ({ type: 'Feature', properties: { distance: m, time: 3600 }, geometry: { type: 'LineString', coordinates: [[72.5, 23.0], [72.6, 23.1]] } });
const reply = (m = 100000) => async () => ({ ok: true, status: 200, json: async () => ({ type: 'FeatureCollection', features: [feature(m)] }) });
const spy = (impl) => { const f = async (...a) => { f.urls.push(String(a[0])); return impl(...a); }; f.urls = []; return f; };
test('free text and malformed selected places are rejected', () => {
  assert.equal(validateTrip(good({ pickup: 'Ahmedabad' })).ok, false);
  assert.equal(validateRoutePoints({ pickup: 'A', destination: loc('B') }).ok, false);
  for (const bad of [{ ...loc('A'), lat: 999 }, { ...loc('A'), lng: -999 }, { ...loc('A'), selectionToken: 'bad' }, { ...loc('A'), placeId: 'short' }]) assert.equal(validateTrip(good({ pickup: bad })).ok, false);
});
test('selected coordinates and signature are retained for server verification and routing', () => {
  const v = validateTrip(good({ stops: [loc('Surat')] })); assert.equal(v.ok, true);
  assert.equal(v.value.pickup.lat, loc('Ahmedabad').lat); assert.equal(v.value.stops[0].lng, loc('Surat').lng);
  assert.equal(v.value.pickup.selectionToken, loc('Ahmedabad').selectionToken);
});
test('Geoapify autocomplete restricts results to India, biases Gujarat, and signs selections', async () => {
  let requested;
  const r = await autocomplete('Ahmedabad', { apiKey: 'SECRET', fetchImpl: async (url) => { requested = new URL(url); return { ok: true, json: async () => ({ results: [{ place_id: 'geoapify_place_123', formatted: 'Ahmedabad, Gujarat, India', address_line1: 'Ahmedabad', address_line2: 'Gujarat, India', lat: 23.02, lon: 72.57 }] }) }; } });
  assert.equal(r.ok, true); assert.equal(r.suggestions.length, 1); assert.equal(requested.searchParams.get('filter'), 'countrycode:in');
  assert.match(requested.searchParams.get('bias'), /rect/); assert.equal(requested.searchParams.get('apiKey'), 'SECRET');
  assert.match(r.suggestions[0].selectionToken, /^[a-f0-9]{64}$/);
});
test('route service uses Geoapify coordinates, GeoJSON geometry, and reverses stops for return leg', async () => {
  const urls = []; const f = async (url) => { urls.push(new URL(url)); return { ok: true, json: async () => ({ features: [feature()] }) }; };
  const trip = { pickup: loc('A'), destination: loc('B'), stops: [loc('S1'), loc('S2')], tripType: 'round-trip' };
  const r = await getRoute(trip, { apiKey: 'KEY', fetchImpl: f, wait: async () => {} });
  assert.equal(r.ok, true); assert.equal(r.source, 'geoapify'); assert.equal(r.outboundMeters, 100000); assert.equal(r.returnMeters, 100000);
  assert.equal(r.geometry.type, 'LineString'); assert.equal(urls.length, 2);
  const w0 = urls[0].searchParams.get('waypoints').split('|'), w1 = urls[1].searchParams.get('waypoints').split('|');
  assert.deepEqual(w0, [trip.pickup, ...trip.stops, trip.destination].map((p) => `${p.lat},${p.lng}`));
  assert.deepEqual(w1, [trip.destination, ...trip.stops.slice().reverse(), trip.pickup].map((p) => `${p.lat},${p.lng}`));
  assert.equal(urls[0].searchParams.get('apiKey'), 'KEY');
});
test('missing key, invalid points, quota and API errors are classified safely', async () => {
  const t = { pickup: loc('A'), destination: loc('B'), stops: [], tripType: 'one-way' };
  assert.equal((await getRoute(t, { apiKey: '' })).reason, 'not_configured');
  assert.equal((await getRoute({ ...t, pickup: 'Ahmedabad' }, { apiKey: 'KEY' })).reason, 'invalid_location');
  assert.equal((await getRoute(t, { apiKey: 'KEY', fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({}) }) })).reason, 'quota_exceeded');
  assert.equal((await getRoute(t, { apiKey: 'KEY', fetchImpl: async () => ({ ok: true, json: async () => ({ features: [] }) }) })).reason, 'no_route');
});
test('route cache separates different coordinates and reuses identical requests', async () => {
  let calls = 0; const f = async () => { calls++; return { ok: true, json: async () => ({ features: [feature()] }) }; };
  const opts = { apiKey: 'KEY', fetchImpl: f, cacheSeconds: 60 };
  const a = { pickup: loc('A'), destination: loc('B'), stops: [], tripType: 'one-way' };
  await getRoute(a, opts); await getRoute(a, opts); await getRoute({ ...a, pickup: loc('C') }, opts); assert.equal(calls, 2);
});
const route = (m = 200, extra = {}) => ({ ok: true, source: 'geoapify', provider: 'geoapify_routing', fetchedAt: new Date(), outboundMeters: km(m), returnMeters: null, durationSeconds: 9000, distanceKm: m, oneLegKm: m, returnLegKm: null, durationMinutes: 150, durationText: '2 h 30 min', geometry: { type: 'LineString', coordinates: [[72, 23], [73, 24]] }, ...extra });
const ctl = (o = {}) => makePublicController({ getSettings: async () => S(), getRoute: async () => route(), dbState: () => 'connected', ...o });
const call = async (fn, req) => { const res = fakeRes(); await fn({ body: {}, query: {}, params: {}, ...req }, res); return res; };
test('estimate and route endpoints return GeoJSON and keep fare server-calculated', async () => {
  const e = await call(ctl().estimate, { body: good() }); assert.equal(e.body.route.geometry.type, 'LineString');
  const r = await call(ctl().calculateRoute, { body: { pickup: loc('A'), destination: loc('B') } }); assert.equal(r.body.route.geometry.type, 'LineString');
});
test('failed route has no invented geometry, distance or fare', async () => {
  const e = await call(ctl({ getRoute: async () => ({ ok: false, reason: 'invalid_location' }) }).estimate, { body: good() });
  assert.equal(e.body.route.geometry, null); assert.equal(e.body.distanceKm, null); assert.equal(e.body.fareEstimate, null);
});
test('booking stores selected coordinates and route source, but not route geometry', async () => {
  const s = { booking: null }; const deps = { upsertCustomer: async () => ({ _id: 'c1' }), createBooking: async (d) => { s.booking = { ...d, save: async () => {} }; return s.booking; }, findBooking: async () => null, findQuote: async () => null };
  const res = await call(ctl({ ...deps, getRoute: async () => route() }).submit, { body: { trip: good(), contact: { name: 'Test', phone: '9876543210' } } });
  assert.equal(res.code, 201); assert.equal(s.booking.pickupPlace.lat, loc('Ahmedabad').lat); assert.equal(s.booking.routeSnapshot.source, 'geoapify');
  assert.equal(JSON.stringify(s.booking).includes('coordinates'), false);
});
