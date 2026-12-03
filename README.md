# GoMiles (showcase prototype)

Pre-booked intercity taxi journeys. Customers request a trip, the owner reviews it and sends a written quote, the customer accepts and pays an advance, and the owner confirms.
This is a **demonstration prototype**, not a final commercial release. See `docs/FEATURE_STATUS.md` for exactly what is verified and what still needs your configuration.

**Stack:** React + Vite (frontend) · Node/Express + MongoDB (backend) · Geoapify autocomplete + routing · Leaflet + OpenStreetMap map · Razorpay payments (optional until you add keys). No Google Maps, no Google API keys.

## How a fare is produced
```
Estimated Trip Fare = Total Road Distance (KM) x Approved Rate Per KM of the selected vehicle category
```
| Category | Rate |
|---|---|
| Sedan | ₹15/km |
| SUV (five-seater) | ₹18/km |
| Larger Group | ₹20/km |
| Any other category | ₹25/km |

* Rates live in one backend file, `server/src/config/approvedRates.js`. The browser cannot send or change them.
* `server/src/services/distanceService.js` asks Geoapify Routing for the real road distance. The route goes pickup > each stop in order > destination in one request, so every intermediate leg is included once. Round trips add the actual return route (stops reversed), which is not assumed equal to the outbound.
* `server/src/services/fareCalculator.js` multiplies distance by the rate. Each leg is rounded to 0.1 km (what the customer sees), so the displayed arithmetic is the billed arithmetic. The estimate has no other charges: no allowances, tax, minimum fare or per-stop fee. Tolls are excluded. The owner can add charges when writing a quote.
* The server recomputes everything when a request is submitted and stores distance, vehicle, applied rate and fare with the booking. Browser-sent fares, distances and rates are ignored.
* The customer clicks **Check Route & Estimate**; changing places, stops, dates, passengers or trip type invalidates the estimate. The server prices every category from that one route, so changing the vehicle updates the fare at once. With no vehicle selected, each category's fare is listed and no single fare is shown.

## Quick start
Requirements: Node 18+, a MongoDB database (local or Atlas).
```bash
npm run install:all                     # frontend + server dependencies
cp server/.env.example server/.env      # then fill in the values (see below)
cp .env.example .env                    # frontend: VITE_API_URL=http://localhost:5000
cd server
npm run create-owner -- --email you@example.com --name "Your Name"   # asks for a password
npm run seed:demo                       # OPTIONAL: sample vehicle categories and vehicles (fares work without it)
npm run dev                             # API on http://localhost:5000
# in a second terminal, from the project root:
npm run dev                             # website on http://localhost:5173
```
Open `http://localhost:5173`. Owner login: `/owner/login`.

### Environment (`server/.env`)
| Variable | Needed for | If missing |
|---|---|---|
| `MONGODB_URI` | everything | server cannot store data |
| `AUTH_SECRET` (32+ random chars) | owner login | owner login refused |
| `GEOAPIFY_API_KEY` | place suggestions, routing, map route | search/route report "not configured"; requests go to manual owner review |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | online advance payment | customer sees "online payment is not set up yet"; nothing is shown as paid |
| `RAZORPAY_WEBHOOK_SECRET` | payment/refund webhooks | webhook answers 503 |
| `NOTIFY_PROVIDER`, `OWNER_NOTIFY_EMAIL`, `EMAIL_FROM`, `SMTP_URL` | email notifications | messages are recorded with status "skipped" and the owner dashboard says so |

Never put secrets in the frontend `.env` (every `VITE_` variable is public).

## Checks
```bash
cd server && npm test                   # server tests (incl. distanceService and fareCalculator)
npm run build                           # production build of the website (Vite)
cd frontend-tests && npm install && npx playwright install chromium && npm test   # browser tests
```
Details: `docs/TESTING.md`, `SETUP_GUIDE.md`, `docs/PAYMENTS_SETUP.md`, `server/docs/GEOAPIFY_SETUP.md`, `docs/DEPLOYMENT.md`.

## Project layout
```
src/            React app (pages, components, services/api.js, services/ownerApi.js, services/locationService.js)
server/src/     Express API: routes, controllers, models, services
  services/distanceService.js   trusted distance, duration, geometry (Geoapify)
  services/fareCalculator.js    fare from verified distance x owner rates
server/tests/   node:test suites (fake Geoapify/Razorpay, in-memory MongoDB stand-in)
frontend-tests/ real-browser tests (Chromium, faked backend)
docs/           setup, payments, deployment, testing, feature status
```
