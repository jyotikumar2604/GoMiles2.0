const express = require('express');
const rateLimit = require('express-rate-limit');
const { makePublicController } = require('../controllers/publicController');
const { makePaymentController } = require('../controllers/paymentController');
const { makeContactController } = require('../controllers/contactController');
const c = makePublicController(), pay = makePaymentController(), contact = makeContactController();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next); // Express 4 does not catch async errors itself
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false }); // slows spam on public POSTs
// Geoapify-backed autocomplete and route calls are rate-limited.
const costly = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
const r = express.Router();
r.get('/health', wrap(c.health));
r.get('/locations/autocomplete', costly, wrap(c.autocomplete));
r.get('/vehicles', wrap(c.listVehicles));
r.get('/vehicles/:id', wrap(c.getVehicle));
r.get('/pricing/vehicle-categories', wrap(c.vehicleCategories));
r.post('/routes/calculate', costly, wrap(c.calculateRoute));
r.post('/pricing/estimate', costly, wrap(c.estimate));
r.post('/bookings', costly, wrap(c.submit));
r.get('/bookings/:reference', limiter, wrap(c.getBooking));          // needs the tracking code (?token=); there is no public booking list
r.post('/bookings/:reference/quote-response', limiter, wrap(c.respondToQuote));
r.post('/bookings/:reference/payments/order', limiter, wrap(pay.createOrder));   // server decides the amount from the accepted quote
r.post('/bookings/:reference/payments/verify', limiter, wrap(pay.verify));       // server checks Razorpay's signature
r.post('/webhooks/razorpay', wrap(pay.webhook));                                 // signed by Razorpay; no browser CORS needed
r.post('/contact', limiter, wrap(contact.submit));
// Older names kept as aliases so nothing already wired breaks:
r.get('/vehicle-categories', wrap(c.vehicleCategories));
r.post('/route-estimate', costly, wrap(c.estimate));
r.post('/trip-requests', costly, wrap(c.submit));
module.exports = r;
