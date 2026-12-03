const mongoose = require('mongoose');
const Vehicle = new mongoose.Schema({
  registrationNumber: { type: String, required: true, unique: true, uppercase: true, trim: true },
  categoryKey: { type: String, required: true },                      // must match a category in PricingSettings
  displayName: { type: String, required: true, trim: true, maxlength: 80 }, // what customers may see, e.g. a model name
  makeModel: { type: String, default: '' },
  seats: { type: Number, required: true, min: 1, validate: { validator: Number.isInteger, message: 'seats must be a whole number' } },
  status: { type: String, enum: ['active', 'maintenance', 'retired'], default: 'active' },
  notes: { type: String, default: '' },
}, { timestamps: true });
module.exports = mongoose.model('Vehicle', Vehicle);
