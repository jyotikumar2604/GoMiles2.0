const config = require('../config');
const { verifyPassword, burnTime, signToken } = require('../services/auth');
const MAX_FAILS = 5, LOCK_MINUTES = 15; // security settings, not business rules

// Owner login. Unknown email and wrong password give the SAME answer. Repeated failures lock the account briefly.
exports.makeAuthController = (overrides = {}) => {
  const deps = {
    secret: () => config.authSecret, hours: () => config.authTokenHours, now: () => new Date(),
    findByEmail: (email) => require('../models/Owner').findOne({ email }),
    ...overrides,
  };
  return {
    async login(req, res) {
      if (!deps.secret()) return res.status(503).json({ error: 'owner_auth_not_configured', message: 'The server has no AUTH_SECRET yet.' });
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 200) : '';
      const password = typeof req.body?.password === 'string' ? req.body.password.slice(0, 200) : '';
      const bad = () => res.status(401).json({ error: 'invalid_credentials', message: 'Email or password is incorrect.' });
      if (!email || !password) return bad();
      const owner = await deps.findByEmail(email);
      if (!owner || owner.active === false) { await burnTime(password); return bad(); }
      const now = deps.now();
      if (owner.lockedUntil && owner.lockedUntil > now) return res.status(429).json({ error: 'too_many_attempts', message: 'Too many failed attempts. Try again in a few minutes.' });
      if (!(await verifyPassword(password, owner.passwordHash))) {
        owner.failedLogins = (owner.failedLogins || 0) + 1;
        if (owner.failedLogins >= MAX_FAILS) { owner.lockedUntil = new Date(now.getTime() + LOCK_MINUTES * 60000); owner.failedLogins = 0; }
        await owner.save();
        return bad();
      }
      owner.failedLogins = 0; owner.lockedUntil = null; owner.lastLoginAt = now; await owner.save();
      const hours = deps.hours();
      res.json({ token: signToken({ sub: String(owner._id), role: 'owner' }, deps.secret(), { hours, now: now.getTime() }), expiresInHours: hours, owner: { email: owner.email, name: owner.name } });
    },
    me(req, res) { res.json({ owner: { email: req.owner.email, name: req.owner.name } }); },
  };
};
