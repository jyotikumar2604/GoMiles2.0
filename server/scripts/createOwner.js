// Creates (or resets the password of) the owner login. There is NO default account.
//   npm run create-owner -- --email you@example.com --name "Your Name"          (asks for the password; typing is hidden)
//   add --reset to change the password of an existing owner.
// Non-interactive (CI): set NEW_OWNER_PASSWORD in the environment instead of typing it. Never put the password on the command line.
try { require('dotenv').config(); } catch (e) { /* dotenv not installed */ }
const readline = require('readline');
const mongoose = require('mongoose');
const Owner = require('../src/models/Owner');
const { hashPassword, checkPasswordStrength } = require('../src/services/auth');

const arg = (n) => { const i = process.argv.indexOf('--' + n); return i > -1 ? process.argv[i + 1] : undefined; };
function askHidden(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(q)) process.stdout.write(s); }; // hide what is typed
    rl.question(q, (a) => { rl.close(); process.stdout.write('\n'); resolve(a); });
  });
}
(async () => {
  const email = (arg('email') || '').trim().toLowerCase(), name = arg('name') || 'Owner', reset = process.argv.includes('--reset');
  if (!/^\S+@\S+\.\S+$/.test(email)) { console.error('Provide a valid --email.'); process.exit(1); }
  if (!process.env.MONGODB_URI) { console.error('MONGODB_URI is not set (server/.env).'); process.exit(1); }
  const password = process.env.NEW_OWNER_PASSWORD || await askHidden('New password (min 12 characters): ');
  const strength = checkPasswordStrength(password, email);
  if (!strength.ok) { console.error('Password rejected:\n - ' + strength.errors.join('\n - ')); process.exit(1); }
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
  const existing = await Owner.findOne({ email });
  if (existing && !reset) { console.error('That owner already exists. Add --reset to change the password.'); process.exit(1); }
  const passwordHash = await hashPassword(password);
  if (existing) { existing.passwordHash = passwordHash; existing.failedLogins = 0; existing.lockedUntil = null; await existing.save(); console.log('Password updated for ' + email); }
  else { await Owner.create({ email, name, passwordHash }); console.log('Owner created: ' + email); }
  process.exit(0);
})().catch((e) => { console.error('Failed:', String(e.message).replace(/mongodb(\+srv)?:\/\/\S+/gi, '[redacted]')); process.exit(1); });
