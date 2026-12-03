// Live Geoapify integration check. Requires GEOAPIFY_API_KEY in server/.env; never prints the key.
// npm run try:route -- "Ahmedabad" "Rajkot" [--round] [--stop "Vadodara"]
try { require('dotenv').config(); } catch (e) { /* dotenv not installed */ }
const { autocomplete } = require('../src/services/geoapifyPlaces');
const { getRoute, describeRouteFailure } = require('../src/services/distanceService');
const args = process.argv.slice(2);
const stops = args.flatMap((a, i) => (a === '--stop' && args[i + 1] ? [args[i + 1]] : []));
const places = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--stop');
const key = process.env.GEOAPIFY_API_KEY || '';
if (places.length < 2) { console.log('Usage: npm run try:route -- "<pickup>" "<destination>" [--round] [--stop "<place>"]'); process.exit(1); }
(async () => {
  if (!key) { console.log('FAILED: GEOAPIFY_API_KEY is not set in server/.env'); process.exit(2); }
  const resolve = async (q) => { const r = await autocomplete(q, { apiKey: key }); if (!r.ok || !r.suggestions.length) throw new Error(`Could not find: ${q}`); return r.suggestions[0]; };
  try {
    const [pickup, destination, ...via] = await Promise.all([...places, ...stops].map(resolve));
    const r = await getRoute({ pickup, destination, stops: via, tripType: args.includes('--round') ? 'round-trip' : 'one-way' }, { apiKey: key });
    if (!r.ok) { console.log(`FAILED: ${r.reason}\n${describeRouteFailure(r.reason).message}`); return process.exit(2); }
    console.log(`OK  road distance ${r.distanceKm} km${r.returnLegKm != null ? ` (${r.oneLegKm} out + ${r.returnLegKm} back)` : ''}, travel time ${r.durationText}`);
    console.log('A taxi fare is NOT calculated by this route check.');
  } catch (e) { console.log(`FAILED: ${e.message}`); process.exit(2); }
})();
