# GoMiles server (Node + Express + MongoDB)

```bash
npm install
cp .env.example .env        # fill in MONGODB_URI and AUTH_SECRET (see comments in the file)
npm run create-owner -- --email you@example.com --name "Your Name"
npm run dev                 # waits for the database, then listens (default port 5000)
npm test                    # 99 tests, no database or internet needed
```
Scripts: `start`, `dev`, `test`, `create-owner`, `seed:example` (creates empty pricing settings with category names only), `try:route` (live Geoapify check).

## Environment variables
Every variable, with comments, is in `.env.example`. Required to run: `MONGODB_URI`. Required for owner login: `AUTH_SECRET`. Optional integrations (Geoapify, Razorpay, notifications) are disabled with an honest message when their variables are empty.

## API summary
**Public** (rate-limited POSTs): `GET /api/health` · `GET /api/vehicles` · `GET /api/vehicles/:id` · `GET /api/pricing/vehicle-categories` · `POST /api/routes/calculate` · `GET /api/locations/autocomplete?q=... · POST /api/pricing/estimate` · `POST /api/bookings` · `GET /api/bookings/:reference?token=` · `POST /api/bookings/:reference/quote-response` · `POST /api/bookings/:reference/payments/order` · `POST /api/bookings/:reference/payments/verify` · `POST /api/webhooks/razorpay` · `POST /api/contact`

**Owner** (`Authorization: Bearer <token>` from `POST /api/owner/login`): `me`, `system`; bookings (list, detail, status, route recalculation, quote draft, money, confirm, trip start/complete, cancel, offline payment, expenses); quotes (edit draft, issue); payments and refunds (list, approve, deny, process, mark refunded); customers; vehicles and drivers (list, add, edit); availability and reservations (create, release); pricing settings (read, save); notifications (list, retry); contact messages.

Requests that create a booking take places as `{ placeId, label, lat, lng, selectionToken }` chosen from Geoapify suggestions; free text is refused. All money is whole paise.

## Rules the server enforces
Distance, fare and payment amounts are computed on the server. Status moves follow one table (`src/services/bookingStatus.js`): completed, cancelled, rejected and expired are final, and nothing reaches "confirmed" except the owner after an accepted quote and a verified advance. Unresolved owner policies are `null` in settings and produce "owner review", never a guessed number.

Further reading: `docs/GEOAPIFY_SETUP.md`, `../docs/PAYMENTS_SETUP.md`, `../docs/TESTING.md`, `../docs/PROJECT_AUDIT.md`. `docs/BACKEND_PLAN.md` is the original design and is partly superseded by the audit.
