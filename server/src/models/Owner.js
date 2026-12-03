const mongoose = require('mongoose');
// The business owner's login. Created only by the create-owner script (there is no default account and no public sign-up).
// Only a password HASH is stored.
const Owner = new mongoose.Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  name: { type: String, default: 'Owner', trim: true },
  passwordHash: { type: String, required: true },
  active: { type: Boolean, default: true },
  failedLogins: { type: Number, default: 0 },
  lockedUntil: { type: Date, default: null },
  lastLoginAt: { type: Date, default: null },
}, { timestamps: true });
module.exports = mongoose.model('Owner', Owner);
