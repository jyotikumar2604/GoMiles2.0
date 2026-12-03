// Loads server/.env when the dotenv package is installed. Hosting platforms usually set real environment variables instead.
try { require('dotenv').config(); } catch (e) { /* dotenv not installed: rely on the real environment */ }
const list = (v, d) => String(v || d).split(',').map((s) => s.trim()).filter(Boolean);
module.exports = {
  isProd: process.env.NODE_ENV === 'production',
  port: Number(process.env.PORT) || 5000,
  mongoUri: process.env.MONGODB_URI || '',
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  clientOrigins: list(process.env.CLIENT_ORIGIN, 'http://localhost:5173'), // comma-separated list allowed
  trustProxy: process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY : false, // set to 1 behind a host's proxy so rate limits see real client IPs
  geoapifyApiKey: process.env.GEOAPIFY_API_KEY || '',
  routeCacheSeconds: Math.max(0, Number(process.env.ROUTE_CACHE_SECONDS) || 0), // 0 = no caching (default)
  authSecret: process.env.AUTH_SECRET || '',                                     // signs owner login tokens (32+ random characters)
  authTokenHours: Math.min(72, Math.max(1, Number(process.env.AUTH_TOKEN_HOURS) || 8)),
  razorpay: { keyId: process.env.RAZORPAY_KEY_ID || '', keySecret: process.env.RAZORPAY_KEY_SECRET || '', webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET || '' },
  notify: { provider: String(process.env.NOTIFY_PROVIDER || 'none').toLowerCase(), ownerEmail: process.env.OWNER_NOTIFY_EMAIL || '', from: process.env.EMAIL_FROM || '', smtpUrl: process.env.SMTP_URL || '' },
};
