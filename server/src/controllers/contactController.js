const { safeNotify } = require('../services/notifications');
const clean = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n) : '');
// POST /api/contact { name, email, message } : stored, and the owner is notified (if a channel is configured).
exports.makeContactController = (o = {}) => {
  const d = { save: (doc) => require('../models/ContactMessage').create(doc), notify: safeNotify, ...o };
  return { async submit(req, res) {
    const name = clean(req.body && req.body.name, 100), email = clean(req.body && req.body.email, 150).toLowerCase(), message = clean(req.body && req.body.message, 2000);
    const errors = {};
    if (!name) errors.name = 'Name is required.';
    if (!/^\S+@\S+\.\S+$/.test(email)) errors.email = 'Enter a valid email address.';
    if (message.length < 10) errors.message = 'Write at least 10 characters.';
    if (Object.keys(errors).length) return res.status(400).json({ error: 'validation', errors });
    await d.save({ name, email, message });
    await d.notify('contact_message', { name, email, message });
    res.status(201).json({ ok: true, message: 'Thanks. We will reply by email.' });
  } };
};
