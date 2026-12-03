# Browser tests (real Chromium, fake services)

These tests load the REAL React screens from `../src` in Chromium and drive them like a user: typing in place search, adding stops,
checking a route, owner login, quotes, confirmation, reservations, customer quote acceptance and payment.
**Geoapify autocomplete, Leaflet, Razorpay and the backend API are fakes created by the tests themselves.** They prove how the screens behave,
not that Geoapify, OpenStreetMap tiles, Razorpay or your real server accept the requests. See `../docs/TESTING.md`.

```bash
npm install                      # in the project root first (needs react + react-dom)
cd frontend-tests
npm install                      # playwright + typescript (kept separate so normal installs stay light)
npx playwright install chromium  # one-time browser download
npm test                         # 27 booking checks + 36 owner/customer checks
```
Screenshots (mobile/desktop) are written to your temp folder; set `HARNESS_OUT` to choose where.
If it fails, send the lines starting with FAIL.
