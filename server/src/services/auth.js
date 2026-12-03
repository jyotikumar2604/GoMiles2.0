// Owner authentication building blocks. Uses only Node's built-in crypto (no extra packages).
//  - Passwords: scrypt with a random salt (slow on purpose, so stolen hashes are hard to crack).
//  - Login token: a signed HS256 token (header.payload.signature) with an expiry. The server never stores it.
const crypto = require('crypto');

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64, maxmem: 64 * 1024 * 1024 };
const scrypt = (password, salt, o = SCRYPT) => new Promise((res, rej) => crypto.scrypt(password, salt, o.keylen, { N: o.N, r: o.r, p: o.p, maxmem: o.maxmem }, (e, k) => (e ? rej(e) : res(k))));

async function hashPassword(password) {
  if (typeof password !== 'string' || !password) throw new Error('Password is required.');
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}
async function verifyPassword(password, stored) {
  try {
    const [alg, N, r, p, salt, hash] = String(stored || '').split('$');
    if (alg !== 'scrypt' || !salt || !hash || typeof password !== 'string') return false;
    const want = Buffer.from(hash, 'base64');
    const got = await scrypt(password, Buffer.from(salt, 'base64'), { N: Number(N), r: Number(r), p: Number(p), keylen: want.length, maxmem: SCRYPT.maxmem });
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  } catch { return false; }
}
// Used when the email is unknown, so a login attempt takes about as long either way (does not reveal which emails exist).
let dummy; const dummyHash = () => (dummy = dummy || hashPassword('not-a-real-password'));
const burnTime = async (password) => { await verifyPassword(password, await dummyHash()); };

// Password rules for NEW passwords only (the owner chooses it; we never ship a default password).
function checkPasswordStrength(password, email = '') {
  const errors = [];
  if (typeof password !== 'string' || password.length < 12) errors.push('Use at least 12 characters.');
  if (password && email && password.toLowerCase().includes(String(email).split('@')[0].toLowerCase()) && String(email).split('@')[0].length >= 3) errors.push('Do not include your email name in the password.');
  if (/^(.)\1+$/.test(password || '')) errors.push('Do not repeat a single character.');
  return { ok: errors.length === 0, errors };
}

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const sign = (data, secret) => crypto.createHmac('sha256', secret).update(data).digest('base64url');
function signToken(claims, secret, { hours = 8, now = Date.now() } = {}) {
  if (!secret || secret.length < 32) throw new Error('AUTH_SECRET must be at least 32 characters.');
  const iat = Math.floor(now / 1000);
  const head = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' })), body = b64u(JSON.stringify({ ...claims, iat, exp: iat + Math.round(hours * 3600) }));
  return `${head}.${body}.${sign(head + '.' + body, secret)}`;
}
// Returns the claims, or null for ANY problem (bad format, wrong algorithm, wrong signature, expired).
function verifyToken(token, secret, { now = Date.now() } = {}) {
  try {
    if (!secret || typeof token !== 'string') return null;
    const parts = token.split('.'); if (parts.length !== 3) return null;
    const head = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
    if (head.alg !== 'HS256') return null; // never trust the algorithm named inside the token
    const want = Buffer.from(sign(parts[0] + '.' + parts[1], secret)), got = Buffer.from(parts[2]);
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    if (!Number.isFinite(claims.exp) || claims.exp * 1000 <= now || claims.role !== 'owner' || !claims.sub) return null;
    return claims;
  } catch { return null; }
}
module.exports = { hashPassword, verifyPassword, burnTime, checkPasswordStrength, signToken, verifyToken };
