// Owner authentication. No database: the owner record and clock are test doubles.
const test = require('node:test'); const assert = require('node:assert/strict');
const crypto = require('crypto');
const { hashPassword, verifyPassword, checkPasswordStrength, signToken, verifyToken } = require('../src/services/auth');
const { makeOwnerAuth } = require('../src/middleware/ownerAuth');
const { makeAuthController } = require('../src/controllers/authController');
const redact = require('../src/utils/redact');
const { fakeRes } = require('./helpers');
const SECRET = 'x'.repeat(40);

test('passwords: hashed with a random salt, verified, never stored in plain text', async () => {
  const h1 = await hashPassword('correct horse battery'), h2 = await hashPassword('correct horse battery');
  assert.notEqual(h1, h2); assert.equal(h1.includes('correct horse'), false); assert.match(h1, /^scrypt\$16384\$8\$1\$/);
  assert.equal(await verifyPassword('correct horse battery', h1), true); assert.equal(await verifyPassword('wrong', h1), false);
  assert.equal(await verifyPassword('x', 'garbage'), false); assert.equal(await verifyPassword(undefined, h1), false); assert.equal(await verifyPassword('x', ''), false);
});
test('new passwords must be long enough and not contain the email name', () => {
  assert.equal(checkPasswordStrength('short').ok, false); assert.equal(checkPasswordStrength('a'.repeat(14)).ok, false);
  assert.equal(checkPasswordStrength('owner-secret-2026', 'owner@x.com').ok, false); assert.equal(checkPasswordStrength('a quiet green lantern', 'owner@x.com').ok, true);
});
test('tokens: valid, tampered, wrong secret, expired, wrong algorithm and wrong role are all handled', () => {
  const now = Date.now(); const t = signToken({ sub: 'o1', role: 'owner' }, SECRET, { hours: 1, now });
  assert.equal(verifyToken(t, SECRET, { now }).sub, 'o1');
  assert.equal(verifyToken(t, 'y'.repeat(40), { now }), null);
  const [h, b, s] = t.split('.'); const forged = Buffer.from(JSON.stringify({ sub: 'o1', role: 'owner', exp: 9999999999 })).toString('base64url');
  assert.equal(verifyToken(`${h}.${forged}.${s}`, SECRET, { now }), null);
  assert.equal(verifyToken(t, SECRET, { now: now + 3600 * 1000 + 1000 }), null);
  const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url'); assert.equal(verifyToken(`${none}.${b}.`, SECRET, { now }), null);
  const hs = (p) => { const hh = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'), bb = Buffer.from(JSON.stringify(p)).toString('base64url'); return `${hh}.${bb}.${crypto.createHmac('sha256', SECRET).update(hh + '.' + bb).digest('base64url')}`; };
  assert.equal(verifyToken(hs({ sub: 'o1', role: 'customer', exp: 9999999999 }), SECRET), null);
  for (const junk of ['', 'a.b', 'a.b.c.d', null, undefined, 42]) assert.equal(verifyToken(junk, SECRET), null);
  assert.throws(() => signToken({ sub: 'o1', role: 'owner' }, 'short'), /at least 32/);
});
test('owner middleware: no secret -> 503; no/bad/expired token -> 401; inactive or missing owner -> 401; valid -> next()', async () => {
  const good = signToken({ sub: 'o1', role: 'owner' }, SECRET); const owner = { _id: 'o1', email: 'o@x.com', name: 'O' };
  const run = async (mw, header) => { const res = fakeRes(); let nextCalled = false; const req = { get: (n) => (n.toLowerCase() === 'authorization' ? header : undefined) }; await mw(req, res, () => { nextCalled = true; }); return { res, nextCalled, req }; };
  assert.equal((await run(makeOwnerAuth({ secret: () => '' }), `Bearer ${good}`)).res.code, 503);
  const mw = makeOwnerAuth({ secret: () => SECRET, findOwner: async () => owner });
  for (const h of [undefined, '', 'Bearer', 'Bearer nonsense', 'Basic abc', `Bearer ${good}x`, 'x-owner-key: secret']) { const r = await run(mw, h); assert.equal(r.res.code, 401, String(h)); assert.equal(r.nextCalled, false); }
  assert.equal((await run(makeOwnerAuth({ secret: () => SECRET, findOwner: async () => null }), `Bearer ${good}`)).res.code, 401);
  assert.equal((await run(makeOwnerAuth({ secret: () => SECRET, findOwner: async () => ({ ...owner, active: false }) }), `Bearer ${good}`)).res.code, 401);
  const ok = await run(mw, `Bearer ${good}`); assert.equal(ok.nextCalled, true); assert.equal(ok.req.owner.email, 'o@x.com');
});

async function ownerDoc(password = 'a quiet green lantern') { const o = { _id: 'o1', email: 'owner@x.com', name: 'Owner', passwordHash: await hashPassword(password), active: true, failedLogins: 0, lockedUntil: null, saves: 0 }; o.save = async () => { o.saves++; }; return o; }
test('login: right password gives a token; wrong password and unknown email give the SAME 401; no secret leaks', async () => {
  const o = await ownerDoc(); const c = makeAuthController({ secret: () => SECRET, findByEmail: async (e) => (e === 'owner@x.com' ? o : null), now: () => new Date('2030-01-01T00:00:00Z') });
  const good = fakeRes(); await c.login({ body: { email: ' OWNER@x.com ', password: 'a quiet green lantern' } }, good);
  assert.equal(good.code, 200); assert.equal(verifyToken(good.body.token, SECRET, { now: Date.parse('2030-01-01T01:00:00Z') }).sub, 'o1'); assert.equal(JSON.stringify(good.body).includes('passwordHash'), false); assert.ok(o.lastLoginAt);
  const wrong = fakeRes(), unknown = fakeRes(), missing = fakeRes(), objectish = fakeRes();
  await c.login({ body: { email: 'owner@x.com', password: 'nope' } }, wrong); await c.login({ body: { email: 'ghost@x.com', password: 'nope' } }, unknown);
  await c.login({ body: {} }, missing); await c.login({ body: { email: { $ne: '' }, password: { $ne: '' } } }, objectish);
  for (const r of [wrong, unknown, missing, objectish]) assert.equal(r.code, 401);
  assert.deepEqual(wrong.body, unknown.body);
  const noSecret = fakeRes(); await makeAuthController({ secret: () => '' }).login({ body: { email: 'a@b.co', password: 'x' } }, noSecret); assert.equal(noSecret.code, 503);
});
test('login lockout: 5 wrong passwords lock the account, even the right password is refused until it expires', async () => {
  const o = await ownerDoc(); let t = new Date('2030-01-01T00:00:00Z');
  const c = makeAuthController({ secret: () => SECRET, findByEmail: async () => o, now: () => t });
  for (let i = 0; i < 5; i++) await c.login({ body: { email: 'owner@x.com', password: 'wrong' + i } }, fakeRes());
  assert.ok(o.lockedUntil > t);
  const locked = fakeRes(); await c.login({ body: { email: 'owner@x.com', password: 'a quiet green lantern' } }, locked); assert.equal(locked.code, 429);
  t = new Date(t.getTime() + 16 * 60000); const after = fakeRes(); await c.login({ body: { email: 'owner@x.com', password: 'a quiet green lantern' } }, after); assert.equal(after.code, 200); assert.equal(o.failedLogins, 0);
});
test('redaction also hides Google and Razorpay keys, not just database strings', () => {
  assert.equal(redact('failed key=AIzaSyA1234567890abcdefghijklmnopqrstu'), 'failed key=[redacted-google-key]');
  assert.equal(redact('rzp_live_AbCdEf123456 and rzp_test_XyZ789'), '[redacted-razorpay-key] and [redacted-razorpay-key]');
  assert.equal(redact('x mongodb+srv://u:p@c.mongodb.net/db y'), 'x mongodb://[redacted] y'); assert.equal(redact(null), '');
});
