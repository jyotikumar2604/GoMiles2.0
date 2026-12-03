const mongoose = require('mongoose');
const { Schema } = mongoose;
const { BOOKING_STATUS } = require('../constants');
const { canTransition } = require('../services/bookingStatus');

// The REQUEST record. It becomes a "confirmed booking" only when status === 'confirmed',
// which later requires an accepted quote AND a server-verified payment. Submitting never confirms.
const Booking = new Schema({
  reference: { type: String, required: true, unique: true },          // e.g. B-2610-7KQ4M2
  trackingTokenHash: { type: String, required: true },                // sha256 of the code shown once to the customer
  customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
  contact: { name: String, mobile: String, email: String },           // snapshot at request time
  tripType: { type: String, enum: ['one-way', 'round-trip'], required: true },
  pickup: { type: String, required: true },
  destination: { type: String, required: true },
  stops: { type: [String], default: [] },                              // labels, for display
  // Selected Geoapify places. Coordinates are stored so the owner can re-route later; old Google records remain readable.
  pickupPlace: { placeId: String, label: String, lat: Number, lng: Number },
  destinationPlace: { placeId: String, label: String, lat: Number, lng: Number },
  stopPlaces: { type: [{ placeId: String, label: String, lat: Number, lng: Number, _id: false }], default: [] },
  requestedDays: { type: Number, min: 1, default: 1 },                 // the customer's separate travel-days answer
  departureAt: { type: Date, required: true },
  returnAt: { type: Date, default: null },
  passengers: { type: Number, required: true, min: 1, validate: { validator: Number.isInteger, message: 'passengers must be a whole number' } },
  tripDays: { type: Number, min: 1, default: 1 },                      // calendar days (India time), derived on the server
  vehicleCategoryKey: { type: String, default: '' },                  // customer preference only
  multiDay: { type: Boolean, default: false },
  notes: { type: String, default: '' },
  // Trusted route facts, written ONLY by the server (Geoapify) or by the owner (manual override with a reason)
  routeSnapshot: {
    source: { type: String, enum: ['google', 'geoapify', 'owner_manual', 'unavailable'], default: 'unavailable' },
    outboundMeters: Number, returnMeters: Number, durationSeconds: Number,
    provider: String, fetchedAt: Date, manualReason: String,
  },
  estimate: { type: Schema.Types.Mixed, default: null },              // full output of the pricing engine at request time (NOT a quote)
  manualReviewReasons: { type: [String], default: [] },
  routeChangedAfterQuote: { type: Boolean, default: false },          // forces a revised quote before acceptance
  status: { type: String, enum: BOOKING_STATUS, default: 'pending' },
  statusHistory: [{ from: String, to: String, by: String, note: String, at: { type: Date, default: Date.now } }],
  currentQuoteId: { type: Schema.Types.ObjectId, ref: 'Quote', default: null },
  confirmedAt: { type: Date, default: null },                          // set only when the owner confirms (after accepted quote + verified advance)
  completedAt: { type: Date, default: null },
  cancelledAt: { type: Date, default: null },
  cancellationReason: { type: String, default: '' },
  createdBy: { type: String, default: 'customer' },                    // audit: who created the record
  ownerNotes: { type: String, default: '' },                           // never shown to customers
}, { timestamps: true });
Booking.index({ status: 1, createdAt: -1 });

// Round trips need a return, and the return must be after departure (the API checks this too; this is the safety net).
Booking.pre('validate', function (next) {
  if (this.tripType === 'round-trip' && !this.returnAt) this.invalidate('returnAt', 'Return date and time are required for a round trip.');
  if (this.returnAt && this.departureAt && this.returnAt <= this.departureAt) this.invalidate('returnAt', 'Return must be after departure.');
  next();
});
// Refuse illegal status moves (for example completed -> pending). We remember the status the record had when it was loaded.
Booking.post('init', function (doc) { doc.$locals.loadedStatus = doc.status; });
Booking.pre('save', function (next) {
  const from = this.$locals.loadedStatus;
  if (!this.isNew && from && this.isModified('status') && !canTransition(from, this.status)) {
    const e = new Error(`A booking cannot move from '${from}' to '${this.status}'.`); e.status = 409; e.expose = true; return next(e);
  }
  next();
});
Booking.post('save', function (doc) { doc.$locals.loadedStatus = doc.status; });
module.exports = mongoose.model('Booking', Booking);
