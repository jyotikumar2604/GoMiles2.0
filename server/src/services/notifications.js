// Notification outbox. Every message is recorded; it is SENT only if a channel is configured (the channel is an open owner decision).
// A notification problem must never break a booking, so callers use safeNotify().
const config = require('../config');
const redact = require('../utils/redact');
const inr = (p) => '\u20B9' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: p % 100 ? 2 : 0 });
const link = () => `${config.clientOrigins[0]}/status`;

const T = {
  request_received: { to: 'customer', subject: (c) => `We received your trip request ${c.reference}`,
    text: (c) => `Hello ${c.customerName || ''},\n\nWe received your request ${c.reference} (${c.route}). The owner will review it and send you a quote. Nothing is booked yet.\n\nCheck status: ${link()} (you need your reference and tracking code).` },
  new_request: { to: 'owner', subject: (c) => `New trip request ${c.reference}`, text: (c) => `${c.reference}: ${c.route}, ${c.when}, ${c.passengers} passenger(s). Review it in the owner dashboard.` },
  quote_issued: { to: 'customer', subject: (c) => `Your quote for ${c.reference}`, text: (c) => `Hello ${c.customerName || ''},\n\nYour quote for ${c.route} is ready: ${inr(c.totalPaise)}${c.advancePaise ? `, with an advance of ${inr(c.advancePaise)}` : ''}. Tolls are not included. Open ${link()} to accept or decline it.` },
  quote_accepted: { to: 'owner', subject: (c) => `Quote accepted for ${c.reference}`, text: (c) => `The customer accepted the quote for ${c.reference} (${c.route}). Waiting for the advance payment.` },
  payment_received: { to: 'customer', subject: (c) => `Payment received for ${c.reference}`, text: (c) => `We received your payment of ${inr(c.amountPaise)} for ${c.reference}. The owner will now confirm your booking.` },
  payment_received_owner: { to: 'owner', subject: (c) => `Payment received for ${c.reference}`, text: (c) => `${inr(c.amountPaise)} was verified for ${c.reference}. You can confirm the booking.` },
  booking_confirmed: { to: 'customer', subject: (c) => `Your booking ${c.reference} is confirmed`, text: (c) => `Hello ${c.customerName || ''},\n\nYour booking ${c.reference} (${c.route}, ${c.when}) is confirmed.` },
  payment_attention: { to: 'owner', subject: (c) => `Payment needs attention: ${c.reference || ''}`, text: (c) => `A payment event needs your review: ${c.reason}. Reference ${c.reference || 'unknown'}.` },
  refund_completed: { to: 'customer', subject: (c) => `Refund for ${c.reference}`, text: (c) => `A refund of ${inr(c.amountPaise)} for ${c.reference} has been processed.` },
  contact_message: { to: 'owner', subject: () => 'New website message', text: (c) => `From ${c.name} <${c.email}>:\n\n${c.message}` },
};
const render = (event, ctx) => { const t = T[event]; if (!t) throw new Error('Unknown notification event: ' + event); return { audience: t.to, subject: t.subject(ctx), body: t.text(ctx) }; };

// Providers: send({to, subject, text}) -> { ok:true } | { ok:false, error }.
function makeProvider(cfg = config.notify, { transport } = {}) {
  if (cfg.provider !== 'smtp') return null;
  try {
    const tr = transport || require('nodemailer').createTransport(cfg.smtpUrl); // nodemailer is OPTIONAL: install it only if you choose smtp
    if (!transport && !cfg.smtpUrl) return { send: async () => ({ ok: false, error: 'SMTP_URL is not set' }) };
    return { send: async ({ to, subject, text }) => { try { await tr.sendMail({ from: cfg.from || undefined, to, subject, text }); return { ok: true }; } catch (e) { return { ok: false, error: redact(e && e.message).slice(0, 200) }; } } };
  } catch (e) { return { send: async () => ({ ok: false, error: e.code === 'MODULE_NOT_FOUND' ? 'nodemailer is not installed (npm install nodemailer)' : redact(e.message).slice(0, 200) }) }; }
}
const defaultStore = () => { const N = require('../models/Notification'); return { create: (d) => N.create(d), findRetryable: (now, max) => N.find({ status: 'failed', attempts: { $lt: max }, nextAttemptAt: { $lte: now } }).limit(50) }; };

async function deliver(doc, provider, now) {
  doc.attempts = (doc.attempts || 0) + 1;
  const r = await provider.send({ to: doc.to, subject: doc.subject, text: doc.body });
  if (r.ok) { doc.status = 'sent'; doc.sentAt = now; doc.lastError = ''; doc.nextAttemptAt = null; }
  else { doc.status = 'failed'; doc.lastError = r.error || 'send failed'; doc.nextAttemptAt = new Date(now.getTime() + 5 * 60000 * doc.attempts); }
}
async function notify(event, ctx, { cfg = config.notify, store = defaultStore(), provider = makeProvider(cfg), now = () => new Date() } = {}) {
  const m = render(event, ctx); const to = m.audience === 'customer' ? (ctx.customerEmail || '') : (cfg.ownerEmail || '');
  const doc = { event, audience: m.audience, to, subject: m.subject, body: m.body, bookingReference: ctx.reference || '', status: 'queued', attempts: 0, lastError: '' };
  if (!to) { doc.status = 'skipped'; doc.lastError = m.audience === 'owner' ? 'OWNER_NOTIFY_EMAIL is not set' : 'The customer gave no email address'; }
  else if (!provider) { doc.status = 'skipped'; doc.lastError = 'No notification channel is configured (owner decision pending)'; }
  else await deliver(doc, provider, now());
  return store.create(doc);
}
// Re-sends failed messages (max 3 attempts in total). Call it from the owner dashboard or a scheduled job.
async function retryFailed({ cfg = config.notify, store = defaultStore(), provider = makeProvider(cfg), now = () => new Date(), maxAttempts = 3 } = {}) {
  if (!provider) return { retried: 0, sent: 0 };
  const rows = await store.findRetryable(now(), maxAttempts); let sent = 0;
  for (const d of rows) { await deliver(d, provider, now()); await d.save(); if (d.status === 'sent') sent++; }
  return { retried: rows.length, sent };
}
async function safeNotify(event, ctx, deps) {
  try { return await notify(event, ctx, deps); }
  catch (e) { if (e && e.code !== 'MODULE_NOT_FOUND') console.warn('Notification problem:', redact(e && e.message)); return null; }
}
module.exports = { notify, safeNotify, retryFailed, makeProvider, render, TEMPLATES: T };
