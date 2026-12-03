// Money bookkeeping in one place. All amounts are whole paise.
// A payment counts as received only when it is 'verified' (checked by the server) or later refunded.
const PAID_STATUSES = ['verified', 'partially_refunded', 'refunded'];
const OPEN_REFUND = ['requested', 'under_review', 'approved', 'processing']; // refunds that reserve part of a payment
const sum = (rows, f) => rows.reduce((t, r) => t + (Number(f(r)) || 0), 0);

function summarize({ quote, payments = [], refunds = [] }) {
  const paid = sum(payments.filter((p) => PAID_STATUSES.includes(p.status)), (p) => p.amountPaise);
  const refunded = sum(refunds.filter((r) => r.status === 'completed'), (r) => r.approvedAmountPaise);
  const total = quote ? quote.totalPaise : null;
  const advance = quote && Number.isInteger(quote.advanceRequiredPaise) ? quote.advanceRequiredPaise : null;
  return { totalPaise: total, paidPaise: paid, refundedPaise: refunded, netPaidPaise: paid - refunded,
    outstandingPaise: total == null ? null : Math.max(0, total - (paid - refunded)),
    advanceRequiredPaise: advance, advanceSatisfied: advance != null && paid - refunded >= advance };
}
// How much of one payment can still be refunded (not already refunded or reserved by an open refund).
const refundable = (payment, refunds) => payment.amountPaise - sum(refunds.filter((r) => String(r.paymentId) === String(payment._id) && (r.status === 'completed' || OPEN_REFUND.includes(r.status))), (r) => (r.approvedAmountPaise ?? r.requestedAmountPaise));
const statusAfterRefunds = (payment, refunds) => {
  const done = sum(refunds.filter((r) => String(r.paymentId) === String(payment._id) && r.status === 'completed'), (r) => r.approvedAmountPaise);
  return done <= 0 ? 'verified' : done >= payment.amountPaise ? 'refunded' : 'partially_refunded';
};
module.exports = { PAID_STATUSES, OPEN_REFUND, summarize, refundable, statusAfterRefunds };
