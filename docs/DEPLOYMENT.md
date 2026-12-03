# Deployment guide

**Status:** documented only. **Nothing has been deployed or verified on a real host.** Your hosting provider was not specified, so this describes the common pattern: a static host for the website and a Node host for the API.

## Before you deploy
* Run `npm run install:all`, then commit the generated `package-lock.json` files (this ZIP has none).
* `npm run check` passes (production build + server tests) and the live checklist in `docs/TESTING.md` items 1 to 6 work locally.
* Create **separate production** keys: a production Geoapify API key (kept on the backend only), live Razorpay keys, and a fresh `AUTH_SECRET`.

## 1. Database (MongoDB Atlas)
* Network Access: allow your API host's outgoing IP. If the host's IP changes, you may have to allow `0.0.0.0/0`; if you do, use a long random database password and a user limited to this one database.
* Use a connection string that **names the database** (`.../gomiles?...`); otherwise Atlas uses `test`. URL-encode special characters in the password.
* Turn on Atlas backups (needs a paid tier) and test a restore once.

## 2. API (Node host such as Render, Railway or Fly)
* Root directory: `server`. Build: `npm install`. Start: `npm start`. Health check path: `/api/health`.
* Environment variables (set in the host's dashboard, never in Git):

| Name | Value |
|---|---|
| `NODE_ENV` | `production` |
| `MONGODB_URI` | your Atlas string |
| `CLIENT_ORIGIN` | exact website address, for example `https://www.example.com` (no trailing slash; commas for several) |
| `TRUST_PROXY` | `1` (so rate limits see real client addresses) |
| `AUTH_SECRET` | 32+ random characters |
| `GEOAPIFY_API_KEY` | production server key |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | live keys (test keys until you are ready) |
| `NOTIFY_PROVIDER`, `OWNER_NOTIFY_EMAIL`, `EMAIL_FROM`, `SMTP_URL` | after the owner chooses a channel (`smtp` also needs `npm install nodemailer`) |

* Create the owner login once, from your own computer, pointing at the production database:
  `cd server && MONGODB_URI="<production string>" npm run create-owner -- --email you@example.com --name "Your Name"` (it asks for the password; typing is hidden).
* The host must serve HTTPS. Add the Razorpay webhook URL `https://YOUR-API/api/webhooks/razorpay`.

## 3. Website (static host such as Netlify, Vercel or Cloudflare Pages)
* Build command `npm run build`, publish folder `dist`.
* Build-time variables: `VITE_API_URL=https://YOUR-API`. They are baked into the site at build time, so rebuild after changing them.
* Add a **single-page-app rewrite** (all paths serve `index.html`) so `/request`, `/status` and `/owner` work on refresh.
* Ensure HTTPS is enforced on your domain.

### Production Map Tile Provider Recommendations
Leaflet displays map tiles using OpenStreetMap contributors data. The standard OpenStreetMap tile URL (`https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png`) is subject to the OSM Tile Usage Policy, which strictly limits heavy commercial traffic.
For commercial production deployments:
1. **Geoapify Maps Tiles**: Use Geoapify's own vector/raster tile service (`https://maps.geoapify.com/v1/tile/...`) with your Geoapify account.
2. **Stadia Maps / Mapbox / Thunderforest**: Commercial tile providers offering 99.9% SLAs and custom map styles.
3. **Self-hosted tile server**: For full independence without third-party tile rate limits.

## 4. After deploying (checklist)
1. `https://YOUR-API/api/health` shows `"database":"connected"`.
2. Log in at `/owner/login`; Overview shows what is configured.
3. Enter pricing in Settings; place search and the map work; a route calculates.
4. Submit a test booking and take it through quote, acceptance, a **test-mode** payment, confirmation.
5. Razorpay webhook deliveries show 200. Then switch to live keys.
6. Delete test bookings in Atlas (filter by the test customer name) before going public.

## Not verified / not done
Real deployment · TLS and domain setup · uptime monitoring · log shipping · automatic scheduled jobs (quote expiry, notification retries) · load testing.
