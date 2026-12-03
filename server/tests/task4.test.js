// Task 4: Geoapify routing integration is mocked; pricing and booking rules remain unchanged.
const test = require('node:test'); const assert = require('node:assert/strict');
const { getRoute, describeRouteFailure, clearCache, fmtDuration } = require('../src/services/routeService');
const { estimateTrip, checkDistanceLimits } = require('../src/services/pricingEngine');
const { makePublicController } = require('../src/controllers/publicController');
const { completeSettings: S, futureDate, fakeRes, km, input, loc } = require('./helpers');
const trip = (o = {}) => ({ pickup: loc('A'), destination: loc('B'), stops: [], tripType: 'one-way', ...o });
const reply = (status, json) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => json });
const feature = (m = 100000) => ({ properties: { distance: m, time: 3600 }, geometry: { type: 'LineString', coordinates: [[72, 23], [73, 24]] } });
const okReply = (m = 100000) => reply(200, { features: [feature(m)] });
const noWait = async () => {};
const opts = (fetchImpl, more = {}) => ({ apiKey: 'KEY', fetchImpl, wait: noWait, ...more });
const counting = (impl) => { const f = async (...a) => { f.calls++; f.urls.push(String(a[0])); return impl(...a); }; f.calls = 0; f.urls = []; return f; };
test.beforeEach(() => clearCache());
test('Geoapify route is normalised to km and duration; round trip sums both legs', async () => {
  const one = await getRoute(trip(), opts(okReply(201400))); assert.equal(one.ok, true); assert.equal(one.distanceKm, 201.4); assert.equal(one.durationText, '1 h 00 min');
  const rt = await getRoute(trip({ tripType: 'round-trip' }), opts(okReply(100000))); assert.equal(rt.distanceKm, 200); assert.equal(rt.returnLegKm, 100); assert.equal(fmtDuration(2700), '45 min');
});
test('Geoapify failure classes distinguish invalid place, quota, auth, no route and missing key', async () => {
  const reason = async (f) => (await getRoute(trip(), opts(f))).reason;
  assert.equal(await reason(reply(404, {})), 'invalid_location'); assert.equal(await reason(reply(429, {})), 'quota_exceeded'); assert.equal(await reason(reply(403, {})), 'auth_error');
  assert.equal(await reason(reply(200, { features: [] })), 'no_route'); assert.equal((await getRoute(trip(), { apiKey: '' })).reason, 'not_configured');
});
test('temporary failures retry; authorization failures do not', async () => {
  let n = 0; const flaky = counting(async () => (n++ === 0 ? { ok: false, status: 503, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({ features: [feature()] }) }));
  assert.equal((await getRoute(trip(), opts(flaky))).ok, true); assert.equal(flaky.calls, 2);
  const denied = counting(reply(403, {})); await getRoute(trip(), opts(denied)); assert.equal(denied.calls, 1);
});
test('round-trip stops are reversed and Geoapify receives coordinate waypoints', async () => {
  const f = counting(okReply()); const t = trip({ stops: [loc('S1'), loc('S2')], tripType: 'round-trip' }); await getRoute(t, opts(f));
  assert.equal(f.calls, 2); const w0 = new URL(f.urls[0]).searchParams.get('waypoints').split('|'); const w1 = new URL(f.urls[1]).searchParams.get('waypoints').split('|');
  assert.deepEqual(w0, [t.pickup, ...t.stops, t.destination].map((p) => `${p.lat},${p.lng}`)); assert.deepEqual(w1, [t.destination, ...t.stops.slice().reverse(), t.pickup].map((p) => `${p.lat},${p.lng}`));
});
test('route cache is off by default and reuses identical coordinate routes when enabled', async () => {
  const f = counting(okReply()); await getRoute(trip(), opts(f)); await getRoute(trip(), opts(f)); assert.equal(f.calls, 2);
  clearCache(); const g = counting(okReply()); const o = opts(g, { cacheSeconds: 60 }); await getRoute(trip(), o); await getRoute(trip(), o); assert.equal(g.calls, 1);
});
test('failure descriptions are customer-safe and carry sensible HTTP statuses', () => {
  const m = { not_configured: 503, invalid_location: 422, same_location: 422, no_route: 422, quota_exceeded: 503, auth_error: 503, timeout: 504, api_error: 502, whatever: 502 };
  for (const [r, http] of Object.entries(m)) { const f = describeRouteFailure(r); assert.equal(f.http, http, r); assert.equal(/key|PERMISSION|google|403|429/i.test(f.message), false, r); }
});

// ---- 5-6: distance rule, one-way vs round trip
test('distance rule: per-leg and round-trip-total are different rules; no minimum is invented', () => {
  const rt = { outboundMeters: km(600), returnMeters: km(600) };
  assert.equal(checkDistanceLimits(rt, 'round-trip', S({ distanceLimitAppliesTo: 'perLeg' })).withinLimit, true);
  assert.equal(checkDistanceLimits(rt, 'round-trip', S({ distanceLimitAppliesTo: 'roundTripTotal' })).withinLimit, false);
  assert.equal(checkDistanceLimits({ outboundMeters: km(1000) }, 'one-way', S()).withinLimit, true);
  assert.equal(checkDistanceLimits({ outboundMeters: km(1000.1) }, 'one-way', S()).withinLimit, false);
  assert.equal(checkDistanceLimits({ outboundMeters: km(1) }, 'one-way', S()).problem, null); // minDistanceKm is null -> nothing enforced
  const w = checkDistanceLimits(rt, 'round-trip', S({ maxDistanceConfirmed: false, distanceLimitAppliesTo: null })).warnings.map((x) => x.code);
  assert.ok(w.includes('LIMIT_PROVISIONAL') && w.includes('LIMIT_SCOPE_UNCONFIRMED')); // flagged for owner confirmation
  assert.equal(checkDistanceLimits(rt, 'round-trip', null).withinLimit, null);
});

// ---- 7-11: pricing
const rt = (o = {}) => input({ tripType: 'round-trip', returnAt: new Date('2030-01-10T14:00:00Z'), route: { outboundMeters: km(100), returnMeters: km(100) }, ...o });
test('vehicle-specific approved rates: Sedan 15, SUV 18, Larger Group 20, any other category 25 per km', () => {
  const s = S({ vehicleCategories: [{ key: 'sedan', label: 'Sedan', seats: 4 }, { key: 'suv', label: 'SUV', seats: 6 }, { key: 'group', label: 'Larger group', seats: 12 }, { key: 'van', label: 'Van', seats: 10, ratePerKmPaise: 100 }] });
  const fare = (k) => estimateTrip(input({ categoryKey: k, route: { outboundMeters: km(100) } }), s).totalPaise;
  assert.deepEqual([fare('sedan'), fare('suv'), fare('group'), fare('van')], [150000, 180000, 200000, 250000]); // an owner-entered rate on 'van' changes nothing
});
test('one-way and round trip are priced differently and a one-way fare is never silently doubled', () => {
  const one = estimateTrip(input({ route: { outboundMeters: km(100) } }), S()), round = estimateTrip(rt(), S());
  assert.equal(one.billingMethod, 'one_way_route'); assert.equal(round.billingMethod, 'sum_of_legs'); assert.equal(one.totalPaise, 150000); assert.equal(round.totalPaise, 300000);
  const unevenRound = estimateTrip(rt({ route: { outboundMeters: km(100), returnMeters: km(130) } }), S()); assert.equal(unevenRound.totalPaise, 345000); // billed on the real return route, not 2 x outbound
  assert.equal(estimateTrip(input({ route: { outboundMeters: km(100) } }), S({ emptyReturn: null })).totalPaise, 150000); // an undecided empty-return policy adds nothing
});
test('capacity is checked against the chosen category; passenger count adds no fee unless approved', () => {
  assert.equal(estimateTrip(input({ passengers: 5 }), S()).reasons[0].code, 'CAPACITY_EXCEEDED');
  assert.equal(estimateTrip(input({ passengers: 1 }), S()).totalPaise, estimateTrip(input({ passengers: 4 }), S()).totalPaise);
  assert.ok(estimateTrip(input({ passengers: 4 }), S({ passengerSurcharge: { freeUpTo: 2, perExtraPassengerPaise: 5000 } })).totalPaise > 200000); // only when owner approved a rule
});
test('missing owner pricing configuration still gives the approved-rate estimate; a missing route gives none', () => {
  for (const s of [null, S({ vehicleCategories: [] }), S({ vehicleCategories: [{ key: 'sedan', label: 'Sedan', seats: 4, ratePerKmPaise: null }] })]) {
    const e = estimateTrip(input(), s); assert.equal(e.status, 'complete'); assert.equal(e.totalPaise, 300000);
  }
  const none = estimateTrip(input({ route: null }), S()); assert.equal(none.status, 'unavailable'); assert.equal(none.ownerReviewRequired, true); assert.match(none.message, /owner will review/i); assert.equal(none.totalPaise, undefined);
});
test('multi-day requests are flagged for owner review but add no charge and invent nothing', () => {
  const md = rt({ departureAt: new Date('2030-01-10T04:30:00Z'), returnAt: new Date('2030-01-12T10:00:00Z') });
  const e = estimateTrip(md, S({ overnightChargePerNightPaise: null, driverAllowancePerDayPaise: null, driverAllowanceMode: null }));
  assert.equal(e.status, 'complete'); assert.equal(e.ownerReviewRequired, true); assert.equal(e.days, 3); assert.equal(e.lines.length, 1); assert.deepEqual(e.unresolvedCharges, []);
  assert.ok(e.manualReviewReasons.includes('MULTI_DAY'));
});

// ---- endpoint level: tampering, public breakdown, route endpoint
const route = (m = 200, extra = {}) => ({ ok: true, source: 'geoapify', fetchedAt: new Date(), outboundMeters: km(m), returnMeters: null, durationSeconds: 9000, distanceKm: m, oneLegKm: m, returnLegKm: null, durationMinutes: 150, durationText: '2 h 30 min', ...extra });
const body = (o = {}) => ({ pickup: loc('Ahmedabad'), destination: loc('Rajkot'), tripType: 'one-way', date: futureDate(5), time: '09:30', passengers: 3, vehicle: 'sedan', ...o });
const ctl = (o = {}) => makePublicController({ getSettings: async () => S(), getRoute: async () => route(), dbState: () => 'connected', ...o });
const call = async (fn, req) => { const res = fakeRes(); await fn({ body: {}, query: {}, params: {}, ...req }, res); return res; };

test('estimate response carries the full public breakdown and hides internal rule snapshots', async () => {
  const r = await call(ctl().estimate, { body: body() }); const b = r.body;
  assert.equal(b.trip.origin, 'Ahmedabad'); assert.equal(b.trip.destination, 'Rajkot'); assert.equal(b.trip.passengers, 3); assert.equal(b.trip.requestedDays, 1);
  assert.equal(b.estimate.billingMethod, 'one_way_route'); assert.equal(b.estimate.ratePerKmPaise, 1500); assert.equal(b.estimate.distance.billableMeters, km(200));
  assert.equal(b.estimate.lines[0].code, 'BASE_FARE'); assert.ok(b.estimate.notes.some((n) => /Tolls are not included/.test(n))); assert.equal(b.estimate.binding, false);
  assert.equal(b.durationText, '2 h 30 min'); assert.equal('rulesSnapshot' in b.estimate, false); assert.equal(b.estimateIsNotAQuote, true);
});
test('estimate: route failure shows a friendly message and no numbers; categories are labelled when none is chosen', async () => {
  const r = await call(ctl({ getRoute: async () => ({ ok: false, reason: 'invalid_location' }) }).estimate, { body: body() });
  assert.equal(r.body.fareEstimate, null); assert.equal(r.body.distanceKm, null); assert.match(r.body.route.userMessage, /could not find/i);
  const many = await call(ctl().estimate, { body: body({ vehicle: '' }) }); assert.equal(many.body.estimates[0].categoryLabel, 'Sedan');
});
test('POST /routes/calculate: trusted distance and time only, no price; tampered values are ignored', async () => {
  const r = await call(ctl().calculateRoute, { body: { pickup: loc('A'), destination: loc('B'), tripType: 'one-way', distanceKm: 1, fare: 1, durationMinutes: 1 } });
  assert.equal(r.code, 200); assert.equal(r.body.route.distanceKm, 200); assert.equal(r.body.route.durationText, '2 h 30 min'); assert.equal(r.body.isPrice, false);
  assert.equal(JSON.stringify(r.body).toLowerCase().includes('fare":'), false); assert.equal(r.body.distanceCheck.withinLimit, true); assert.equal(r.body.distanceCheck.limitIsProvisional, false);
  const far = await call(ctl({ getRoute: async () => route(1200) }).calculateRoute, { body: { pickup: loc('A'), destination: loc('B') } });
  assert.equal(far.body.distanceCheck.withinLimit, false); assert.equal(far.body.distanceCheck.action, 'manual_review');
  const prov = await call(ctl({ getSettings: async () => S({ maxDistanceConfirmed: false }) }).calculateRoute, { body: { pickup: loc('A'), destination: loc('B') } }); assert.equal(prov.body.distanceCheck.limitIsProvisional, true);
  assert.equal((await call(ctl({ getSettings: async () => null }).calculateRoute, { body: { pickup: loc('A'), destination: loc('B') } })).body.distanceCheck, null);
});
test('POST /routes/calculate: invalid input and every provider failure give clear, safe responses', async () => {
  assert.equal((await call(ctl().calculateRoute, { body: { pickup: '', destination: loc('B') } })).code, 400);
  assert.equal((await call(ctl().calculateRoute, { body: { pickup: loc('A'), destination: loc('a') } })).code, 400);
  for (const [reason, http, code] of [['invalid_location', 422, 'invalid_location'], ['no_route', 422, 'no_route'], ['not_configured', 503, 'route_service_not_configured'], ['quota_exceeded', 503, 'route_service_busy'], ['auth_error', 503, 'route_service_unavailable'], ['timeout', 504, 'route_timeout']]) {
    const r = await call(ctl({ getRoute: async () => ({ ok: false, reason }) }).calculateRoute, { body: { pickup: loc('A'), destination: loc('B') } });
    assert.equal(r.code, http, reason); assert.equal(r.body.error, code, reason); assert.equal(/KEY|stack|mongodb/i.test(JSON.stringify(r.body)), false);
  }
  const rt = await call(ctl({ getRoute: async (t) => route(100, { returnMeters: km(100), returnLegKm: 100, distanceKm: 200, _t: t }) }).calculateRoute, { body: { pickup: loc('A'), destination: loc('B'), tripType: 'round-trip', stops: [loc('X'), loc('Y')] } });
  assert.equal(rt.body.route.stopsCount, 2); assert.equal(rt.body.route.returnLegKm, 100);
});
