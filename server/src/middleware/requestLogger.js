// One line per request: method, path, status, time. It logs req.path only (no query string, no body), so tracking codes,
// phone numbers and secrets never reach the logs.
module.exports = (req, res, next) => {
  const start = Date.now();
  res.on('finish', () => console.log(`${req.method} ${req.path} ${res.statusCode} ${Date.now() - start}ms`));
  next();
};
