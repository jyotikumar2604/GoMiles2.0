// Focused tests for fareCalculator.js and config/approvedRates.js.
//   Estimated Fare = Total Road Distance (KM) x Approved Rate Per KM of the vehicle category
const test = require('node:test'); const assert = require('node:assert/strict');
const { calculateFare, baseFarePaise, billableDistance } = require('../src/services/fareCalculator');
const { approvedRateFor, APPROVED_RATES_PER_KM_PAISE, OTHER_RATE_PER_KM_PAISE, effectiveCategories } = require('../src/config/approvedRates');

const settings = (over = {}) => ({ version: 3, maxOneWayKm: 1000, maxDistanceConfirmed: true, distanceLimitAppliesTo: 'perLeg', outOfRangeBehaviour: 'manual_review',
  vehicleCategories: [{ key: 'sedan', label: 'Sedan', seats: 4 }, { key: 'suv', label: 'SUV', seats: 5 }, { key: 'group', label: 'Larger group', seats: 12 }, { key: 'van', label: 'Tempo traveller', seats: 14 }],
  manualReview: { multiStop: true, multiDay: true }, ...over });
const dep = new Date('2030-01-10T04:00:00Z'), ret = new Date('2030-01-10T14:00:00Z');
const input = (over = {}) => ({ tripType: 'one-way', categoryKey: 'sedan', passengers: 2, stopsCount: 0, requestedDays: 1, departureAt: dep, returnAt: null, route: { outboundMeters: 100000, returnMeters: null }, ...over });
const rtInput = (over = {}) => input({ tripType: 'round-trip', returnAt: ret, route: { outboundMeters: 35640, returnMeters: 36780 }, ...over });
const fare = (cat, meters, s = settings()) => calculateFare(input({ categoryKey: cat, route: { outboundMeters: meters } }), s).totalPaise / 100;

test('approved rates are defined once, in paise per km', () => {
  assert.deepEqual({ ...APPROVED_RATES_PER_KM_PAISE }, { sedan: 1500, suv: 1800, group: 2000 }); assert.equal(OTHER_RATE_PER_KM_PAISE, 2500);
  assert.throws(() => { 'use strict'; APPROVED_RATES_PER_KM_PAISE.sedan = 1; }); // frozen: cannot be changed at run time
});
test('rate mapping: sedan 15, SUV 18, larger group 20, anything else 25', () => {
  assert.deepEqual([{ key: 'sedan' }, { key: 'suv' }, { key: 'group' }, { key: 'larger-group' }, { key: 'van' }, { key: 'x', label: 'Tempo traveller' }].map(approvedRateFor), [1500, 1800, 2000, 2000, 2500, 2500]);
  assert.equal(approvedRateFor({ key: 'cat1', label: 'Premium SUV' }), 1800);
  assert.equal(approvedRateFor({ key: 'hatch', label: 'Hatchback' }), 2500);
});
test('Sedan: 10 km = 150, 100 km = 1,500', () => { assert.equal(fare('sedan', 10000), 150); assert.equal(fare('sedan', 100000), 1500); });
test('SUV: 10 km = 180, 100 km = 1,800', () => { assert.equal(fare('suv', 10000), 180); assert.equal(fare('suv', 100000), 1800); });
test('Larger Group: 10 km = 200, 100 km = 2,000', () => { assert.equal(fare('group', 10000), 200); assert.equal(fare('group', 100000), 2000); });
test('Other vehicles: 10 km = 250, 100 km = 2,500', () => { assert.equal(fare('van', 10000), 250); assert.equal(fare('van', 100000), 2500); });
test('categories are never merged: four distinct rates for four categories', () => {
  assert.equal(new Set(['sedan', 'suv', 'group', 'van'].map((k) => fare(k, 100000))).size, 4);
});
test('owner-entered or request-supplied rates never change the fare', () => {
  const s = settings({ vehicleCategories: [{ key: 'sedan', label: 'Sedan', seats: 4, ratePerKmPaise: 1 }] });
  assert.equal(calculateFare(input(), s).totalPaise, 150000);
  assert.equal(calculateFare({ ...input(), ratePerKmPaise: 1, fare: 1, totalPaise: 1, distanceKm: 1 }, settings()).totalPaise, 150000);
});
test('one-way: outbound route only, one base line', () => {
  const r = calculateFare(input(), settings());
  assert.equal(r.status, 'complete'); assert.equal(r.billingMethod, 'one_way_route'); assert.equal(r.lines.length, 1); assert.equal(r.currency, 'INR'); assert.equal(r.returnKm, null);
});
test('round trip: 35.6 + 36.8 = 72.4 km, Sedan = 1,086 (return is the real return distance, not a copy of the outbound)', () => {
  const r = calculateFare(rtInput(), settings());
  assert.deepEqual([r.outboundKm, r.returnKm, r.billableKm, r.totalPaise], [35.6, 36.8, 72.4, 108600]);
  assert.equal(r.billingMethod, 'sum_of_legs'); assert.notEqual(r.totalPaise, baseFarePaise(2 * 35640, 1500));
});
test('round trip needs no owner rule, but needs a real return distance', () => {
  assert.equal(calculateFare(rtInput(), settings({ roundTripBilling: null })).status, 'complete');
  assert.equal(calculateFare(rtInput({ route: { outboundMeters: 35640, returnMeters: null } }), settings()).reasons[0].code, 'ROUTE_UNAVAILABLE');
});
test('billableDistance: 0.1 km per leg, round trip = sum, missing leg is refused', () => {
  assert.deepEqual(billableDistance({ outboundMeters: 35640 }, 'one-way'), { ok: true, meters: 35600, method: 'one_way_route' });
  assert.deepEqual(billableDistance({ outboundMeters: 35640, returnMeters: 36780 }, 'round-trip'), { ok: true, meters: 72400, method: 'sum_of_legs' });
  assert.equal(billableDistance({ outboundMeters: 5000, returnMeters: null }, 'round-trip').code, 'ROUTE_UNAVAILABLE');
  assert.equal(billableDistance(null, 'one-way').code, 'ROUTE_UNAVAILABLE');
});
test('decimal distances: fare is a whole number of paise and equals shown km x rate', () => {
  const r = calculateFare(input({ route: { outboundMeters: 12345 } }), settings());
  assert.equal(r.billableKm, 12.3); assert.equal(r.totalPaise, 18450); assert.ok(Number.isInteger(r.totalPaise));
});
test('invalid or incomplete routes cannot produce a fare', () => {
  for (const route of [null, {}, { outboundMeters: 0 }, { outboundMeters: -5 }, { outboundMeters: NaN }, { outboundMeters: '100000' }]) {
    const r = calculateFare(input({ route }), settings()); assert.equal(r.status, 'unavailable'); assert.equal(r.totalPaise, undefined); assert.equal(r.lines.length, 0);
  }
});
test('no vehicle chosen or unknown vehicle: no fare', () => {
  assert.equal(calculateFare(input({ categoryKey: '' }), settings()).reasons[0].code, 'CATEGORY_NOT_CHOSEN');
  assert.equal(calculateFare(input({ categoryKey: 'bus' }), settings()).reasons[0].code, 'CATEGORY_UNKNOWN');
});
test('intermediate stops: already inside the routed distance, so nothing is added and nothing is doubled', () => {
  const none = calculateFare(input({ route: { outboundMeters: 150000 } }), settings());
  const three = calculateFare(input({ stopsCount: 3, route: { outboundMeters: 150000 } }), settings());
  assert.equal(none.totalPaise, three.totalPaise); assert.equal(three.totalPaise, 225000); assert.equal(three.stopsCount, 3);
  assert.ok(three.manualReviewReasons.includes('MULTI_STOP')); assert.equal(three.unresolvedCharges.length, 0);
});
test('multi-day and every owner-side extra stay out of the customer estimate', () => {
  const s = settings({ extraStopChargePaise: 20000, driverAllowancePerDayPaise: 50000, overnightChargePerNightPaise: 30000, minimumFarePaise: 900000, tax: { mode: 'percent', percent: 18 }, emptyReturn: { mode: 'percent_of_base', percent: 50 } });
  const r = calculateFare(rtInput({ returnAt: new Date('2030-01-12T14:00:00Z'), stopsCount: 2 }), s);
  assert.equal(r.days, 3); assert.equal(r.totalPaise, 108600); assert.deepEqual(r.lines.map((l) => l.code), ['BASE_FARE']);
});
test('distance limit: over-limit goes to owner review with no fare; no settings means no limit', () => {
  const r = calculateFare(input({ route: { outboundMeters: 1200000 } }), settings());
  assert.equal(r.status, 'unavailable'); assert.equal(r.reasons[0].code, 'OUT_OF_RANGE'); assert.equal(r.action, 'manual_review');
  assert.equal(calculateFare(input({ route: { outboundMeters: 1200000 } }), null).status, 'complete');
});
test('capacity: more passengers than seats is refused', () => { assert.equal(calculateFare(input({ passengers: 6, categoryKey: 'suv' }), settings()).reasons[0].code, 'CAPACITY_EXCEEDED'); });
test('built-in categories are used only when the owner has none, never added to the owner\'s', () => {
  assert.deepEqual(effectiveCategories(null).map((c) => c.key), ['sedan', 'suv', 'group']);
  assert.deepEqual(effectiveCategories({ vehicleCategories: [{ key: 'sedan', label: 'Sedan' }] }).map((c) => c.key), ['sedan']);
  assert.equal(calculateFare(input({ categoryKey: 'suv' }), null).totalPaise, 180000);
});
test('waiting time is never estimated and is flagged as not included', () => {
  assert.ok(calculateFare(input(), settings()).excluded.some((e) => e.code === 'WAITING_NOT_ESTIMATED' && e.blocking === false));
});
