// All server communication lives here. The Express API is in /server. While VITE_API_URL is empty every call
// resolves to { ok:false, reason:'not_configured' } and the UI says so honestly instead of faking success.
//
// Contract (see server/docs/BACKEND_PLAN.md). Not built yet: /api/contact and /api/auth/login.
//  POST /api/pricing/estimate  -> { distanceKm, durationMin, fareEstimate|null, estimate, ... }  (computed on the server; see server/docs/BACKEND_PLAN.md)
//  POST /api/bookings        -> { reference, trackingToken }  (a request, never a confirmed booking)
//  GET  /api/bookings/:ref?token=  -> { ref, status, route, tripType, date, passengers, quote|null, payment:null }
//  POST /api/contact   (stored for the owner)
//  POST /api/bookings/:ref/payments/order | /verify   (Razorpay advance; the server decides the amount)
const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
export const isBackendConfigured = Boolean(BASE);

async function call(path, { method = 'GET', body } = {}) {
  if (!BASE) return { ok: false, reason: 'not_configured' };
  try {
    const r = await fetch(BASE + path, {
      method, // no cookies are used (customers use a tracking code, the owner a Bearer token), so no credentials mode is needed
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => null);
    if (r.ok) return { ok: true, data };
    // 400 = the server rejected the details; keep its field messages so the UI can show them
    if (r.status === 400 && data?.errors) return { ok: false, reason: 'validation', status: 400, errors: data.errors };
    if (data?.message) return { ok: false, reason: 'server_error', status: r.status, data, message: data.message }; // the server's own plain-English explanation
    return { ok: false, reason: 'server_error', status: r.status, data };
  } catch { return { ok: false, reason: 'network' }; }
}

export const getRouteEstimate = (p) => call('/api/pricing/estimate', { method: 'POST', body: p });
export const calculateRoute = (p) => call('/api/routes/calculate', { method: 'POST', body: p }); // distance and time only, no price
export const submitTripRequest = (p) => call('/api/bookings', { method: 'POST', body: p });
// The tracking code is shown once when a request is submitted; without it the server answers 404.
export const getBooking = (ref, token) => call(`/api/bookings/${encodeURIComponent(ref)}?token=${encodeURIComponent(token || '')}`);
export const getVehicleCategories = () => call('/api/pricing/vehicle-categories');
export const respondToQuote = (ref, token, action) => call(`/api/bookings/${encodeURIComponent(ref)}/quote-response`, { method: 'POST', body: { token, action } });
export const sendContact = (p) => call('/api/contact', { method: 'POST', body: p });

export const createPaymentOrder = (ref, token) => call(`/api/bookings/${encodeURIComponent(ref)}/payments/order`, { method: 'POST', body: { token } });
export const verifyPayment = (ref, token, r) => call(`/api/bookings/${encodeURIComponent(ref)}/payments/verify`, { method: 'POST', body: { token, ...r } });

export const reasonText = (res, what = 'This action') =>
  res.reason === 'validation' ? `Please check your details: ${Object.values(res.errors).join(' ')}`
  : res.message ? res.message
  : res.reason === 'not_configured' ? `${what} is not available yet because the backend is not connected. Nothing was sent.`
  : res.reason === 'network' ? 'Could not reach the server. Check your connection and try again.'
  : 'The server could not complete this. Try again in a moment.';
