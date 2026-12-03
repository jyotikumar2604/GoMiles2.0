// Focused tests for distanceService.js: trusted road distance, duration and geometry from Geoapify (fetch is faked).
const test = require('node:test'); const assert = require('node:assert/strict');
const { getTripDistance, parseGeoapifyRoute, clearCache } = require('../src/services/distanceService');

const pt = (n, lat, lng) => ({ placeId: 'place_' + String(n).padStart(10, '0'), label: 'Place ' + n, lat, lng });
const A = pt(1, 23.0225, 72.5714), B = pt(2, 22.3039, 70.8022), S1 = pt(3, 22.7, 71.6), S2 = pt(4, 22.5, 71.2);
const geo = (meters, seconds) => ({ features: [{ properties: { distance: meters, time: seconds }, geometry: { type: 'LineString', coordinates: [[72.5, 23], [70.8, 22.3]] } }] });
const okFetch = (responses, calls = []) => async (url) => { calls.push(new URL(url)); const body = responses.shift(); return { ok: true, status: 200, json: async () => body }; };

test('parseGeoapifyRoute reads distance (m), time (s) and geometry', () => {
  const r = parseGeoapifyRoute(geo(201500, 9000));
  assert.deepEqual([r.ok, r.distanceMeters, r.durationSeconds, r.geometry.type], [true, 201500, 9000, 'LineString']);
});
test('parseGeoapifyRoute rejects empty, zero or non-numeric distance', () => {
  for (const bad of [null, {}, { features: [] }, geo(0, 10), geo('x', 10), { features: [{ properties: {} }] }]) assert.equal(parseGeoapifyRoute(bad).reason, 'no_route');
});
test('one-way: one routing call, km rounded to 0.1, duration text', async () => {
  clearCache(); const calls = [];
  const r = await getTripDistance({ tripType: 'one-way', pickup: A, destination: B, stops: [] }, { apiKey: 'K', fetchImpl: okFetch([geo(201540, 9030)], calls) });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].searchParams.get('mode'), 'drive');
  assert.equal(calls[0].searchParams.get('waypoints'), '23.0225,72.5714|22.3039,70.8022');
  assert.deepEqual([r.ok, r.source, r.distanceKm, r.oneLegKm, r.returnLegKm, r.durationMinutes, r.durationText], [true, 'geoapify', 201.5, 201.5, null, 151, '2 h 31 min']);
  assert.ok(r.geometry);
});
test('multiple stops are routed in the order given', async () => {
  clearCache(); const calls = [];
  await getTripDistance({ tripType: 'one-way', pickup: A, destination: B, stops: [S1, S2] }, { apiKey: 'K', fetchImpl: okFetch([geo(250000, 10000)], calls) });
  assert.equal(calls[0].searchParams.get('waypoints'), '23.0225,72.5714|22.7,71.6|22.5,71.2|22.3039,70.8022');
});
test('round trip: separate return leg with stops reversed; total is both legs', async () => {
  clearCache(); const calls = [];
  const r = await getTripDistance({ tripType: 'round-trip', pickup: A, destination: B, stops: [S1, S2] }, { apiKey: 'K', fetchImpl: okFetch([geo(250000, 10000), geo(240000, 9000)], calls) });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].searchParams.get('waypoints'), '22.3039,70.8022|22.5,71.2|22.7,71.6|23.0225,72.5714');
  assert.deepEqual([r.outboundMeters, r.returnMeters, r.distanceKm, r.oneLegKm, r.returnLegKm, r.durationMinutes], [250000, 240000, 490, 250, 240, 317]);
});
test('no API key: not_configured and no network call', async () => {
  let called = false;
  const r = await getTripDistance({ tripType: 'one-way', pickup: A, destination: B }, { apiKey: '', fetchImpl: async () => { called = true; } });
  assert.deepEqual([r.ok, r.reason, called], [false, 'not_configured', false]);
});
test('invalid coordinates never reach Geoapify', async () => {
  clearCache(); let called = false;
  const r = await getTripDistance({ tripType: 'one-way', pickup: { ...A, lat: 'abc' }, destination: B }, { apiKey: 'K', fetchImpl: async () => { called = true; } });
  assert.deepEqual([r.ok, r.reason, called], [false, 'invalid_location', false]);
});
test('provider errors are classified, never turned into a distance', async () => {
  clearCache();
  const failing = (status) => async () => ({ ok: false, status, json: async () => ({ message: 'nope' }) });
  const warn = console.warn; console.warn = () => {};
  try {
    for (const [status, reason] of [[401, 'auth_error'], [429, 'quota_exceeded'], [404, 'invalid_location']]) {
      const r = await getTripDistance({ tripType: 'one-way', pickup: A, destination: B }, { apiKey: 'K', fetchImpl: failing(status), wait: async () => {} });
      assert.deepEqual([r.ok, r.reason], [false, reason]);
    }
  } finally { console.warn = warn; }
});
test('round trip fails as a whole if the return leg fails (no half-priced trip)', async () => {
  clearCache();
  let n = 0; const warn = console.warn; console.warn = () => {};
  const fetchImpl = async () => (++n === 1 ? { ok: true, status: 200, json: async () => geo(100000, 5000) } : { ok: false, status: 429, json: async () => ({}) });
  try { const r = await getTripDistance({ tripType: 'round-trip', pickup: A, destination: B }, { apiKey: 'K', fetchImpl, wait: async () => {} }); assert.equal(r.ok, false); }
  finally { console.warn = warn; }
});
test('per-leg distances are read from Geoapify and their sum is the route total (stops are not counted twice)', () => {
  const data = { features: [{ properties: { distance: 90000, time: 5400, legs: [{ distance: 30000, time: 1800 }, { distance: 25000, time: 1500 }, { distance: 35000, time: 2100 }] }, geometry: { type: 'LineString', coordinates: [] } }] };
  const r = parseGeoapifyRoute(data);
  assert.equal(r.distanceMeters, 90000); assert.deepEqual(r.legs.map((l) => l.distanceMeters), [30000, 25000, 35000]); assert.equal(r.legs.reduce((t, l) => t + l.distanceMeters, 0), r.distanceMeters);
  assert.deepEqual(parseGeoapifyRoute(geo(1000, 60)).legs, []);
});
