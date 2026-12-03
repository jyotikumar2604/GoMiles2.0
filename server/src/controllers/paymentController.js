// Customer payment flow + Razorpay webhook. Rules this file enforces:
//  * The AMOUNT is decided on the server from the owner's accepted quote. The browser can never choose it.
//  * A payment counts only after the SERVER verifies Razorpay's signature (or a signed webhook says it was captured).
//  * Paying never confirms a booking by itself: the owner confirms after the advance is verified.
//  * Repeated notifications for the same payment are harmless (idempotent); a second different payment on one order is flagged, not double-counted.
const config = require('../config');
const { sha, sameHash } = require('../utils/tracking');
const { verifyCheckoutSignature, verifyWebhookSignature, makeClient, isConfigured } = require('../services/razorpay');
const { summarize, PAID_STATUSES, statusAfterRefunds } = require('../services/paymentRules');
const { safeNotify } = require('../services/notifications');
const redact = require('../utils/redact');

const lazy = (m) => require('../models/' + m);
const ctxOf = (b, extra = {}) => ({ reference: b.reference, customerName: b.contact && b.contact.name, customerEmail: b.contact && b.contact.email, route: `${b.pickup} to ${b.destination}`, ...extra });

exports.makePaymentController = (overrides = {}) => {
  const d = {
    cfg: () => config.razorpay, client: () => makeClient(config.razorpay), now: () => new Date(),
    findBooking: (ref) => lazy('Booking').findOne({ reference: ref }),
    findBookingById: (id) => lazy('Booking').findById(id),
    findQuote: (id) => (id ? lazy('Quote').findById(id) : null),
    findPaymentByOrder: (orderId) => lazy('Payment').findOne({ gatewayOrderId: orderId }),
    findOpenAdvance: (bookingId, quoteId) => lazy('Payment').findOne({ bookingId, quoteId, purpose: 'advance', status: 'created', gatewayName: 'razorpay' }),
    listPayments: (bookingId) => lazy('Payment').find({ bookingId }).lean(),
    createPayment: (doc) => lazy('Payment').create(doc),
    findRefundByGatewayId: (id) => lazy('Refund').findOne({ gatewayRefundId: id }),
    listRefundsForPayment: (paymentId) => lazy('Refund').find({ paymentId }).lean(),
    findPaymentById: (id) => lazy('Payment').findById(id),
    notify: safeNotify, ...overrides,
  };
  const authed = async (req, res) => {
    const b = await d.findBooking(String(req.params.reference || '').toUpperCase());
    if (!b || !sameHash(b.trackingTokenHash, sha(req.body && typeof req.body.token === 'string' ? req.body.token : ''))) { res.status(404).json({ error: 'not_found' }); return null; }
    return b;
  };

  async function markVerified(payment, { paymentId, method, source }) {
    payment.status = 'verified'; payment.gatewayPaymentId = paymentId; payment.signatureVerified = true; payment.verifiedAt = d.now(); if (method) payment.method = String(method).slice(0, 30);
    payment.flags = (payment.flags || []).filter((f) => f !== 'amount_mismatch');
    await payment.save();
  }
  async function announce(booking, payment) {
    await d.notify('payment_received', ctxOf(booking, { amountPaise: payment.amountPaise }));
    await d.notify('payment_received_owner', ctxOf(booking, { amountPaise: payment.amountPaise }));
  }

  return {
    // POST /api/bookings/:reference/payments/order  { token }
    async createOrder(req, res) {
      if (!isConfigured(d.cfg())) return res.status(503).json({ error: 'payments_not_configured', message: 'Online payment is not set up yet. The owner will arrange payment with you.' });
      const b = await authed(req, res); if (!b) return;
      if (b.status !== 'accepted') return res.status(409).json({ error: 'not_awaiting_payment', message: 'Payment is only possible after you accept a quote.' });
      const q = await d.findQuote(b.currentQuoteId);
      if (!q || q.status !== 'accepted') return res.status(409).json({ error: 'no_accepted_quote', message: 'There is no accepted quote to pay for.' });
      if (!Number.isInteger(q.advanceRequiredPaise) || q.advanceRequiredPaise <= 0) return res.status(409).json({ error: 'advance_not_set', message: 'The owner has not set an advance amount yet.' });
      const sum = summarize({ quote: q, payments: await d.listPayments(b._id) });
      const remaining = q.advanceRequiredPaise - sum.paidPaise;
      if (remaining <= 0) return res.status(409).json({ error: 'advance_already_paid', message: 'The advance has already been paid.' });
      if (remaining < 100) return res.status(409).json({ error: 'amount_too_small', message: 'The remaining amount is below the gateway minimum. Please contact the owner.' });
      let pay = await d.findOpenAdvance(b._id, q._id); // reuse an unpaid order instead of creating duplicates
      if (pay && pay.amountPaise !== remaining) pay = null;
      if (!pay) {
        const r = await d.client().createOrder({ amountPaise: remaining, receipt: `${b.reference}-A${Date.now().toString(36).slice(-5)}`.slice(0, 40), notes: { booking: b.reference } });
        if (!r.ok) { console.warn(`Razorpay order problem: ${r.reason}${r.status ? ' (HTTP ' + r.status + ')' : ''}${r.detail ? ' - ' + r.detail : ''}`); return res.status(502).json({ error: 'payment_provider_error', message: 'We could not start the payment. Please try again.' }); }
        pay = await d.createPayment({ bookingId: b._id, quoteId: q._id, purpose: 'advance', amountPaise: remaining, status: 'created', gatewayName: 'razorpay', gatewayOrderId: r.order.id });
      }
      res.status(201).json({ orderId: pay.gatewayOrderId, amountPaise: pay.amountPaise, currency: 'INR', keyId: d.cfg().keyId, reference: b.reference });
    },

    // POST /api/bookings/:reference/payments/verify  { token, razorpay_order_id, razorpay_payment_id, razorpay_signature }
    async verify(req, res) {
      const b = await authed(req, res); if (!b) return;
      const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body || {};
      if (![orderId, paymentId, signature].every((x) => typeof x === 'string' && x.length > 3 && x.length < 200)) return res.status(400).json({ error: 'validation', message: 'Payment details are incomplete.' });
      const pay = await d.findPaymentByOrder(orderId);
      if (!pay || String(pay.bookingId) !== String(b._id)) return res.status(404).json({ error: 'not_found' });
      if (!verifyCheckoutSignature({ orderId, paymentId, signature, secret: d.cfg().keySecret })) { console.warn('Payment verification failed: signature mismatch for ' + b.reference); return res.status(400).json({ error: 'invalid_signature', message: 'We could not verify this payment. If money was taken, contact the owner with your reference.' }); }
      if (PAID_STATUSES.includes(pay.status)) return res.json({ status: 'verified', alreadyRecorded: true });
      try { await markVerified(pay, { paymentId, source: 'checkout' }); }
      catch (e) { if (e && e.code === 11000) return res.json({ status: 'verified', alreadyRecorded: true }); throw e; }
      await announce(b, pay);
      res.json({ status: 'verified', message: 'Payment received. Your booking is confirmed by the owner after this.' });
    },

    // POST /api/webhooks/razorpay  (signed by Razorpay; needs the raw body)
    async webhook(req, res) {
      const secret = d.cfg().webhookSecret;
      if (!secret) return res.status(503).json({ error: 'webhook_not_configured' });
      const raw = req.rawBody;
      if (!raw || !verifyWebhookSignature(raw, req.get('x-razorpay-signature'), secret)) return res.status(401).json({ error: 'invalid_signature' });
      let evt; try { evt = JSON.parse(raw.toString('utf8')); } catch { return res.status(400).json({ error: 'bad_json' }); }
      const ent = (evt.payload && evt.payload.payment && evt.payload.payment.entity) || null;
      const type = String(evt.event || '');
      if ((type === 'payment.captured' || type === 'order.paid') && ent) {
        const pay = await d.findPaymentByOrder(ent.order_id);
        if (!pay) return res.json({ ok: true, ignored: 'unknown_order' });
        const booking = await d.findBookingById(pay.bookingId);
        if (PAID_STATUSES.includes(pay.status)) {
          if (pay.gatewayPaymentId && pay.gatewayPaymentId !== ent.id) { await d.notify('payment_attention', ctxOf(booking || {}, { reason: 'a second, different payment arrived for an order that was already paid (possible double payment)' })); return res.json({ ok: true, flagged: 'duplicate_payment' }); }
          return res.json({ ok: true, duplicate: true });
        }
        if (ent.amount !== pay.amountPaise || (ent.currency && ent.currency !== 'INR')) {
          pay.flags = [...new Set([...(pay.flags || []), 'amount_mismatch'])]; await pay.save();
          await d.notify('payment_attention', ctxOf(booking || {}, { reason: 'the amount reported by the gateway does not match the order' }));
          return res.json({ ok: true, flagged: 'amount_mismatch' });
        }
        try { await markVerified(pay, { paymentId: ent.id, method: ent.method, source: 'webhook' }); } catch (e) { if (e && e.code === 11000) return res.json({ ok: true, duplicate: true }); throw e; }
        if (booking) await announce(booking, pay);
        return res.json({ ok: true });
      }
      if (type === 'payment.failed' && ent) {
        const pay = await d.findPaymentByOrder(ent.order_id);
        if (pay && pay.status === 'created') { pay.status = 'failed'; pay.failureReason = redact(ent.error_description || '').slice(0, 200); await pay.save(); }
        return res.json({ ok: true });
      }
      const rf = evt.payload && evt.payload.refund && evt.payload.refund.entity;
      if ((type === 'refund.processed' || type === 'refund.failed') && rf) {
        const refund = await d.findRefundByGatewayId(rf.id);
        if (!refund) return res.json({ ok: true, ignored: 'unknown_refund' });
        if (refund.status !== 'completed' && type === 'refund.processed') {
          refund.status = 'completed'; refund.completedAt = d.now(); await refund.save();
          const pay = await d.findPaymentById(refund.paymentId);
          if (pay) { pay.status = statusAfterRefunds(pay, await d.listRefundsForPayment(pay._id)); await pay.save(); }
          const booking = await d.findBookingById(refund.bookingId); if (booking) await d.notify('refund_completed', ctxOf(booking, { amountPaise: refund.approvedAmountPaise }));
        } else if (type === 'refund.failed' && refund.status !== 'completed') { refund.status = 'failed'; refund.failureReason = 'The gateway reported the refund as failed'; await refund.save(); }
        return res.json({ ok: true });
      }
      res.json({ ok: true, ignored: type || 'unknown' }); // acknowledge everything else so Razorpay does not keep retrying
    },
  };
};
