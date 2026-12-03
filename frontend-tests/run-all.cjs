// Builds the browser bundles from the real project source and runs both suites in a real Chromium.
// Geoapify autocomplete, Leaflet, Razorpay checkout and the backend API are FAKES served by the test itself.
const { spawnSync } = require('child_process'); const path = require('path'); const { OUT } = require('./tools.cjs');
const run = (args) => { const r = spawnSync(process.execPath, args, { stdio: 'inherit', cwd: __dirname }); if (r.status !== 0) process.exit(r.status || 1); };
run(['build.cjs', path.join(OUT, 'gomiles-booking.js'), 'TESTKEY', 'entry-booking.jsx']);
run(['build.cjs', path.join(OUT, 'gomiles-booking-nokey.js'), '', 'entry-booking.jsx']);
run(['build.cjs', path.join(OUT, 'gomiles-owner.js'), 'TESTKEY', 'entry-owner.jsx']);
run(['booking.test.cjs']); run(['owner.test.cjs']);
