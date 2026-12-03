const mongoose = require('mongoose');
// An outbox record for every message we intended to send. 'skipped' means no channel/recipient was configured:
// the message is kept so nothing is silently lost. The channel (email/SMS/WhatsApp) is still an owner decision.
const Notification = new mongoose.Schema({
  event: { type: String, required: true },
  audience: { type: String, enum: ['customer', 'owner'], required: true },
  to: { type: String, default: '' },
  subject: String, body: String, bookingReference: { type: String, default: '' },
  status: { type: String, enum: ['queued', 'sent', 'failed', 'skipped'], default: 'queued' },
  attempts: { type: Number, default: 0 }, lastError: { type: String, default: '' },
  nextAttemptAt: { type: Date, default: null }, sentAt: { type: Date, default: null },
}, { timestamps: true });
Notification.index({ status: 1, nextAttemptAt: 1 });
module.exports = mongoose.model('Notification', Notification);
