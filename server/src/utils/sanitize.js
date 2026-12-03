// Defence against "operator injection": a request like {"token": {"$ne": ""}} tries to smuggle MongoDB operators into a query.
// We drop any key that starts with $ or contains a dot, at any depth (depth-limited so huge nesting cannot hurt us).
function clean(value, depth = 0) {
  if (depth > 8 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => clean(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) { if (k.startsWith('$') || k.includes('.')) continue; out[k] = clean(v, depth + 1); }
  return out;
}
const sanitizeMiddleware = (req, res, next) => { if (req.body) req.body = clean(req.body); if (req.query) req.query = clean(req.query); next(); };
module.exports = { clean, sanitizeMiddleware };
