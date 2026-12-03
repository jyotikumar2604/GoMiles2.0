const config = require('./config');
const { connectDB, closeDB } = require('./db');
const app = require('./app');

async function main() {
  // Requests are accepted ONLY after the database connection succeeds.
  if (!config.mongoUri) { console.error('MONGODB_URI is missing. Copy server/.env.example to server/.env and fill in your MongoDB Atlas connection string.'); process.exit(1); }
  await connectDB(config.mongoUri);
  console.log('MongoDB connected');
  if (!config.geoapifyApiKey) console.log('Note: GEOAPIFY_API_KEY is empty, so place search and route lookups are not configured.');
  if (config.authSecret.length < 32) console.log('Note: AUTH_SECRET is missing or shorter than 32 characters, so owner login is disabled (owner routes answer 503).');
  if (!config.razorpay.keyId || !config.razorpay.keySecret) console.log('Note: Razorpay keys are not set, so online payment is disabled.');
  if (config.razorpay.keyId && !config.razorpay.webhookSecret) console.log('Note: RAZORPAY_WEBHOOK_SECRET is not set, so payment webhooks are refused.');
  if (config.notify.provider === 'none') console.log('Note: NOTIFY_PROVIDER=none, so notifications are recorded but not sent.');
  if (config.isProd && !process.env.CLIENT_ORIGIN) console.warn('Warning: CLIENT_ORIGIN is not set in production; browsers on your real website will be blocked by CORS.');
  const server = app.listen(config.port, () => console.log(`API listening on port ${config.port}`));
  const stop = async () => { server.close(); await closeDB().catch(() => {}); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
main().catch((e) => { console.error('Startup failed:', e.safe ? e.message : 'unexpected error (see below)'); if (!e.safe) console.error(e && e.stack); process.exit(1); });
