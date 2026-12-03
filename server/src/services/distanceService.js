// DISTANCE SERVICE. Fetches and normalises TRUSTED road distance, duration and route geometry from Geoapify Routing.
// Called only by the server. Coordinates must originate from a signed Geoapify autocomplete selection.
// No fare logic lives here: see fareCalculator.js. Output is the single source of distance for estimates and bookings.
const redact = require('../utils/redact');
const ENDPOINT = 'https://api.geoapify.com/v1/routing';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const finitePoint = (p) => p && typeof p === 'object' && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)) && Math.abs(Number(p.lat)) <= 90 && Math.abs(Number(p.lng)) <= 180;
function classify(status, payload) {
  const err = payload && payload.error;
  const msg = String((payload && payload.message) || (err && typeof err === 'object' && err.message) || (typeof err === 'string' ? err : '')); 
  if (status === 429) return 'quota_exceeded';
  if (status === 401 || status === 403) return 'auth_error';
  if (status === 400 || status === 404 || /waypoint|route|location/i.test(msg)) return 'invalid_location';
  if (status >= 500) return 'api_error';
  return 'bad_request';
}
const detailOf = (payload) => { const err = payload && payload.error; return redact(String((payload && payload.message) || (err && typeof err === 'object' && [err.status, err.message].filter(Boolean).join(': ')) || (typeof err === 'string' ? err : ''))).slice(0, 180); };
const RETRYABLE = new Set(['api_error', 'timeout', 'network']);
async function geoapifyLeg({ origin, destination, stops = [] }, { apiKey, fetchImpl = globalThis.fetch, timeoutMs = 8000, retries = 1, wait = sleep } = {}) {
  const points = [origin, ...stops, destination];
  if (!points.every(finitePoint)) return { ok: false, reason: 'invalid_location' };
  const waypoints = points.map((p) => `${Number(p.lat)},${Number(p.lng)}`).join('|');
  const url = new URL(ENDPOINT);
  url.search = new URLSearchParams({ waypoints, mode: 'drive', apiKey }).toString();
  let last = { ok: false, reason: 'api_error' };
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, { signal: ctl.signal });
      if (!res.ok) {
        const payload = typeof res.json === 'function' ? await res.json().catch(() => null) : null;
        last = { ok: false, reason: classify(res.status, payload), status: res.status };
        const detail = detailOf(payload).split(String(apiKey)).join('[redacted-geoapify-key]'); if (detail) last.detail = detail;
      } else {
        return parseGeoapifyRoute(await res.json());
      }
    } catch (e) { last = { ok: false, reason: e && e.name === 'AbortError' ? 'timeout' : 'network' }; }
    finally { clearTimeout(timer); }
    if (!RETRYABLE.has(last.reason) || attempt === retries) break;
    await wait(250 * (attempt + 1));
  }
  if (['auth_error', 'quota_exceeded', 'bad_request', 'api_error'].includes(last.reason)) console.warn(`Geoapify route problem: ${last.reason} (HTTP ${last.status || 'n/a'})${last.detail ? ' - ' + last.detail : ''}`);
  return last;
}
// Pure: turns one Geoapify routing JSON response into { ok, distanceMeters, durationSeconds, geometry } or { ok:false, reason }.
function parseGeoapifyRoute(data) {
  const feature = data && data.features && data.features[0];
  const props = (feature && feature.properties) || {};
  const distanceMeters = Number(props.distance), durationSeconds = Number(props.time);
  if (!feature || !Number.isFinite(distanceMeters) || distanceMeters <= 0) return { ok: false, reason: 'no_route' };
  // One route through ALL waypoints (pickup > each stop in order > destination). Geoapify also reports each leg, kept for display;
  // distanceMeters is the whole-route total, so no segment is counted twice.
  const legs = Array.isArray(props.legs) ? props.legs.map((l) => ({ distanceMeters: Number(l && l.distance), durationSeconds: Number(l && l.time) || 0 })).filter((l) => Number.isFinite(l.distanceMeters) && l.distanceMeters >= 0) : [];
  return { ok: true, distanceMeters, durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : 0, geometry: feature.geometry || null, legs };
}
const fmtDuration = (seconds) => { const m = Math.round(seconds / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`; };
const normalise = (o, ret, tripType) => {
  const out = o.distanceMeters, back = ret ? ret.distanceMeters : null, secs = o.durationSeconds + (ret ? ret.durationSeconds : 0);
  const k = (m) => Math.round(m / 100) / 10;
  return { ok: true, source: 'geoapify', provider: 'geoapify_routing', fetchedAt: new Date(), tripType, outboundMeters: out, returnMeters: back, durationSeconds: secs,
    geometry: o.geometry || null, outboundLegs: o.legs || [], returnLegs: ret ? ret.legs || [] : null, distanceKm: Math.round(Math.round(out / 100) + (back == null ? 0 : Math.round(back / 100))) / 10, oneLegKm: k(out), returnLegKm: back == null ? null : k(back), durationMinutes: Math.round(secs / 60), durationText: fmtDuration(secs) };
};
const cache = new Map(), inflight = new Map();
const pointKey = (p) => finitePoint(p) ? `${p.placeId || ''}:${Number(p.lat).toFixed(5)},${Number(p.lng).toFixed(5)}` : String(p);
const keyOf = (t) => JSON.stringify([t.tripType, t.pickup, t.destination, ...(t.stops || [])].map((x, i) => i === 0 ? String(x) : pointKey(x)));
const clearCache = () => { cache.clear(); inflight.clear(); };
async function getRoute(trip, { apiKey, fetchImpl, cacheSeconds = 0, now = Date.now, wait } = {}) {
  if (!apiKey) return { ok: false, reason: 'not_configured' };
  const stops = trip.stops || [], key = keyOf({ ...trip, stops });
  if (cacheSeconds > 0) { const hit = cache.get(key); if (hit && now() - hit.at < cacheSeconds * 1000) return { ...hit.route, fromCache: true }; if (inflight.has(key)) return inflight.get(key); }
  const run = (async () => {
    const out = await geoapifyLeg({ origin: trip.pickup, destination: trip.destination, stops }, { apiKey, fetchImpl, wait });
    if (!out.ok) return out;
    let ret = null;
    if (trip.tripType === 'round-trip') { ret = await geoapifyLeg({ origin: trip.destination, destination: trip.pickup, stops: [...stops].reverse() }, { apiKey, fetchImpl, wait }); if (!ret.ok) return ret; }
    const route = normalise(out, ret, trip.tripType); if (cacheSeconds > 0) cache.set(key, { at: now(), route }); return route;
  })();
  if (cacheSeconds > 0) { inflight.set(key, run); run.finally(() => inflight.delete(key)); }
  return run;
}
const FAILURES = {
  not_configured: [503, 'route_service_not_configured', 'Route calculation is not set up yet. The owner will review your request manually.'],
  invalid_location: [422, 'invalid_location', 'We could not find one of the locations. Choose a place from the suggestions and try again.'],
  same_location: [422, 'same_location', 'Pickup and destination appear to be the same place.'],
  no_route: [422, 'no_route', 'No driving route was found between these places.'],
  quota_exceeded: [503, 'route_service_busy', 'Route calculation is busy right now. Please try again in a few minutes.'],
  auth_error: [503, 'route_service_unavailable', 'Route calculation is temporarily unavailable.'],
  timeout: [504, 'route_timeout', 'Route calculation took too long. Please try again.'],
};
const describeRouteFailure = (reason) => { const [http, code, message] = FAILURES[reason] || [502, 'route_service_error', 'Route calculation failed. Please try again.']; return { http, code, message }; };
// getTripDistance is the clear public name; getRoute is kept so existing callers keep working.
const getTripDistance = getRoute;
module.exports = { getTripDistance, parseGeoapifyRoute, getRoute, geoapifyLeg, describeRouteFailure, classify, clearCache, fmtDuration };
