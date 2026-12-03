# Feature status report (GoMiles Showcase)

"Verified" means checked by automated tests in the delivery sandbox using **fake** Geoapify, Razorpay and an in-memory MongoDB stand-in. Nothing here was run against your live accounts; those steps are listed under "Needs your configuration".

## Verified
| Area | Status | How |
|---|---|---|
| Redesign (navy / warm white / restrained gold) | Done | Static layouts, no moving backgrounds; screenshots reviewed on desktop and mobile; no horizontal overflow on checked pages |
| Place suggestions (Geoapify autocomplete via the server) | Verified with fakes | Browser tests: short queries skip search, suggestions, attribution, selection fills field |
| Server-signed place selection | Verified | Server refuses places it did not issue. **Fixed:** the browser previously dropped the signed token and coordinates, which made every estimate/booking fail validation |
| Pickup, destination, up to 8 stops, one-way and round trip | Verified | Browser + server tests |
| Road distance / duration / geometry (`distanceService.js`) | Verified with fakes | 9 focused tests: parsing, waypoint order, round-trip return leg, error classification, no key, invalid coordinates |
| Fare (`fareCalculator.js`): road distance x approved rate (Sedan 15, SUV 18, Larger Group 20, other 25 per km) | Verified | 21 focused tests + 22 API-level tests: each category, one-way, round trip (actual return), stops, no hidden charges, invalid routes, fake browser values ignored |
| Intermediate stops included in the routed distance; add / remove / edit / reorder recalculates | Verified with fakes | Server tests (route follows stops in order) + browser tests (add, edit, remove) |
| Booking stores server-calculated distance, vehicle, rate, fare | Verified | Server tests; no vehicle chosen stores no single-vehicle fare |
| "Check Route & Estimate" required; changes invalidate the estimate | Verified | Browser tests: no estimate call before the click, Review disabled until fresh, changing passengers clears the breakdown |
| Browser never supplies distance or fare | Verified | Payload test + server ignores extra fields; server recomputes at submit |
| Fare breakdown, distance, duration, unresolved charges shown | Verified | Browser test + RouteSummary |
| Customer booking submit and tracking | Verified | Server e2e + browser tests |
| Owner login, dashboard, vehicles/drivers, pricing settings | Verified | 36 owner/customer browser checks + server tests |
| Owner quotes, customer accept/decline, confirmation rules, status updates | Verified | Server e2e + browser tests |
| Multi-day and round-trip bookings | Verified | Server tests (days from dates, allowance, review flags) |
| Razorpay: order, verify, webhook, refunds | Verified with fakes | Server tests; browser tests with fake checkout |
| Missing payment keys | Verified | Customer sees a plain "not set up" message; nothing shown as paid |
| Notifications not configured | Verified | Messages stored as "skipped"; owner Overview and Notifications pages say so; `/api/health` lists integration status (yes/no only) |
| Server tests | see TESTING.md for the current count | `cd server && npm test` |
| Browser tests | 27 + 36 pass | `cd frontend-tests && npm test` (Chromium) |
| Frontend compile | Passes | esbuild bundle of `src/main.jsx` (see below) |

## Not verified in the delivery sandbox
* **`npm run build` (Vite):** Vite's Linux native binaries could not be installed offline here, so the Vite production build was **not run**. The whole app compiled with esbuild instead. Run `npm install && npm run build` on your machine; it is a standard Vite + React build.
* Live Geoapify autocomplete and routing, OpenStreetMap tiles, Leaflet loaded from unpkg.
* Real MongoDB (indexes, casting), live Razorpay checkout/webhooks/refunds, real SMTP email.

## Needs your configuration
1. `server/.env`: `MONGODB_URI`, `AUTH_SECRET`, `GEOAPIFY_API_KEY`.
2. Razorpay: key id/secret, webhook secret, webhook URL `https://<backend>/api/webhooks/razorpay` (see `docs/PAYMENTS_SETUP.md`).
3. Notifications: `NOTIFY_PROVIDER=smtp`, `SMTP_URL`, `OWNER_NOTIFY_EMAIL`, `EMAIL_FROM`, and `npm install nodemailer` in `server/`.
4. Owner account: `npm run create-owner`. Optional sample data: `npm run seed:demo` (**sample rates, replace them**).
5. Real business details: phone, email and address in `src/config.js` are placeholders.

## Known limits (prototype)
* Estimates are never binding; the owner's written quote is the price. Tolls and waiting time are not estimated.
* Estimates need only a valid route; owner settings are not required. Over-limit routes (default 1,000 km per leg, provisional) and missing routes give owner review instead of a fare.
* Seat counts for categories are owner settings; the built-in categories (Sedan, SUV, Larger group) have none until set, so capacity is not checked until then.
* Leaflet is loaded from a CDN at runtime; a bundled copy would remove that dependency.
