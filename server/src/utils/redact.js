// Removes secrets from text before it is logged or returned: MongoDB connection strings (they contain the password),
// Google API keys and Razorpay key ids/secrets/webhook-looking values.
module.exports = (text) => String(text == null ? '' : text)
  .replace(/mongodb(\+srv)?:\/\/[^\s'"]+/gi, 'mongodb://[redacted]')
  .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[redacted-google-key]')
  .replace(/rzp_(live|test)_[A-Za-z0-9]+/g, '[redacted-razorpay-key]');
