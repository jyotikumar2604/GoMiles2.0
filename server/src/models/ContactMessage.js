const mongoose = require('mongoose');
const ContactMessage = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  email: { type: String, required: true, trim: true, lowercase: true, maxlength: 150 },
  message: { type: String, required: true, maxlength: 2000 },
  handled: { type: Boolean, default: false },
}, { timestamps: true });
module.exports = mongoose.model('ContactMessage', ContactMessage);
