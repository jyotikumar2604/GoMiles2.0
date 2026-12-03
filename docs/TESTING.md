# Testing guide

## What each layer proves
| Layer | Command | Count at delivery | Uses | Proves | Does NOT prove |
|---|---|---|---|---|---|
| Server unit + end-to-end | `cd server && npm test` | **158 tests** | Fake Geoapify, fake Razorpay, in-memory stand-in for MongoDB | Pricing, validation, auth, payments, refunds, notifications and the whole booking workflow through the real controllers, models and status rules | Real MongoDB behaviour (indexes, transactions, casting), the Express HTTP layer, live Geoapify/Razorpay |
| Browser, booking screens | `cd frontend-tests && npm test` | **27 checks** | Real Chromium, fake Geoapify autocomplete and Leaflet, fake API | Place search states, keyboard use, stops, days/notes, map pins and path, stale-result protection, request payloads, mobile layout | Live Geoapify API and OpenStreetMap tile delivery |
| Browser, owner + customer screens | (same command) | **36 checks** | Real Chromium, stateful fake API, fake Razorpay checkout | Owner login/logout/expiry, quote editing in paise, confirmation gating, reservations, settings, customer quote acceptance and payment hand-off | Real Razorpay, the real API |
| Frontend compile | `npm run build` | Run `npm run build` on your machine. In the delivery sandbox Vite's native binaries could not be installed, so only an esbuild bundle of `src/main.jsx` was compiled (no errors). | | | |

Run everything: `npm run install:all`, then `npm run check` (build + server tests), then the browser suites as described in `frontend-tests/README.md`.

## Live verification checklist (needs YOUR credentials)
Do these in order. Stop at the first failure and send the output (without secrets).
1. **MongoDB:** set `MONGODB_URI`, run `cd server && npm run dev`, expect "MongoDB connected", then open `/api/health` and look for `"database":"connected"`.
2. **Owner login:** set `AUTH_SECRET`; `npm run create-owner -- --email you@example.com`; log in at `/owner/login`.
3. **Geoapify server key:** `npm run try:route -- "Ahmedabad" "Rajkot"` prints a distance. A 403 is explained in `server/docs/GEOAPIFY_SETUP.md`.
4. **Geoapify in the browser flow:** open `/request`, type a place, choose a suggestion, click Check Route & Estimate; pins and a gold route line appear.
5. **Pricing:** in the dashboard Settings enter the owner's rates (test numbers only for testing), then check a fare appears.
6. **Booking workflow by hand:** submit a request, quote it as the owner, accept as the customer, record an offline advance or pay with Razorpay test mode, confirm as the owner.
7. **Razorpay:** follow `docs/PAYMENTS_SETUP.md` (test mode first). Confirm the webhook arrives (Dashboard > Webhooks > delivery log shows 200).
8. **Notifications:** set a channel and send yourself a request; check the dashboard Notifications page.

## About the test doubles
`server/tests/support/memoryMongoose.js` replaces Mongoose in tests. It enforces defaults, required, enum, minimum, unique keys and the model hooks, so status-transition rules are exercised. It cannot reproduce real MongoDB behaviour. If you want that coverage, add a test that connects to a throwaway Atlas database or a local MongoDB.
