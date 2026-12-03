// Everything the OWNER dashboard sends to the server. The login token lives in sessionStorage (cleared when the tab closes).
// Every call carries "Authorization: Bearer <token>". A 401 clears the token so the dashboard sends the owner back to login.
const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const KEY = 'gomiles_owner_token';
export const getToken = () => { try { return sessionStorage.getItem(KEY) || ''; } catch { return ''; } };
export const setToken = (t) => { try { if (t) sessionStorage.setItem(KEY, t); else sessionStorage.removeItem(KEY); } catch { /* storage blocked */ } };

async function call(path, { method = 'GET', body } = {}) {
  if (!BASE) return { ok: false, reason: 'not_configured', message: 'The backend address is not set (VITE_API_URL).' };
  try {
    const r = await fetch(BASE + path, { method, headers: { 'Content-Type': 'application/json', ...(getToken() ? { Authorization: 'Bearer ' + getToken() } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const data = await r.json().catch(() => null);
    if (r.ok) return { ok: true, data };
    if (r.status === 401 && path !== '/api/owner/login') { setToken(''); return { ok: false, reason: 'unauthorized', message: 'Your session has ended. Please log in again.' }; }
    return { ok: false, reason: r.status === 429 ? 'rate_limited' : r.status === 503 ? 'unavailable' : 'server_error', status: r.status, data, message: data?.message, errors: data?.errors };
  } catch { return { ok: false, reason: 'network', message: 'Could not reach the server. Check your connection and try again.' }; }
}
export const errText = (r) => r.message || (r.errors ? Object.values(r.errors).flat().join(' ') : '') || 'Something went wrong. Please try again.';

export async function ownerLogin(email, password) { const r = await call('/api/owner/login', { method: 'POST', body: { email, password } }); if (r.ok) setToken(r.data.token); return r; }
export const ownerLogout = () => setToken('');
const qs = (o = {}) => { const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v)); const s = p.toString(); return s ? '?' + s : ''; };
const P = (path, body) => call(path, { method: 'POST', body });
export const api = {
  me: () => call('/api/owner/me'), system: () => call('/api/owner/system'),
  bookings: (f) => call('/api/owner/bookings' + qs(f)), booking: (id) => call(`/api/owner/bookings/${id}`), money: (id) => call(`/api/owner/bookings/${id}/money`),
  setStatus: (id, status, note) => P(`/api/owner/bookings/${id}/status`, { status, note }), recalcRoute: (id) => P(`/api/owner/bookings/${id}/route`, { recalculate: true }),
  quoteDraft: (id) => P(`/api/owner/bookings/${id}/quote-draft`), saveQuote: (id, body) => call(`/api/owner/quotes/${id}`, { method: 'PUT', body }), issueQuote: (id, body) => P(`/api/owner/quotes/${id}/issue`, body),
  confirm: (id) => P(`/api/owner/bookings/${id}/confirm`), trip: (id, action) => P(`/api/owner/bookings/${id}/trip`, { action }), cancel: (id, reason) => P(`/api/owner/bookings/${id}/cancel`, { reason }),
  offlinePayment: (id, body) => P(`/api/owner/bookings/${id}/payments/offline`, body), expenses: (id) => call(`/api/owner/bookings/${id}/expenses`), addExpense: (id, body) => P(`/api/owner/bookings/${id}/expenses`, body),
  payments: () => call('/api/owner/payments'), refunds: () => call('/api/owner/refunds'), createRefund: (paymentId, body) => P(`/api/owner/payments/${paymentId}/refunds`, body),
  processRefund: (id) => P(`/api/owner/refunds/${id}/process`), denyRefund: (id, note) => P(`/api/owner/refunds/${id}/deny`, { note }), completeRefund: (id, note) => P(`/api/owner/refunds/${id}/complete-manual`, { note }),
  customers: (q) => call('/api/owner/customers' + qs({ q })), customer: (id) => call(`/api/owner/customers/${id}`),
  vehicles: () => call('/api/owner/vehicles'), addVehicle: (b) => P('/api/owner/vehicles', b), patchVehicle: (id, b) => call(`/api/owner/vehicles/${id}`, { method: 'PATCH', body: b }),
  drivers: () => call('/api/owner/drivers'), addDriver: (b) => P('/api/owner/drivers', b), patchDriver: (id, b) => call(`/api/owner/drivers/${id}`, { method: 'PATCH', body: b }),
  createReservation: (b) => P('/api/owner/reservations', b), releaseReservation: (id, reason) => P(`/api/owner/reservations/${id}/release`, { reason }),
  settings: () => call('/api/owner/pricing-settings'), saveSettings: (b) => call('/api/owner/pricing-settings', { method: 'PUT', body: b }),
  notifications: () => call('/api/owner/notifications'), retryNotifications: () => P('/api/owner/notifications/retry'), messages: () => call('/api/owner/contact-messages'),
};
// Rupees <-> paise. Money is stored and sent as whole paise; people type rupees.
export const toPaise = (v) => { const n = Number(String(v).replace(/,/g, '')); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null; };
export const inr = (p) => (p == null ? '\u2014' : '\u20B9' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: p % 100 ? 2 : 0 }));
