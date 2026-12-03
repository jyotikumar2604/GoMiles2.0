const express = require('express');
const cors = require('cors');
const config = require('./config');
const { notFound, errorHandler } = require('./middleware/errorHandler');
const requestLogger = require('./middleware/requestLogger');
const securityHeaders = require('./middleware/securityHeaders');
const { sanitizeMiddleware } = require('./utils/sanitize');

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', config.trustProxy); // behind a hosting proxy: lets rate limits see the real client address
app.use(securityHeaders);
// Only the configured website address(es) may call the API from a browser. Requests with no Origin header (webhooks, curl) are not browser calls.
app.use(cors({ origin: (origin, cb) => cb(null, !origin || config.clientOrigins.includes(origin)), credentials: true }));
if (process.env.NODE_ENV !== 'test') app.use(requestLogger);
// rawBody is kept ONLY so the payment webhook signature can be checked against the exact bytes Razorpay sent.
app.use(express.json({ limit: '50kb', verify: (req, res, buf) => { if (req.originalUrl.startsWith('/api/webhooks/')) req.rawBody = buf; } }));
app.use(sanitizeMiddleware);
app.use('/api', require('./routes/public'));
app.use('/api/owner', require('./routes/owner'));
app.use(notFound);
app.use(errorHandler);
module.exports = app;
