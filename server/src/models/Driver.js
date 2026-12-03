const mongoose = require('mongoose');
const Driver = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  mobile: { type: String, default: '' },                                                // optional: only if the owner provides it
  licenceNumber: { type: String, unique: true, sparse: true, uppercase: true, trim: true }, // optional: store only if really needed
  licenceVerified: { type: Boolean, default: false },                                    // the owner confirms this by hand
  licenceExpiry: { type: Date, default: null },
  status: { type: String, enum: ['active', 'on_leave', 'inactive'], default: 'active' },
  notes: { type: String, default: '' },
}, { timestamps: true });
module.exports = mongoose.model('Driver', Driver);
