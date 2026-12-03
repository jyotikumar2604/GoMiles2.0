// FARE CALCULATOR. Pure functions: no database, no network, no Express. That makes it easy to read and test.
//
//   Estimated Fare = Total Road Distance (KM) x Approved Rate Per KM of the selected vehicle category
//
// Distance comes only from distanceService.js (server-side Geoapify). Rates come only from config/approvedRates.js (server side,
// never from the browser). One-way: outbound route distance. Round trip: outbound route + actual return route, each leg counted once.
// Intermediate stops are already inside the routed distance (pickup > stops in order > destination), so nothing is added or doubled.
// The customer estimate contains ONLY this base fare: no hidden charges, no per-day or driver allowance, no tax. Tolls are excluded.
// The owner may still add lines when writing a quote.
//
// Distance legs are rounded to 0.1 km (the precision shown to the customer) so the displayed arithmetic is exactly the billed arithmetic.
// Money is integer paise (2 decimal places of INR).
const { TOLLS_TEXT, ESTIMATE_TEXT } = require('../constants');
const { approvedRateFor, effectiveCategories } = require('../config/approvedRates');

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const reason = (code, message) => ({ code, message });
const istDay = (d) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10); // India date (UTC+5:30)
const calendarDays = (dep, ret) => (ret ? Math.max(1, Math.round((Date.parse(istDay(ret)) - Date.parse(istDay(dep))) / 864e5) + 1) : 1);
const km1 = (m) => Math.round(m / 100) / 10;
const rupees = (paise) => (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0 });

// The core formula, in integer paise: billable metres / 1000 = km, times the rate per km (paise).
const baseFarePaise = (billableMeters, ratePerKmPaise) => Math.round((billableMeters * ratePerKmPaise) / 1000);
// Billable metres: each leg at 0.1 km precision; round trip = outbound + actual return. Never guesses a missing leg.
function billableDistance(route, tripType) {
  if (!route || !isNum(route.outboundMeters) || route.outboundMeters <= 0) return { ok: false, code: 'ROUTE_UNAVAILABLE' };
  const out = km1(route.outboundMeters);
  if (tripType !== 'round-trip') return { ok: true, meters: Math.round(out * 1000), method: 'one_way_route' };
  if (!(isNum(route.returnMeters) && route.returnMeters > 0)) return { ok: false, code: 'ROUTE_UNAVAILABLE' };
  return { ok: true, meters: Math.round((out + km1(route.returnMeters)) * 1000), method: 'sum_of_legs' };
}

function unavailable(reasons, extra = {}) {
  return { status: 'unavailable', isEstimate: true, binding: false, action: 'manual_review', ownerReviewRequired: true, message: MSG_UNAVAILABLE, reasons, lines: [], excluded: [], warnings: [],
    notes: [ESTIMATE_TEXT, TOLLS_TEXT], ...extra };
}

const MSG_UNAVAILABLE = 'Estimate unavailable. The owner will review your request and send a written quote.';
const MSG_PARTIAL = 'A full estimate cannot be shown yet because some pricing rules are still being decided. The owner will send a written quote.';

// The distance rule, shared by the estimate and the route-calculation endpoint. Limits are owner settings (1,000 km is provisional).
// The per-leg limit and the whole-round-trip total are different rules; which one applies is an open owner decision (distanceLimitAppliesTo).
function checkDistanceLimits(route, tripType, s) {
  const round = tripType === 'round-trip';
  const outKm = route.outboundMeters / 1000, retKm = round && isNum(route.returnMeters) ? route.returnMeters / 1000 : 0, totalKm = outKm + retKm;
  const warnings = [];
  const out = { warnings, outKm, retKm, totalKm, withinLimit: null, problem: null, action: 'manual_review' };
  if (!s) return out;
  if (!s.maxDistanceConfirmed) warnings.push(reason('LIMIT_PROVISIONAL', 'The maximum distance is a provisional working value awaiting owner approval.'));
  if (s.distanceLimitAppliesTo == null) warnings.push(reason('LIMIT_SCOPE_UNCONFIRMED', 'It is not decided whether the limit applies per leg or to the whole round trip; per leg was used.'));
  if (isNum(s.maxOneWayKm)) {
    const over = s.distanceLimitAppliesTo === 'roundTripTotal' ? totalKm > s.maxOneWayKm : Math.max(outKm, retKm) > s.maxOneWayKm;
    out.withinLimit = !over;
    if (over) {
      if (s.outOfRangeBehaviour == null) warnings.push(reason('OUT_OF_RANGE_POLICY_UNSET', 'No out-of-range behaviour is configured; sent to manual review rather than rejected.'));
      out.problem = reason('OUT_OF_RANGE', `The route is longer than the configured limit of ${s.maxOneWayKm} km.`);
      out.action = s.outOfRangeBehaviour === 'block' ? 'block' : 'manual_review';
      return out;
    }
  }
  if (isNum(s.minDistanceKm) && totalKm < s.minDistanceKm) out.problem = reason('BELOW_MINIMUM_DISTANCE', `The route is shorter than the configured minimum of ${s.minDistanceKm} km.`);
  return out;
}

/**
 * input: { tripType, categoryKey, passengers, stopsCount, multiDayFlag, requestedDays, departureAt: Date, returnAt: Date|null,
 *          route: { outboundMeters, returnMeters|null } }   (route must come from the server, never the browser)
 * returns an object whose status is 'complete' | 'unavailable'. A fare number exists ONLY when status is 'complete'.
 */
function estimateTrip(input, s) {
  const route = input.route;
  const round = input.tripType === 'round-trip';
  if (!route || !isNum(route.outboundMeters) || route.outboundMeters <= 0) return unavailable([reason('ROUTE_UNAVAILABLE', 'A trusted road distance is not available.')]);
  if (round && !(isNum(route.returnMeters) && route.returnMeters > 0)) return unavailable([reason('ROUTE_UNAVAILABLE', 'The return-leg distance is not available.')]);
  if (!input.categoryKey) return unavailable([reason('CATEGORY_NOT_CHOSEN', 'No vehicle category was chosen.')]);
  const cat = effectiveCategories(s).find((c) => c.key === input.categoryKey);
  if (!cat) return unavailable([reason('CATEGORY_UNKNOWN', 'That vehicle category is not offered.')]);

  const warnings = [];
  if (isNum(cat.seats)) {
    if (input.passengers > cat.seats) return unavailable([reason('CAPACITY_EXCEEDED', `This category seats ${cat.seats}; ${input.passengers} passengers were requested.`)]);
  } else warnings.push(reason('CAPACITY_NOT_VERIFIED', 'Seat capacity for this category is not set, so capacity was not checked.'));
  const ratePerKmPaise = approvedRateFor(cat); // fixed, server-side, never from the request

  // Distance limits (owner settings, if any; the 1,000 km value is provisional until the owner approves it)
  const limits = checkDistanceLimits(route, input.tripType, s);
  warnings.push(...limits.warnings);
  if (limits.problem) return unavailable([limits.problem], { action: limits.action, warnings });

  const bd = billableDistance(route, input.tripType);
  const billableMeters = bd.meters;
  const outboundKm = km1(route.outboundMeters), returnKm = round ? km1(route.returnMeters) : null, billableKm = billableMeters / 1000;
  const baseFare = baseFarePaise(billableMeters, ratePerKmPaise); // integer paise
  const lines = [{ code: 'BASE_FARE', label: `Road distance ${billableKm} km at \u20B9${rupees(ratePerKmPaise)}/km`, amountPaise: baseFare, type: 'base' }];

  // Days are informational (owner review); they never add a charge to the estimate.
  const days = round ? calendarDays(input.departureAt, input.returnAt) : Math.max(1, Math.floor(input.requestedDays || 1));
  const multiDay = days > 1 || !!input.multiDayFlag;
  const stops = input.stopsCount || 0;
  const excluded = [{ code: 'WAITING_NOT_ESTIMATED', message: 'Waiting time is unknown in advance; the owner adds it to the quote if it applies.', blocking: false }];

  const reviewReasons = [];
  if (stops > 0 && (s?.manualReview || {}).multiStop !== false) reviewReasons.push('MULTI_STOP');
  if (multiDay && (s?.manualReview || {}).multiDay !== false) reviewReasons.push('MULTI_DAY');

  return {
    status: 'complete', isEstimate: true, binding: false, action: null, reasons: [], warnings,
    category: { key: cat.key, label: cat.label, seats: cat.seats ?? null },
    ownerReviewRequired: reviewReasons.length > 0, message: ESTIMATE_TEXT,
    ratePerKmPaise, billingMethod: bd.method, currency: 'INR',
    distance: { outboundMeters: route.outboundMeters, returnMeters: round ? route.returnMeters : null, billableMeters },
    outboundKm, returnKm, billableKm, stopsCount: stops,
    billableMeters, days, nights: Math.max(0, days - 1), lines, subtotalPaise: baseFare, taxPaise: 0, taxLabel: null, totalPaise: baseFare,
    excluded, unresolvedCharges: [], manualReviewReasons: reviewReasons, notes: [ESTIMATE_TEXT, TOLLS_TEXT],
    rulesSnapshot: { settingsVersion: s?.version ?? null, categoryKey: cat.key, ratePerKmPaise, rateSource: 'approved_fixed_rates', roundTripBilling: 'sum_of_legs',
      maxOneWayKm: s?.maxOneWayKm ?? null, maxDistanceConfirmed: !!s?.maxDistanceConfirmed, distanceLimitAppliesTo: s?.distanceLimitAppliesTo ?? null },
  };
}

// Which owner decisions are still open? Used for the owner settings screen and honest warnings.
function listUnresolvedPolicies(s) {
  const u = [];
  const add = (code, label) => u.push({ code, label });
  if (!s) return [{ code: 'NO_SETTINGS', label: 'No pricing settings exist yet.' }];
  // Rates, round-trip billing and the fare formula are fixed in the backend (config/approvedRates.js), so they are not open decisions.
  if (!s.maxDistanceConfirmed) add('MAX_DISTANCE_UNCONFIRMED', 'Maximum distance (1,000 km working value) not approved');
  if (s.distanceLimitAppliesTo == null) add('DISTANCE_LIMIT_SCOPE', 'Limit per leg or per round trip not decided');
  if (s.minDistanceKm == null) add('MIN_DISTANCE', 'Minimum distance not decided');
  if (s.outOfRangeBehaviour == null) add('OUT_OF_RANGE', 'Out-of-range behaviour not decided');
  for (const c of s.vehicleCategories || []) if (c.seats == null) add('SEATS_' + c.key, `Seat capacity not set for ${c.label}`);
  if (s.waitingChargePerHourPaise == null) add('WAITING', 'Waiting charge not decided (used when you write a quote)');
  if (s.quoteValidityHours == null) add('QUOTE_VALIDITY', 'Quote validity not decided');
  return u;
}
// calculateFare is the clear public name; estimateTrip is kept so existing callers keep working.
const calculateFare = estimateTrip;
module.exports = { calculateFare, baseFarePaise, billableDistance, estimateTrip, listUnresolvedPolicies, calendarDays, checkDistanceLimits };
