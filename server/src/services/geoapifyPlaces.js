const { signSelection } = require('./placeSelection');
const ENDPOINT = 'https://api.geoapify.com/v1/geocode/autocomplete';
async function autocomplete(text, { apiKey, fetchImpl = globalThis.fetch, timeoutMs = 7000 } = {}) {
  if (!apiKey) return { ok: false, reason: 'not_configured' };
  const q = String(text || '').trim();
  if (q.length < 3) return { ok: true, suggestions: [] };
  const url = new URL(ENDPOINT);
  url.search = new URLSearchParams({ text: q, format: 'json', limit: '6', lang: 'en', filter: 'countrycode:in', bias: 'rect:68.1,20.1,74.5,24.7', apiKey }).toString();
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: ctl.signal });
    if (!res.ok) return { ok: false, reason: res.status === 429 ? 'quota_exceeded' : (res.status === 401 || res.status === 403 ? 'auth_error' : 'api_error') };
    const data = await res.json();
    const suggestions = (data.results || []).filter((x) => x && typeof x.place_id === 'string' && Number.isFinite(Number(x.lat)) && Number.isFinite(Number(x.lon)) && typeof x.formatted === 'string').map((x) => {
      const p = { placeId: x.place_id, label: x.formatted.slice(0, 250), lat: Number(x.lat), lng: Number(x.lon) };
      const parts = [x.address_line1, x.address_line2].filter(Boolean);
      return { ...p, main: String(x.address_line1 || x.name || x.formatted).slice(0, 120), secondary: String(x.address_line2 || '').slice(0, 160), selectionToken: signSelection(p, apiKey) };
    });
    return { ok: true, suggestions };
  } catch (e) { return { ok: false, reason: e && e.name === 'AbortError' ? 'timeout' : 'network' }; }
  finally { clearTimeout(timer); }
}
module.exports = { autocomplete };
