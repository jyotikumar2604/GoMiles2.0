// Server-side validation of what the browser sends. Anything not listed here (fare, distance, status, payment...)
// is simply ignored, so a browser can never push a price, distance or confirmation into the system.
const MOBILE = /^(\+91)?[6-9]\d{9}$/;
const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');
const parseIst = (date, time) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !/^\d{2}:\d{2}$/.test(time || '')) return null;
  const d = new Date(`${date}T${time}:00+05:30`); // customers enter India time
  return Number.isNaN(d.getTime()) ? null : d;
};

// A location must be selected from server-proxied Geoapify suggestions. Coordinates are stored for routing;
// the public controller verifies the signed selection token whenever the Geoapify key is configured.
const PLACE_ID = /^[A-Za-z0-9_-]{10,300}$/;
function parseLocation(x, what) {
  const obj = x && typeof x === 'object' && !Array.isArray(x) ? x : null;
  const placeId = obj && typeof obj.placeId === 'string' ? obj.placeId.trim() : '';
  const label = obj ? clean(obj.label, 250) : '';
  const lat = obj ? Number(obj.lat) : NaN, lng = obj ? Number(obj.lng) : NaN;
  const selectionToken = obj && typeof obj.selectionToken === 'string' ? obj.selectionToken : '';
  if (!PLACE_ID.test(placeId) || !label || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || !/^[a-f0-9]{64}$/i.test(selectionToken)) return { error: `Select ${what} from the suggestions.` };
  return { value: { placeId, label, lat, lng, selectionToken } };
}
function parseStops(raw) {
  if (raw === undefined || raw === null) return { value: [] };
  if (!Array.isArray(raw)) return { error: 'Stops must be places chosen from the suggestions.' };
  if (raw.length > 8) return { error: 'You can add at most 8 stops.' };
  const value = [];
  for (let i = 0; i < raw.length; i++) { const r = parseLocation(raw[i], `stop ${i + 1}`); if (r.error) return { error: r.error }; value.push(r.value); }
  return { value };
}

function validateTrip(trip, { now = new Date() } = {}) {
  const t = trip && typeof trip === 'object' ? trip : {};
  const errors = {};
  const tripType = t.tripType === 'round-trip' ? 'round-trip' : t.tripType === 'one-way' ? 'one-way' : null;
  if (!tripType) errors.tripType = 'Choose one-way or round trip.';
  const pu = parseLocation(t.pickup, 'a pickup location'), de = parseLocation(t.destination, 'a destination');
  if (pu.error) errors.pickup = pu.error;
  if (de.error) errors.destination = de.error;
  else if (pu.value && pu.value.placeId === de.value.placeId) errors.destination = 'Destination must differ from pickup.';
  const st = parseStops(t.stops);
  if (st.error) errors.stops = st.error;
  const departureAt = parseIst(t.date, t.time);
  if (!departureAt) errors.departure = 'A valid departure date and time are required.';
  else if (departureAt <= now) errors.departure = 'Departure must be in the future.';
  let returnAt = null;
  if (tripType === 'round-trip') {
    returnAt = parseIst(t.returnDate, t.returnTime);
    if (!returnAt) errors.return = 'A valid return date and time are required.';
    else if (departureAt && returnAt <= departureAt) errors.return = 'Return must be after departure.';
  }
  const passengers = Number(t.passengers);
  if (!Number.isInteger(passengers) || passengers < 1 || passengers > 20) errors.passengers = 'Passengers must be a whole number from 1 to 20.';
  // Travel days: a separate field (never mixed with stops). For round trips the server derives the days from the dates instead.
  const requestedDays = t.days === undefined || t.days === null || t.days === '' ? 1 : Number(t.days);
  if (!Number.isInteger(requestedDays) || requestedDays < 1 || requestedDays > 30) errors.days = 'Travel days must be a whole number from 1 to 30.'; // 30 is only a sanity limit, not a business rule
  return { ok: Object.keys(errors).length === 0, errors,
    value: { tripType, pickup: pu.value, destination: de.value, stops: st.value || [], departureAt, returnAt, passengers, requestedDays,
      multiDay: requestedDays > 1, vehicleKey: clean(t.vehicle, 40).toLowerCase(), notes: clean(t.notes, 1000) } };
}

// For route calculation only: places and trip type (no dates, passengers or contact needed).
function validateRoutePoints(trip) {
  const t = trip && typeof trip === 'object' ? trip : {};
  const errors = {};
  const pu = parseLocation(t.pickup, 'a pickup location'), de = parseLocation(t.destination, 'a destination');
  if (pu.error) errors.pickup = pu.error;
  if (de.error) errors.destination = de.error;
  else if (pu.value && pu.value.placeId === de.value.placeId) errors.destination = 'Destination must differ from pickup.';
  const st = parseStops(t.stops);
  if (st.error) errors.stops = st.error;
  const tripType = t.tripType === 'round-trip' ? 'round-trip' : 'one-way';
  return { ok: Object.keys(errors).length === 0, errors, value: { tripType, pickup: pu.value, destination: de.value, stops: st.value || [] } };
}

function validateContact(c) {
  const x = c && typeof c === 'object' ? c : {};
  const errors = {};
  const name = clean(x.name, 100), email = clean(x.email, 150).toLowerCase();
  const mobileRaw = clean(x.phone, 20).replace(/[\s-]/g, '');
  if (!name) errors.name = 'Name is required.';
  if (!MOBILE.test(mobileRaw)) errors.phone = 'Enter a valid 10-digit Indian mobile number.';
  if (email && !/^\S+@\S+\.\S+$/.test(email)) errors.email = 'Enter a valid email address or leave it blank.';
  return { ok: Object.keys(errors).length === 0, errors, value: { name, mobile: '+91' + mobileRaw.slice(-10), email, notes: clean(x.notes, 1000) } };
}
module.exports = { validateTrip, validateRoutePoints, validateContact, parseIst, parseLocation, PLACE_ID };
