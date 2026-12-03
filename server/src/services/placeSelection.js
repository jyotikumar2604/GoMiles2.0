// A signed selection proves that a location came from our server-side Geoapify autocomplete.
// The signature uses the server-only Geoapify key; coordinates sent by the browser are never trusted alone.
const crypto = require('crypto');
const payloadFor = (p) => [String(p.placeId), String(p.label), Number(p.lat).toFixed(6), Number(p.lng).toFixed(6)].join('|');
const signSelection = (p, secret) => crypto.createHmac('sha256', secret).update(payloadFor(p)).digest('hex');
function verifySelection(p, secret) {
  if (!secret || !p || typeof p.selectionToken !== 'string') return false;
  const expected = signSelection(p, secret);
  const a = Buffer.from(expected, 'hex'), b = Buffer.from(p.selectionToken, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
module.exports = { signSelection, verifySelection };
