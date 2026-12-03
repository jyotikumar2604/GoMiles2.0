// Estimate rules (approved fixed rates). Rates come from src/config/approvedRates.js; owner settings only supply limits, seats and review flags.
const test = require('node:test'); const assert = require('node:assert/strict');
const { estimateTrip, listUnresolvedPolicies } = require('../src/services/pricingEngine');
const { completeSettings: S, km, input } = require('./helpers');

test('no settings at all: the estimate still works from the built-in categories and approved rates', () => {
  const e = estimateTrip(input(), null); assert.equal(e.status, 'complete'); assert.equal(e.totalPaise, 300000); // 200 km x Rs 15
});
test('an owner-entered rate in settings is ignored: the approved rate always applies', () => {
  const e = estimateTrip(input(), S()); assert.equal(e.ratePerKmPaise, 1500); assert.equal(e.totalPaise, 300000); // fixture rate 1000 is not used
  assert.equal(e.rulesSnapshot.rateSource, 'approved_fixed_rates');
});
test('one-way: distance x rate, complete, never binding, tolls excluded', () => {
  const e = estimateTrip(input(), S());
  assert.equal(e.status, 'complete'); assert.equal(e.lines.length, 1); assert.equal(e.lines[0].amountPaise, 300000); assert.equal(e.totalPaise, 300000);
  assert.equal(e.binding, false); assert.equal(e.isEstimate, true); assert.equal(e.currency, 'INR'); assert.ok(e.notes.some((n) => /Tolls are not included/.test(n)));
});
test('travel time never changes the fare', () => {
  const a = estimateTrip(input({ route: { outboundMeters: km(200), durationSeconds: 100 } }), S());
  const b = estimateTrip(input({ route: { outboundMeters: km(200), durationSeconds: 999999 } }), S());
  assert.equal(a.totalPaise, b.totalPaise);
});
test('no hidden charges: empty return, tax, allowances, minimum fare and owner extras are never added to the estimate', () => {
  const loaded = S({ emptyReturn: { mode: 'percent_of_base', percent: 50 }, tax: { mode: 'percent', percent: 18 }, minimumFarePaise: 900000, extraStopChargePaise: 20000,
    driverAllowancePerDayPaise: 50000, overnightChargePerNightPaise: 30000, passengerSurcharge: { freeUpTo: 1, perExtraPassengerPaise: 10000 } });
  const e = estimateTrip(input({ stopsCount: 2, requestedDays: 3, multiDayFlag: true }), loaded);
  assert.equal(e.totalPaise, 300000); assert.deepEqual(e.lines.map((l) => l.code), ['BASE_FARE']); assert.equal(e.taxPaise, 0);
});
test('round trip: outbound + actual return, always (no owner rule needed, never one leg doubled)', () => {
  const rt = input({ tripType: 'round-trip', returnAt: new Date('2030-01-10T14:00:00Z'), route: { outboundMeters: km(200), returnMeters: km(210), durationSeconds: 1 } });
  const e = estimateTrip(rt, S({ roundTripBilling: null })); assert.equal(e.billableMeters, km(410)); assert.equal(e.totalPaise, 615000); assert.equal(e.status, 'complete');
  assert.notEqual(e.totalPaise, 2 * 300000);
});
test('out of range: manual review by default, block when owner says so, provisional limit warned', () => {
  const far = input({ route: { outboundMeters: km(1001) } });
  const a = estimateTrip(far, S({ maxDistanceConfirmed: false, outOfRangeBehaviour: null }));
  assert.equal(a.status, 'unavailable'); assert.equal(a.reasons[0].code, 'OUT_OF_RANGE'); assert.equal(a.action, 'manual_review'); assert.equal(a.totalPaise, undefined);
  assert.ok(a.warnings.some((w) => w.code === 'LIMIT_PROVISIONAL')); assert.ok(a.warnings.some((w) => w.code === 'OUT_OF_RANGE_POLICY_UNSET'));
  assert.equal(estimateTrip(far, S({ outOfRangeBehaviour: 'block' })).action, 'block');
  assert.equal(estimateTrip(input({ route: { outboundMeters: km(1000) } }), S()).status, 'complete'); // exactly at the limit is allowed
});
test('limit scope: 600+600 km passes per leg but fails as a round-trip total', () => {
  const rt = input({ tripType: 'round-trip', returnAt: new Date('2030-01-11T04:30:00Z'), route: { outboundMeters: km(600), returnMeters: km(600) } });
  assert.notEqual(estimateTrip(rt, S({ distanceLimitAppliesTo: 'perLeg' })).reasons[0]?.code, 'OUT_OF_RANGE');
  assert.equal(estimateTrip(rt, S({ distanceLimitAppliesTo: 'roundTripTotal' })).reasons[0].code, 'OUT_OF_RANGE');
});
test('capacity is validated, not priced', () => { const e = estimateTrip(input({ passengers: 5 }), S()); assert.equal(e.reasons[0].code, 'CAPACITY_EXCEEDED'); assert.equal(e.totalPaise, undefined); });
test('unknown or inactive category', () => {
  assert.equal(estimateTrip(input({ categoryKey: 'nope' }), S()).reasons[0].code, 'CATEGORY_UNKNOWN');
  const inactiveOnly = S({ vehicleCategories: [{ key: 'sedan', label: 'Sedan', seats: 4, active: false }] }); // no active category: built-in ones apply, a made-up key never does
  assert.equal(estimateTrip(input({ categoryKey: 'nope' }), inactiveOnly).reasons[0].code, 'CATEGORY_UNKNOWN');
});
test('multi-day and multi-stop requests are flagged for owner review but still get the base estimate', () => {
  const md = input({ tripType: 'round-trip', departureAt: new Date('2030-01-10T04:30:00Z'), returnAt: new Date('2030-01-12T10:00:00Z'), stopsCount: 1, route: { outboundMeters: km(100), returnMeters: km(100) } });
  const e = estimateTrip(md, S());
  assert.equal(e.status, 'complete'); assert.equal(e.days, 3); assert.equal(e.nights, 2); assert.equal(e.totalPaise, 300000);
  assert.ok(e.manualReviewReasons.includes('MULTI_DAY')); assert.ok(e.manualReviewReasons.includes('MULTI_STOP')); assert.equal(e.ownerReviewRequired, true);
});
test('money stays whole paise and 0.1 km legs make displayed and billed arithmetic identical', () => {
  const e = estimateTrip(input({ route: { outboundMeters: 12345 } }), S());
  assert.ok(Number.isInteger(e.totalPaise)); assert.equal(e.billableKm, 12.3); assert.equal(e.lines[0].amountPaise, 18450); // 12.3 km x Rs 15
});
test('rules snapshot records what was used', () => { const e = estimateTrip(input(), S()); assert.equal(e.rulesSnapshot.settingsVersion, 3); assert.equal(e.rulesSnapshot.ratePerKmPaise, 1500); });
test('unresolved-policy list only names decisions that still matter', () => {
  const u = listUnresolvedPolicies({ vehicleCategories: [{ key: 'sedan', label: 'Sedan', seats: null }] }).map((x) => x.code);
  for (const c of ['MAX_DISTANCE_UNCONFIRMED', 'SEATS_sedan', 'QUOTE_VALIDITY', 'WAITING']) assert.ok(u.includes(c), c);
  for (const c of ['EMPTY_RETURN', 'TAX', 'ROUND_TRIP_BILLING', 'RATE_sedan']) assert.ok(!u.includes(c), c + ' is no longer an open decision');
  assert.equal(listUnresolvedPolicies(S({ maxDistanceConfirmed: true })).some((x) => x.code === 'MAX_DISTANCE_UNCONFIRMED'), false);
});
