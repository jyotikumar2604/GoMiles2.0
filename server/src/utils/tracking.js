// The customer's tracking code is shown ONCE; only its sha256 hash is stored. Comparison is constant-time.
const crypto = require('crypto');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const sameHash = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
module.exports = { sha, sameHash };
