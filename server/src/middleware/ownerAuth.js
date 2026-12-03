const config = require('../config');
const { verifyToken } = require('../services/auth');

// Protects every /api/owner route. The caller must send "Authorization: Bearer <token>" from a real login.
// Fails closed: without AUTH_SECRET nothing is allowed. Checks the owner still exists and is active on every request.
function makeOwnerAuth({ secret = () => config.authSecret, findOwner = (id) => require('../models/Owner').findById(id).lean() } = {}) {
  return async function ownerAuth(req, res, next) {
    try {
      const s = secret();
      if (!s) return res.status(503).json({ error: 'owner_auth_not_configured', message: 'Set AUTH_SECRET in server/.env and create an owner account.' });
      const m = /^Bearer (.+)$/.exec(String(req.get('authorization') || ''));
      const claims = m && verifyToken(m[1], s);
      if (!claims) return res.status(401).json({ error: 'unauthorized' });
      const owner = await findOwner(claims.sub);
      if (!owner || owner.active === false) return res.status(401).json({ error: 'unauthorized' });
      req.owner = { id: String(owner._id), email: owner.email, name: owner.name };
      next();
    } catch (e) { next(e); }
  };
}
module.exports = makeOwnerAuth();
module.exports.makeOwnerAuth = makeOwnerAuth;
