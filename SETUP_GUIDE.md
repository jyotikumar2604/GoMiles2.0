# GoMiles setup guide (step by step)

You need: **Node.js 18+**, a terminal, and a **MongoDB** database (free MongoDB Atlas, or local `mongodb://127.0.0.1:27017/gomiles`).
You will add your own keys; none are included in this ZIP.

## 1. Unzip and install
```bash
cd GoMiles-Showcase-Final
npm run install:all
```

## 2. Configure the backend (`server/.env`)
```bash
cp server/.env.example server/.env
```
Open `server/.env` and fill in:
1. `MONGODB_URI` – your MongoDB connection string.
2. `AUTH_SECRET` – generate one: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`
3. `GEOAPIFY_API_KEY` – free key from https://myprojects.geoapify.com (enables place suggestions, road distance, route map).
4. Razorpay keys and webhook secret – **later**, when your Razorpay account is ready (see `docs/PAYMENTS_SETUP.md`). The app works without them and says online payment is not set up.
5. Notifications – leave `NOTIFY_PROVIDER=none` for now (messages are recorded as "skipped").

## 3. Configure the website (`.env` in the project root)
```bash
cp .env.example .env
```
`VITE_API_URL=http://localhost:5000` is correct for local use. Never put secrets in this file.

## 4. Create the owner login and (optionally) demo data
```bash
cd server
npm run create-owner -- --email you@example.com --name "Your Name"
npm run seed:demo        # OPTIONAL: sample vehicle categories (with seat counts) and 3 sample vehicles
```
**Fares need no owner setup.** Customer estimates use fixed approved rates in `server/src/config/approvedRates.js`: Sedan ₹15/km, SUV ₹18/km, Larger Group ₹20/km, any other category ₹25/km. Fare = actual road distance (Geoapify) × rate; round trips = outbound + return distance. The other seed values (limits, seats, review rules) are **samples**: replace them in **Owner dashboard > Settings**.

## 5. Run
```bash
cd server && npm run dev      # terminal 1: API on http://localhost:5000
npm run dev                   # terminal 2 (project root): website on http://localhost:5173
```
Check `http://localhost:5000/api/health`: it reports the database state and which integrations are configured (yes/no only).

## 6. Try the full flow
1. `/request`: pick pickup and destination from the suggestions, add stops if you like, choose date/time, click **Check Route & Estimate**.
2. Enter your details, review, send. Save the reference and tracking code shown once.
3. `/owner/login`: open the request, create and issue a quote.
4. `/status`: enter the reference + tracking code, accept the quote.
5. With Razorpay keys: pay the advance. Without them: the owner records an offline payment in the booking detail.
6. Owner: confirm the booking after the advance is verified.

## Build for hosting
`npm run build` creates `dist/` (frontend). See `docs/DEPLOYMENT.md`.
