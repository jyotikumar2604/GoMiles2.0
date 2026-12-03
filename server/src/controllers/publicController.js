// Customer-facing endpoints. The browser may send trip details and a contact; it can NOT send a fare, a distance,
// a status or a payment result: those fields are never read.
const crypto = require('crypto');
const config = require('../config');
const { estimateTrip, checkDistanceLimits } = require('../services/fareCalculator');
const { effectiveCategories } = require('../config/approvedRates');
const { calendarDays } = require('../services/fareCalculator');
const { validateTrip, validateRoutePoints, validateContact } = require('../services/tripValidation');
const { getRoute, describeRouteFailure } = require('../services/distanceService');
const { autocomplete } = require('../services/geoapifyPlaces');
const { verifySelection } = require('../services/placeSelection');
const ID = /^[a-f0-9]{24}$/i; // a MongoDB id looks like this; checking it first avoids database errors on junk input

const { sha, sameHash } = require('../utils/tracking');
const { summarize } = require('../services/paymentRules');
const newReference = () => { const d = new Date(); return `B-${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`; };
const effectiveDays = (t) => (t.tripType === 'round-trip' ? calendarDays(t.departureAt, t.returnAt) : t.requestedDays || 1); // round trip: from the dates
const istDate = (d) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
const stripInternal = ({ rulesSnapshot, ...rest }) => rest; // rate details stay on the server

// Default dependencies use the database. Tests pass fakes instead, so the logic runs without MongoDB or Geoapify.
// If two requests ever get the same random reference, try again with a new one (the database refuses duplicates).
async function createWithUniqueReference(createFn, doc, makeRef, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try { return await createFn(i === 0 ? doc : { ...doc, reference: makeRef() }); }
    catch (e) { if (!(e && e.code === 11000 && /reference/i.test(String(e.message)))) throw e; }
  }
  throw new Error('Could not generate a unique booking reference.');
}

const defaultDeps = () => ({
  notify: (...a) => require('../services/notifications').safeNotify(...a), // never breaks a booking if messaging fails
  dbState: () => require('../db').dbState(),
  listVehicles: () => require('../models/Vehicle').find({ status: 'active' }).sort({ displayName: 1 }).lean(),
  findVehicle: (id) => require('../models/Vehicle').findById(id).lean(),
  getSettings: () => require('../models/PricingSettings').findOne({ key: 'default' }).lean(),
  getRoute: (trip) => getRoute(trip, { apiKey: config.geoapifyApiKey, cacheSeconds: config.routeCacheSeconds }),
  autocomplete: (q) => autocomplete(q, { apiKey: config.geoapifyApiKey }),
  verifyTrip: (trip) => !config.geoapifyApiKey || [trip.pickup, trip.destination, ...(trip.stops || [])].every((p) => verifySelection(p, config.geoapifyApiKey)),
  upsertCustomer: (c) => require('../models/Customer').findOneAndUpdate({ mobile: c.mobile }, { $set: { name: c.name, email: c.email } }, { upsert: true, new: true, setDefaultsOnInsert: true }),
  createBooking: (doc) => createWithUniqueReference((d) => require('../models/Booking').create(d), doc, newReference),
  findBooking: (ref) => require('../models/Booking').findOne({ reference: ref }),
  findQuote: (id) => (id ? require('../models/Quote').findById(id) : null),
  findPayments: (bookingId) => require('../models/Payment').find({ bookingId }).lean(),
});

// Turns validated trip + trusted route + settings into the customer-safe estimate response.
function buildEstimate(trip, settings, route) {
  const cats = effectiveCategories(settings);
  const chosen = cats.find((c) => c.key === trip.vehicleKey);
  const keys = cats.map((c) => c.key); // every category is priced from the same server-side route; none is picked for the customer
  const base = { tripType: trip.tripType, passengers: trip.passengers, stopsCount: trip.stops.length, multiDayFlag: effectiveDays(trip) > 1, requestedDays: trip.requestedDays, departureAt: trip.departureAt, returnAt: trip.returnAt, route: route.ok ? route : null };
  const results = keys.map((k) => estimateTrip({ ...base, categoryKey: k }, settings));
  const outM = route.ok ? route.outboundMeters : null;
  const retM = route.ok && typeof route.returnMeters === 'number' && Number.isFinite(route.returnMeters) ? route.returnMeters : null;
  const totalM = route.ok ? route.outboundMeters + (route.returnMeters || 0) : null;
  const returnLegKm = retM == null ? (trip.tripType === 'round-trip' && outM != null ? Math.round(outM / 100) / 10 : null) : Math.round(retM / 100) / 10;
  const one = chosen ? results[keys.indexOf(chosen.key)] : null; // the customer's choice, if any
  return {
    // Total shown = sum of the legs as shown (0.1 km each), which is exactly what is billed, so the customer can check the arithmetic.
    distanceKm: totalM == null ? null : Math.round((Math.round(outM / 100) + (retM == null ? 0 : Math.round(retM / 100)))) / 10,
    oneLegKm: outM == null ? null : Math.round(outM / 100) / 10,
    outboundKm: outM == null ? null : Math.round(outM / 100) / 10,
    returnLegKm,
    durationMin: route.ok ? Math.round(route.durationSeconds / 60) : null,
    // A rupee figure is only given for a COMPLETE estimate for one chosen category. Otherwise the owner will quote.
    fareEstimate: one && one.status === 'complete' ? one.totalPaise / 100 : null,
    durationText: route.ok ? route.durationText : null,
    trip: { origin: trip.pickup.label, destination: trip.destination.label, stops: trip.stops.map((s) => s.label), tripType: trip.tripType, passengers: trip.passengers, departureAt: trip.departureAt, returnAt: trip.returnAt,
      requestedDays: effectiveDays(trip), vehicleKey: trip.vehicleKey || null },
    route: { available: !!route.ok, source: route.ok ? route.source : 'unavailable', fetchedAt: route.ok ? route.fetchedAt : null,
      geometry: route.ok ? route.geometry || null : null, // GeoJSON route path for display only
     
      unavailableReason: route.ok ? null : route.reason, userMessage: route.ok ? null : describeRouteFailure(route.reason).message },
    estimate: one ? stripInternal(one) : null,
    estimates: results.length ? results.map((r, i) => {
      const c = cats.find((cat) => cat.key === keys[i]) || null;
      return {
        ...stripInternal(r),
        categoryKey: keys[i] || null,
        categoryLabel: c ? c.label : keys[i] || null,
        category: c ? { key: c.key, label: c.label, seats: c.seats ?? null } : null,
      };
    }) : [],
    estimateIsNotAQuote: true,
  };
}
// A vehicle choice is optional, but if one is given it must be a category that is offered (never silently treated as 'no preference').
const unknownVehicle = (trip, settings) => (trip.vehicleKey && !effectiveCategories(settings).some((c) => c.key === trip.vehicleKey)
  ? { error: 'validation', errors: { vehicle: 'Choose one of the available vehicle categories.' } } : null);
const reviewReasons = (trip, settings, est) => {
  const r = new Set();
  const mr = settings?.manualReview || {};
  if (trip.stops.length && mr.multiStop !== false) r.add('MULTI_STOP');
  if (effectiveDays(trip) > 1 && mr.multiDay !== false) r.add('MULTI_DAY');
  (est?.reasons || []).forEach((x) => r.add(x.code));
  if (!est || est.status !== 'complete') r.add('NO_COMPLETE_ESTIMATE');
  return [...r];
};

exports.makePublicController = (overrides = {}) => {
  const deps = { ...defaultDeps(), ...overrides };
  return {
    async autocomplete(req, res) {
      const q = String(req.query.q || '').trim();
      if (q.length < 3) return res.json({ suggestions: [] });
      const result = await deps.autocomplete(q);
      if (!result.ok) { const f = describeRouteFailure(result.reason); return res.status(f.http).json({ error: f.code, message: result.reason === 'not_configured' ? 'Place search is not set up yet: the Geoapify key is missing on the server.' : 'Place search is temporarily unavailable. Please try again.' }); }
      res.set('Cache-Control', 'no-store'); res.json({ suggestions: result.suggestions });
    },

    health(req, res) { // no secrets: only whether the app is up and whether the database is connected
      const database = deps.dbState();
      const up = database === 'connected';
      // Booleans only, never keys: lets the UI say honestly what is and is not configured.
      const integrations = { locationAndRouting: !!config.geoapifyApiKey, payments: !!(config.razorpay.keyId && config.razorpay.keySecret), paymentWebhook: !!config.razorpay.webhookSecret, notifications: config.notify.provider === 'smtp' && !!config.notify.smtpUrl ? 'smtp' : 'not_configured' };
      res.status(up ? 200 : 503).json({ ok: up, status: up ? 'ok' : 'degraded', database, integrations, time: new Date().toISOString() });
    },

    // Public vehicle listing: display fields only (never registration numbers or notes). Listing a vehicle does NOT mean it is
    // free on any date: availability is decided by the owner against reservations.
    async listVehicles(req, res) {
      const rows = await deps.listVehicles();
      res.json({ vehicles: rows.map((v) => ({ id: String(v._id), displayName: v.displayName, categoryKey: v.categoryKey, seats: v.seats })), availabilityNote: 'Availability is confirmed by the owner for your dates.' });
    },
    async getVehicle(req, res) {
      const id = String(req.params.id || '');
      const v = ID.test(id) ? await deps.findVehicle(id) : null;
      if (!v || v.status !== 'active') return res.status(404).json({ error: 'not_found' });
      res.json({ vehicle: { id: String(v._id), displayName: v.displayName, categoryKey: v.categoryKey, seats: v.seats } });
    },

    async vehicleCategories(req, res) { // names and capacities only; rates are never exposed here
      const s = await deps.getSettings();
      const list = effectiveCategories(s).map((c) => ({ key: c.key, label: c.label, seats: c.seats ?? null }));
      res.json({ categories: list, configured: list.length > 0 });
    },

    // POST /api/routes/calculate : trusted road distance and duration only, plus whether it fits the configured limit. No price.
    async calculateRoute(req, res) {
      const v = validateRoutePoints(req.body?.trip || req.body);
      if (!v.ok) return res.status(400).json({ error: 'validation', errors: v.errors });
      if (!deps.verifyTrip(v.value)) return res.status(400).json({ error: 'validation', message: 'Please select each location from the suggestions again.' });
      const route = await deps.getRoute(v.value);
      if (!route.ok) { const f = describeRouteFailure(route.reason); return res.status(f.http).json({ error: f.code, message: f.message }); }
      const settings = await deps.getSettings();
      const lim = settings ? checkDistanceLimits(route, v.value.tripType, settings) : null;
      res.json({
        route: { source: route.source, fetchedAt: route.fetchedAt, tripType: v.value.tripType, stopsCount: v.value.stops.length, distanceKm: route.distanceKm, oneLegKm: route.oneLegKm, returnLegKm: route.returnLegKm,
          durationMinutes: route.durationMinutes, durationText: route.durationText, geometry: route.geometry || null },
        distanceCheck: lim ? { maxOneWayKm: settings.maxOneWayKm ?? null, limitIsProvisional: !settings.maxDistanceConfirmed, appliesTo: settings.distanceLimitAppliesTo ?? null, withinLimit: lim.withinLimit, action: lim.problem ? lim.action : null } : null,
        isPrice: false, note: 'Distance and time describe the road. They are not a fare.',
      });
    },

    async estimate(req, res) { // POST /api/route-estimate  (flat trip fields, or { trip })
      const v = validateTrip(req.body?.trip || req.body);
      if (!v.ok) return res.status(400).json({ error: 'validation', errors: v.errors });
      if (!deps.verifyTrip(v.value)) return res.status(400).json({ error: 'validation', message: 'Please select each location from the suggestions again.' });
      const settings = await deps.getSettings();
      const badVehicle = unknownVehicle(v.value, settings); if (badVehicle) return res.status(400).json(badVehicle);
      res.json(buildEstimate(v.value, settings, await deps.getRoute(v.value)));
    },

    async submit(req, res) { // POST /api/trip-requests  { trip, contact }
      const tv = validateTrip(req.body?.trip), cv = validateContact(req.body?.contact);
      if (!tv.ok || !cv.ok) return res.status(400).json({ error: 'validation', errors: { ...tv.errors, ...cv.errors } });
      const trip = tv.value;
      const settings = await deps.getSettings();
      if (!deps.verifyTrip(trip)) return res.status(400).json({ error: 'validation', message: 'Please select each location from the suggestions again.' });
      const badVehicle = unknownVehicle(trip, settings); if (badVehicle) return res.status(400).json(badVehicle);
      // Everything below is recomputed here from the server-side route and the approved rates; the browser's numbers are never read.
      const route = await deps.getRoute(trip);
      const out = buildEstimate(trip, settings, route);
      const first = out.estimate || null; // no vehicle chosen: store NO single-vehicle fare (the customer was shown each category)
      const token = crypto.randomBytes(12).toString('hex');
      const customer = await deps.upsertCustomer(cv.value);
      const booking = await deps.createBooking({
        reference: newReference(), trackingTokenHash: sha(token), customerId: customer._id,
        contact: { name: cv.value.name, mobile: cv.value.mobile, email: cv.value.email },
        tripType: trip.tripType, pickup: trip.pickup.label, destination: trip.destination.label, stops: trip.stops.map((s) => s.label),
        pickupPlace: trip.pickup, destinationPlace: trip.destination, stopPlaces: trip.stops, requestedDays: trip.requestedDays,
        departureAt: trip.departureAt, returnAt: trip.returnAt, passengers: trip.passengers, vehicleCategoryKey: trip.vehicleKey,
        multiDay: effectiveDays(trip) > 1, tripDays: effectiveDays(trip), notes: cv.value.notes, createdBy: 'customer',
        routeSnapshot: route.ok ? { source: 'geoapify', outboundMeters: route.outboundMeters, returnMeters: route.returnMeters, durationSeconds: route.durationSeconds, provider: route.provider, fetchedAt: route.fetchedAt } : { source: 'unavailable' },
        estimate: first, manualReviewReasons: reviewReasons(trip, settings, first),
        status: 'pending', statusHistory: [{ from: null, to: 'pending', by: 'customer', note: 'Request submitted' }],
      });
      const when = trip.departureAt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
      await deps.notify('request_received', { reference: booking.reference, customerName: cv.value.name, customerEmail: cv.value.email, route: `${trip.pickup.label} to ${trip.destination.label}` });
      await deps.notify('new_request', { reference: booking.reference, route: `${trip.pickup.label} to ${trip.destination.label}`, when, passengers: trip.passengers });
      // The tracking code is shown ONCE. Only its hash is stored. The booking is NOT confirmed: it waits for the owner.
      res.status(201).json({ reference: booking.reference, trackingToken: token, status: 'pending', message: 'Request received. The owner will review it and send a quote.' });
    },

    async getBooking(req, res) { // GET /api/bookings/:reference?token=...
      const b = await deps.findBooking(String(req.params.reference || '').toUpperCase());
      if (!b || !sameHash(b.trackingTokenHash, sha(req.query.token || ''))) return res.status(404).json({ error: 'not_found' }); // same answer for wrong ref or wrong code
      const q = await deps.findQuote(b.currentQuoteId);
      const money = q && q.status !== 'draft' ? summarize({ quote: q, payments: await deps.findPayments(b._id) }) : null; // what is owed / paid (refunds are handled by the owner)
      res.json(exports.customerView(b, q, money));
    },

    async respondToQuote(req, res) { // POST /api/bookings/:reference/quote-response { token, action }
      const b = await deps.findBooking(String(req.params.reference || '').toUpperCase());
      if (!b || !sameHash(b.trackingTokenHash, sha(req.body?.token || ''))) return res.status(404).json({ error: 'not_found' });
      const action = req.body?.action;
      if (!['accept', 'decline'].includes(action)) return res.status(400).json({ error: 'validation', message: 'action must be accept or decline.' });
      const q = await deps.findQuote(b.currentQuoteId);
      if (b.status !== 'quoted' || !q || q.status !== 'issued') return res.status(409).json({ error: 'no_open_quote', message: 'There is no open quote to respond to.' });
      if (b.routeChangedAfterQuote) return res.status(409).json({ error: 'quote_needs_revision', message: 'The route changed, so the owner must send a revised quote first.' });
      if (!q.noExpiry && q.validUntil && q.validUntil <= new Date()) return res.status(409).json({ error: 'quote_expired', message: 'This quote has expired. Ask the owner for a new one.' });
      const accept = action === 'accept';
      q.status = accept ? 'accepted' : 'declined'; q[accept ? 'acceptedAt' : 'declinedAt'] = new Date(); await q.save();
      const to = accept ? 'accepted' : 'pending'; // accepted = awaiting advance payment. NOT confirmed.
      b.statusHistory.push({ from: b.status, to, by: 'customer', note: accept ? 'Quote accepted' : 'Quote declined' }); b.status = to; await b.save();
      if (accept) await deps.notify('quote_accepted', { reference: b.reference, route: `${b.pickup} to ${b.destination}` });
      res.json({ status: b.status, message: accept ? 'Quote accepted. Your booking is confirmed only after the advance payment is verified.' : 'Quote declined.' });
    },
  };
};

// What a customer may see: never owner notes, internal rate snapshots, or other people's data.
exports.customerView = (b, q, money = null) => ({
  ref: b.reference, reference: b.reference, status: b.status,
  route: `${b.pickup} to ${b.destination}`, tripType: b.tripType === 'round-trip' ? 'Round trip' : 'One-way',
  date: istDate(b.departureAt), returnDate: b.returnAt ? istDate(b.returnAt) : null, passengers: b.passengers, stops: b.stops,
  estimate: b.estimate ? stripInternal(b.estimate) : null,
  quote: q && q.status !== 'draft' ? { versionNumber: q.versionNumber, status: (q.status === 'issued' && !q.noExpiry && q.validUntil && q.validUntil <= new Date()) ? 'expired' : q.status,
    lineItems: q.lineItems, subtotalPaise: q.subtotalPaise, taxPaise: q.taxPaise, totalPaise: q.totalPaise, advanceRequiredPaise: q.advanceRequiredPaise,
    tollsExcludedText: q.tollsExcludedText, validUntil: q.validUntil, noExpiry: q.noExpiry, notes: q.notes } : null,
  routeChangedAfterQuote: !!b.routeChangedAfterQuote,
  payment: money && { totalPaise: money.totalPaise, paidPaise: money.paidPaise, outstandingPaise: money.outstandingPaise, advanceRequiredPaise: money.advanceRequiredPaise, advanceSatisfied: money.advanceSatisfied },
});
exports.buildEstimate = buildEstimate;
exports.createWithUniqueReference = createWithUniqueReference;
