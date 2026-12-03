# Geoapify + Leaflet setup

GoMiles uses Geoapify for server-side address autocomplete and driving routes. The React app never receives the Geoapify API key. Leaflet renders the returned GeoJSON route; OpenStreetMap tiles are used for the development map background.

## 1. Configure the server key

1. Create a Geoapify project and copy its API key.
2. Add this to `server/.env` (never to the root `.env`, a `VITE_` variable, source code, or Git):

   `GEOAPIFY_API_KEY=your-server-key`

3. Restart the Express server.
4. Keep the existing MongoDB Atlas URI and owner `AUTH_SECRET` in your local `server/.env`.

The key powers `GET /api/locations/autocomplete?q=...` and server-side routing. Autocomplete is restricted to India and biased toward Gujarat. Each returned selection has a server-generated signature; the backend verifies it before routing so browser-edited coordinates are rejected.

## 2. Configure the frontend

In the project-root `.env`:

`VITE_API_URL=http://localhost:5000`

Restart Vite after changing environment variables. Do not add a Geoapify key to the frontend.

## 3. Test the live provider

From the `server` directory:

`npm run try:route -- "Ahmedabad" "Rajkot"`

For a round trip with a stop:

`npm run try:route -- "Ahmedabad" "Rajkot" --round --stop "Vadodara"`

This prints route distance and drive time only. It does not calculate a fare.

## 4. Map tiles and production

Leaflet is loaded from the Leaflet CDN. The development map uses the public OpenStreetMap tile service with visible attribution. That community tile service has a usage policy and is not an unlimited production tile API. Before public launch, choose a tile provider suitable for your expected traffic and configure its browser-safe, domain-restricted key if required. Do not proxy public tile traffic through the GoMiles server.

## 5. Existing bookings

New bookings store selected place IDs, labels and coordinates so the owner can recalculate routes. Existing Google-era bookings remain readable. Older records without coordinates cannot be automatically re-routed through Geoapify; the owner can use the existing manual route override with a reason.
