// Owner operations after a quote exists: confirm, run the trip, cancel, payments, refunds, trip expenses, customers.
// Every money amount is whole paise. Nothing here is automatic: the owner decides each step.
const config = require('../config');
const mongoose = require('mongoose');
const { makeClient, isConfigured } = require('../services/razorpay');
const { summarize, PAID_STATUSES, OPEN_REFUND, refundable, statusAfterRefunds } = require('../services/paymentRules');
const { safeNotify } = require('../services/notifications');
const redact = require('../utils/redact');
const { canTransition } = require('../services/bookingStatus');

const M = (n) => require('../models/' + n);
const ok = mongoose.isValidObjectId;
const bad = (res, message, code = 400, error) => res.status(code).json({ error: error || (code === 404 ? 'not_found' : code === 409 ? 'conflict' : 'validation'), message });
const ctxOf = (b, extra = {}) => ({ reference: b.reference, customerName: b.contact && b.contact.name, customerEmail: b.contact && b.contact.email, route: `${b.pickup} to ${b.destination}`, when: b.departureAt && new Date(b.departureAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }), ...extra });
const move = (b, to, note) => { b.statusHistory.push({ from: b.status, to, by: 'owner', note }); b.status = to; };
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const intAmt = (v) => Number.isInteger(v) && v > 0 && v <= 1e9;

exports.makeOwnerOpsController = (o = {}) => {
  const d = { client: () => makeClient(config.razorpay), cfg: () => config.razorpay, now: () => new Date(), notify: safeNotify, ...o };
  // Adds the human-readable booking reference to rows that only hold a bookingId, so the dashboard can show it.
  const withReference = async (rows) => {
    const ids = [...new Set(rows.map((r) => String(r.bookingId)))];
    const refs = Object.fromEntries((ids.length ? await M('Booking').find({ _id: { $in: ids } }).lean() : []).map((b) => [String(b._id), b.reference]));
    return rows.map((r) => ({ ...r, reference: refs[String(r.bookingId)] || null }));
  };
  const load = async (res, id) => { const b = ok(id) && await M('Booking').findById(id); if (!b) { bad(res, 'Booking not found.', 404); return null; } return b; };
  const money = async (b) => {
    const q = b.currentQuoteId ? await M('Quote').findById(b.currentQuoteId).lean() : null;
    const [payments, refunds] = await Promise.all([M('Payment').find({ bookingId: b._id }).lean(), M('Refund').find({ bookingId: b._id }).lean()]);
    return { quote: q, payments, refunds, summary: summarize({ quote: q, payments, refunds }) };
  };
  return {
    // Confirmation needs: status accepted + accepted quote + route not changed since + advance set + advance verified.
    async confirm(req, res) {
      const b = await load(res, req.params.id); if (!b) return;
      if (b.status !== 'accepted') return bad(res, `Only an accepted booking can be confirmed (this one is '${b.status}').`, 409);
      if (b.routeChangedAfterQuote) return bad(res, 'The route changed after the quote. Issue a revised quote first.', 409, 'quote_needs_revision');
      const m = await money(b);
      if (!m.quote || m.quote.status !== 'accepted') return bad(res, 'There is no accepted quote.', 409, 'no_accepted_quote');
      if (m.summary.advanceRequiredPaise == null) return bad(res, 'The quote has no advance amount (an owner decision). Set it on a revised quote, or use 0 to mean no advance.', 409, 'advance_not_set');
      if (!m.summary.advanceSatisfied) return bad(res, 'The advance has not been verified yet.', 409, 'advance_not_paid');
      move(b, 'confirmed', 'Confirmed by owner'); b.confirmedAt = d.now(); await b.save();
      await d.notify('booking_confirmed', ctxOf(b));
      res.json({ status: b.status, summary: m.summary });
    },
    async trip(req, res) { // { action: 'start' | 'complete' }
      const b = await load(res, req.params.id); if (!b) return;
      const a = req.body && req.body.action;
      const to = a === 'start' ? 'active' : a === 'complete' ? 'completed' : null;
      if (!to) return bad(res, "action must be 'start' or 'complete'.");
      if (!canTransition(b.status, to) || b.status === to) return bad(res, `A '${b.status}' booking cannot be set to '${to}'.`, 409);
      move(b, to, a === 'start' ? 'Trip started' : 'Trip completed'); if (to === 'completed') b.completedAt = d.now(); await b.save();
      if (to === 'completed') await M('Reservation').updateMany({ bookingId: b._id, status: 'active' }, { $set: { status: 'completed' } });
      res.json({ status: b.status });
    },
    async cancel(req, res) { // { reason }  Never refunds automatically: the refund policy is an owner decision.
      const b = await load(res, req.params.id); if (!b) return;
      const reason = String((req.body && req.body.reason) || '').trim().slice(0, 300);
      if (!reason) return bad(res, 'A reason is required.');
      if (!canTransition(b.status, 'cancelled') || b.status === 'cancelled') return bad(res, `A '${b.status}' booking cannot be cancelled.`, 409);
      move(b, 'cancelled', reason); b.cancelledAt = d.now(); b.cancellationReason = reason; await b.save();
      await M('Reservation').updateMany({ bookingId: b._id, status: 'active' }, { $set: { status: 'released', releasedAt: d.now(), releasedReason: 'Booking cancelled' } });
      const m = await money(b);
      res.json({ status: b.status, refundDecisionNeeded: m.summary.paidPaise - m.summary.refundedPaise > 0, summary: m.summary });
    },

    // Which integrations are set up on this server. Booleans only: no secret values are ever returned.
    async system(req, res) {
      const n = config.notify;
      res.json({ geoapifyRoutes: Boolean(config.geoapifyApiKey), razorpayOrders: isConfigured(config.razorpay), razorpayWebhook: Boolean(config.razorpay.webhookSecret),
        notifications: { provider: n.provider, ownerEmailSet: Boolean(n.ownerEmail) }, production: config.isProd });
    },
    async money(req, res) { const b = await load(res, req.params.id); if (!b) return; res.json(await money(b)); },
    async listPayments(req, res) {
      const f = ok(req.query.bookingId) ? { bookingId: req.query.bookingId } : {};
      res.json({ payments: await withReference(await M('Payment').find(f).sort({ createdAt: -1 }).limit(200).lean()) });
    },
    // The owner records money received outside the gateway (cash, UPI, bank). Accepted methods are an owner decision, so any short label is allowed.
    async recordOffline(req, res) {
      const b = await load(res, req.params.id); if (!b) return;
      const { amountPaise, method, note, purpose } = req.body || {};
      if (!intAmt(amountPaise)) return bad(res, 'amountPaise must be a whole number of paise above zero.');
      if (!String(note || '').trim()) return bad(res, 'A note is required (for example the receipt number).');
      if (!['advance', 'balance_offline'].includes(purpose || 'balance_offline')) return bad(res, "purpose must be 'advance' or 'balance_offline'.");
      const m = await money(b);
      if (!m.quote || m.quote.status !== 'accepted') return bad(res, 'Payments can only be recorded against an accepted quote.', 409, 'no_accepted_quote');
      if (amountPaise > m.summary.outstandingPaise) return bad(res, `That is more than the outstanding amount (${m.summary.outstandingPaise} paise).`, 409, 'overpayment');
      const p = await M('Payment').create({ bookingId: b._id, quoteId: m.quote._id, purpose: purpose || 'balance_offline', amountPaise, status: 'verified', gatewayName: 'offline', signatureVerified: false, verifiedAt: d.now(), method: String(method || 'offline').slice(0, 30), offlineNote: String(note).slice(0, 300), receivedBy: req.owner ? req.owner.email : 'owner' });
      res.status(201).json({ payment: p, summary: (await money(b)).summary });
    },

    // ---- refunds: the owner decides every amount. No percentages, no automatic refunds.
    async listRefunds(req, res) { res.json({ refunds: await withReference(await M('Refund').find(ok(req.query.bookingId) ? { bookingId: req.query.bookingId } : {}).sort({ createdAt: -1 }).limit(200).lean()) }); },
    async createRefund(req, res) { // POST /payments/:id/refunds { amountPaise, note }
      const p = ok(req.params.id) && await M('Payment').findById(req.params.id);
      if (!p) return bad(res, 'Payment not found.', 404);
      if (!PAID_STATUSES.includes(p.status)) return bad(res, 'Only a verified payment can be refunded.', 409);
      const { amountPaise, note } = req.body || {};
      if (!intAmt(amountPaise)) return bad(res, 'amountPaise must be a whole number of paise above zero.');
      const rest = refundable(p, await M('Refund').find({ paymentId: p._id }).lean());
      if (amountPaise > rest) return bad(res, `At most ${rest} paise can still be refunded on this payment.`, 409, 'refund_exceeds_payment');
      const r = await M('Refund').create({ paymentId: p._id, bookingId: p.bookingId, status: 'approved', requestedBy: 'owner', requestedAmountPaise: amountPaise, approvedAmountPaise: amountPaise, decisionNote: String(note || '').slice(0, 300), decidedBy: req.owner ? req.owner.email : 'owner', decidedAt: d.now() });
      res.status(201).json({ refund: r });
    },
    async denyRefund(req, res) {
      const r = ok(req.params.id) && await M('Refund').findById(req.params.id);
      if (!r) return bad(res, 'Refund not found.', 404);
      if (!['requested', 'under_review', 'approved'].includes(r.status)) return bad(res, `A '${r.status}' refund cannot be denied.`, 409);
      r.status = 'denied'; r.decisionNote = String((req.body && req.body.note) || r.decisionNote || '').slice(0, 300); r.decidedBy = req.owner ? req.owner.email : 'owner'; r.decidedAt = d.now(); await r.save();
      res.json({ refund: r });
    },
    async processRefund(req, res) { // sends an approved refund to Razorpay
      const r = ok(req.params.id) && await M('Refund').findById(req.params.id);
      if (!r) return bad(res, 'Refund not found.', 404);
      if (!['approved', 'failed'].includes(r.status)) return bad(res, `A '${r.status}' refund cannot be processed.`, 409);
      const p = await M('Payment').findById(r.paymentId);
      if (!p || p.gatewayName !== 'razorpay' || !p.gatewayPaymentId) return bad(res, 'This payment was not taken through Razorpay. Refund it yourself, then use "mark as refunded".', 409, 'not_a_gateway_payment');
      if (!isConfigured(d.cfg())) return bad(res, 'Razorpay is not configured on the server.', 503, 'payments_not_configured');
      r.status = 'processing'; await r.save();
      const out = await d.client().refund({ paymentId: p.gatewayPaymentId, amountPaise: r.approvedAmountPaise, notes: { refund: String(r._id) } });
      if (!out.ok) { r.status = 'failed'; r.failureReason = `${out.reason}${out.detail ? ': ' + out.detail : ''}`.slice(0, 200); await r.save(); return res.status(502).json({ error: 'payment_provider_error', message: 'The gateway did not accept the refund.', reason: out.reason }); }
      r.gatewayRefundId = out.refund.id;
      if (out.refund.status === 'processed') { r.status = 'completed'; r.completedAt = d.now(); } // otherwise it stays 'processing' until the signed webhook says processed
      await r.save();
      if (r.status === 'completed') { p.status = statusAfterRefunds(p, await M('Refund').find({ paymentId: p._id }).lean()); await p.save(); }
      res.json({ refund: r });
    },
    async completeRefundManually(req, res) { // for cash/UPI payments the owner refunded by hand
      const r = ok(req.params.id) && await M('Refund').findById(req.params.id);
      if (!r) return bad(res, 'Refund not found.', 404);
      if (!['approved', 'failed'].includes(r.status)) return bad(res, `A '${r.status}' refund cannot be completed.`, 409);
      const note = String((req.body && req.body.note) || '').trim(); if (!note) return bad(res, 'A note is required (how and when you refunded).');
      r.status = 'completed'; r.completedAt = d.now(); r.decisionNote = note.slice(0, 300); await r.save();
      const p = await M('Payment').findById(r.paymentId); if (p) { p.status = statusAfterRefunds(p, await M('Refund').find({ paymentId: p._id }).lean()); await p.save(); }
      res.json({ refund: r });
    },

    // ---- trip expenses
    async listExpenses(req, res) { const b = await load(res, req.params.id); if (!b) return; res.json({ expenses: await M('TripExpense').find({ bookingId: b._id }).sort({ createdAt: -1 }).lean() }); },
    async addExpense(req, res) {
      const b = await load(res, req.params.id); if (!b) return;
      const { type, amountPaise, paidBy, recoverableFromCustomer, note } = req.body || {};
      if (!['toll', 'parking', 'fuel', 'other'].includes(type)) return bad(res, 'type must be toll, parking, fuel or other.');
      if (!intAmt(amountPaise)) return bad(res, 'amountPaise must be a whole number of paise above zero.');
      if (!['owner', 'driver', 'customer'].includes(paidBy)) return bad(res, 'paidBy must be owner, driver or customer.');
      const e = await M('TripExpense').create({ bookingId: b._id, type, amountPaise, paidBy, recoverableFromCustomer: recoverableFromCustomer === true, note: String(note || '').slice(0, 300), recordedBy: req.owner ? req.owner.email : 'owner' });
      res.status(201).json({ expense: e });
    },

    // ---- customers
    async listCustomers(req, res) {
      const f = {}; if (req.query.q) { const r = new RegExp(esc(String(req.query.q).slice(0, 60)), 'i'); f.$or = [{ name: r }, { mobile: r }, { email: r }]; }
      res.json({ customers: await M('Customer').find(f).sort({ createdAt: -1 }).limit(100).lean() });
    },
    async getCustomer(req, res) {
      const c = ok(req.params.id) && await M('Customer').findById(req.params.id).lean();
      if (!c) return bad(res, 'Customer not found.', 404);
      const rows = await M('Booking').find({ customerId: c._id }).sort({ createdAt: -1 }).limit(100).lean();
      res.json({ customer: c, bookings: rows.map((b) => ({ id: b._id, reference: b.reference, status: b.status, route: `${b.pickup} to ${b.destination}`, departureAt: b.departureAt })) });
    },

    // ---- notifications outbox
    async listNotifications(req, res) { res.json({ notifications: await M('Notification').find(req.query.status ? { status: String(req.query.status) } : {}).sort({ createdAt: -1 }).limit(100).lean() }); },
    async retryNotifications(req, res) { res.json(await require('../services/notifications').retryFailed()); },
    async listContactMessages(req, res) { res.json({ messages: await M('ContactMessage').find().sort({ createdAt: -1 }).limit(100).lean() }); },
  };
};
