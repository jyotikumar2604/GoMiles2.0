// Razorpay helpers. No SDK needed: signatures are plain HMAC-SHA256 and the two API calls we use are simple HTTPS requests.
// Secrets (key secret, webhook secret) are used only here on the server and never logged or returned.
const crypto = require('crypto');
const redact = require('../utils/redact');
const API = 'https://api.razorpay.com/v1';

const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

// After checkout, the browser returns order id, payment id and a signature. Razorpay defines it as HMAC-SHA256(order_id + "|" + payment_id, key_secret).
const verifyCheckoutSignature = ({ orderId, paymentId, signature, secret }) =>
  Boolean(secret && orderId && paymentId && typeof signature === 'string' && same(hmac(secret, `${orderId}|${paymentId}`), signature));
// Webhooks: HMAC-SHA256 of the EXACT raw request body with the webhook secret, sent in the X-Razorpay-Signature header.
const verifyWebhookSignature = (rawBody, signature, secret) =>
  Boolean(secret && rawBody && typeof signature === 'string' && same(hmac(secret, rawBody), signature));
const isConfigured = (c) => Boolean(c && c.keyId && c.keySecret);

function makeClient({ keyId, keySecret, fetchImpl = globalThis.fetch, timeoutMs = 10000 }) {
  async function call(path, body) {
    if (!keyId || !keySecret) return { ok: false, reason: 'not_configured' };
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(API + path, { method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64') }, body: JSON.stringify(body) });
      const data = typeof res.json === 'function' ? await res.json().catch(() => null) : null;
      if (res.ok) return { ok: true, data };
      const reason = res.status === 401 ? 'auth_error' : res.status === 429 ? 'rate_limited' : res.status >= 500 ? 'api_error' : 'bad_request';
      return { ok: false, reason, status: res.status, detail: redact((data && data.error && data.error.description) || '').slice(0, 200) };
    } catch (e) { return { ok: false, reason: e && e.name === 'AbortError' ? 'timeout' : 'network' }; }
    finally { clearTimeout(timer); }
  }
  return {
    // amountPaise is the exact amount WE decided on the server. The browser never chooses it.
    async createOrder({ amountPaise, receipt, notes }) {
      const r = await call('/orders', { amount: amountPaise, currency: 'INR', receipt, notes });
      return r.ok ? { ok: true, order: r.data } : r;
    },
    async refund({ paymentId, amountPaise, notes }) {
      const r = await call(`/payments/${encodeURIComponent(paymentId)}/refund`, { amount: amountPaise, notes });
      return r.ok ? { ok: true, refund: r.data } : r;
    },
  };
}
module.exports = { verifyCheckoutSignature, verifyWebhookSignature, makeClient, isConfigured, hmac };
