// Place search for the booking form. All lookups go through OUR backend (Geoapify autocomplete); the Geoapify key never reaches the browser.
// Each suggestion carries a server-signed selectionToken: the server refuses any place it did not issue.
const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
export const locationSearchConfigured = Boolean(BASE);
export class LocationError extends Error { constructor(code, message) { super(message || code); this.code = code; } }
export async function searchPlaces(input) {
  if (!BASE) throw new LocationError('no_key');
  const r = await fetch(`${BASE}/api/locations/autocomplete?q=${encodeURIComponent(input)}`);
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new LocationError(data?.error || 'search_failed', data?.message || 'Place search is unavailable.');
  return (data?.suggestions || []).map((p) => ({ ...p, prediction: p }));
}
export function placePosition(suggestion) {
  const lat = Number(suggestion?.lat), lng = Number(suggestion?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new LocationError('no_location');
  return { lat, lng };
}
export function friendlyLocationError(e) {
  if (e?.code === 'no_key') return 'Location search is not set up yet. Check the backend URL and the Geoapify key on the server.';
  if (e?.code === 'auth_error') return 'Location search is not authorised. The Geoapify server key needs attention.';
  if (e?.code === 'timeout' || e?.code === 'network') return 'Place search is unavailable right now. Check your connection and try again.';
  return e?.message || 'Place search is unavailable right now. Please try again.';
}
