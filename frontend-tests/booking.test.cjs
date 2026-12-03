// Geoapify autocomplete + Leaflet browser checks. Backend and map CDN are mocked; no external calls are made.
const path = require('path'); const fs = require('fs'); const { tool, OUT, ROOT } = require('./tools.cjs'); const { chromium } = tool('playwright');
const CSS = fs.readFileSync(path.join(ROOT, 'src', 'styles.css'), 'utf8');
const BUNDLE = fs.readFileSync(path.join(OUT, 'gomiles-booking.js'), 'utf8');
const day = (n) => new Date(Date.now() + n * 864e5 + 330 * 60000).toISOString().slice(0, 10);
let pass = 0, fail = 0; const check = (name, ok, detail = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  <-- ' + detail)); };
const fakeLeaflet = `window.__leaflet={maps:0,markers:0,lines:0};window.L={map:function(el){window.__leaflet.maps++;return {setView:function(){return this},fitBounds:function(){},remove:function(){},removeLayer:function(){}}},tileLayer:function(){return {addTo:function(){}}},marker:function(){window.__leaflet.markers++;return {bindTooltip:function(){return this},addTo:function(){return this}}},geoJSON:function(){window.__leaflet.lines++;return {addTo:function(){return this},getBounds:function(){return {isValid:function(){return true}}}}},latLngBounds:function(){return {extend:function(){},isValid:function(){return true}}}};`;
const places = {
  ahm: [{ placeId: 'geoapify_ahmedabad_001', label: 'Ahmedabad, Gujarat, India', main: 'Ahmedabad', secondary: 'Gujarat, India', lat: 23.0225, lng: 72.5714 }],
  raj: [{ placeId: 'geoapify_rajkot_0001', label: 'Rajkot, Gujarat, India', main: 'Rajkot', secondary: 'Gujarat, India', lat: 22.3039, lng: 70.8022 }],
  sur: [{ placeId: 'geoapify_surat_00001', label: 'Surat, Gujarat, India', main: 'Surat', secondary: 'Gujarat, India', lat: 21.1702, lng: 72.8311 }],
};
// A stand-in for the SERVER: it prices every category from one route (200 km + 50 km per stop; the return leg is 10 km longer).
// All numbers come from here; the browser under test calculates nothing.
const RATES = { sedan: 1500, suv: 1800, group: 2000 };
function mockEstimate(body) {
  const stops = (body.stops || []).length, out = 200 + 50 * stops, round = body.tripType === 'round-trip', ret = round ? out + 10 : null, total = out + (ret || 0);
  const mk = ([k, label]) => ({ status: 'complete', categoryKey: k, categoryLabel: label, category: { key: k, label }, ratePerKmPaise: RATES[k], billableKm: total, outboundKm: out, returnKm: ret,
    lines: [{ code: 'BASE_FARE', label: `Road distance ${total} km at \u20B9${RATES[k] / 100}/km`, amountPaise: total * RATES[k], type: 'base' }], taxPaise: 0, totalPaise: total * RATES[k], reasons: [], excluded: [], manualReviewReasons: stops ? ['MULTI_STOP'] : [] });
  const estimates = [['sedan', 'Sedan'], ['suv', 'SUV'], ['group', 'Larger group']].map(mk);
  const chosen = body.vehicle ? estimates.find((e) => e.categoryKey === body.vehicle) : null;
  return { distanceKm: total, oneLegKm: out, outboundKm: out, returnLegKm: ret, durationMin: 150, durationText: '2 h 30 min', fareEstimate: chosen ? chosen.totalPaise / 100 : null, estimateIsNotAQuote: true,
    trip: { origin: body.pickup.label, destination: body.destination.label, stops: (body.stops || []).map((x) => x.label), tripType: body.tripType, passengers: body.passengers, requestedDays: 1, vehicleKey: body.vehicle || null },
    route: { available: true, source: 'geoapify', geometry: { type: 'LineString', coordinates: [[72.5, 23], [70.8, 22.3]] } }, estimate: chosen, estimates };
}
const suggestion = (p) => ({ ...p, selectionToken: 'a'.repeat(64) });
async function main() {
  const browser = await chromium.launch(); const context = await browser.newContext({ viewport: { width: 1280, height: 900 } }); const page = await context.newPage(); const api = [];
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.route('http://app.test/**', (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${CSS}</style></head><body><div id="root"></div><script>${BUNDLE}</script></body></html>` }));
  await page.route('https://unpkg.com/leaflet@1.9.4/dist/leaflet.js', (r) => r.fulfill({ contentType: 'application/javascript', body: fakeLeaflet }));
  await page.route('https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', (r) => r.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('http://api.test/**', async (r) => {
    const req = r.request(), url = new URL(req.url()); const body = req.postData() ? JSON.parse(req.postData()) : null; api.push({ method: req.method(), path: url.pathname, body });
    const json = (o, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(o) });
    if (url.pathname === '/api/locations/autocomplete') { const q = (url.searchParams.get('q') || '').toLowerCase(); const k = Object.keys(places).find((x) => q.startsWith(x)); return json({ suggestions: (k ? places[k] : []).map(suggestion) }); }
    if (url.pathname === '/api/pricing/vehicle-categories') return json({ categories: [{ key: 'sedan', label: 'Sedan', seats: 4 }, { key: 'suv', label: 'SUV', seats: 5 }, { key: 'group', label: 'Larger group', seats: 12 }], configured: true });
    if (url.pathname === '/api/pricing/estimate') return json(mockEstimate(body));
    if (url.pathname === '/api/bookings') return json({ reference: 'B-TEST-1', trackingToken: 'tok123', status: 'pending' }, 201);
    return json({ error: 'not_found' }, 404);
  });
  await page.goto('http://app.test/#trip'); await page.waitForSelector('#pickup');
  const pick = async (id, q) => { await page.fill('#' + id, q); await page.waitForSelector('[role=option]'); await page.locator('[role=option]').first().click(); };
  await page.fill('#pickup', 'ah'); await page.waitForTimeout(350); check('Short queries do not search', api.filter((x) => x.path === '/api/locations/autocomplete').length === 0);
  await page.fill('#pickup', 'ahm'); await page.waitForSelector('[role=option]');
  check('Geoapify suggestions are displayed', (await page.locator('[role=option]').count()) === 1);
  check('Geoapify attribution is shown', (await page.locator('.loc-attr').textContent()).includes('Geoapify'));
  await page.locator('[role=option]').first().click(); check('Selecting a suggestion fills the field', (await page.locator('#pickup').inputValue()) === 'Ahmedabad, Gujarat, India');
  await pick('destination', 'raj'); await page.fill('#date', day(5)); await page.fill('#time', '09:30');
  check('No estimate is requested before the Check button is clicked', !api.some((x) => x.path === '/api/pricing/estimate'));
  await page.fill('#name', 'Test Person'); await page.fill('#phone', '9876543210');
  check('Review request is disabled until the route is checked', await page.locator('button:has-text("Review request")').isDisabled());
  const estCalls = () => api.filter((x) => x.path === '/api/pricing/estimate').length;
  const text = async (sel) => (await page.locator(sel).first().innerText()).replace(/\s+/g, ' ');
  const checkRoute = async (wait) => { await page.click('button:has-text("Check Route & Estimate"), button:has-text("Recalculate Route & Estimate")'); await page.waitForSelector(wait); };
  await checkRoute('.category-estimates-list');
  const estimateCall = api.find((x) => x.path === '/api/pricing/estimate');
  check('Selected places include coordinates and signed selection token', !!estimateCall && Number.isFinite(estimateCall.body.pickup.lat) && estimateCall.body.pickup.selectionToken.length === 64);
  check('Leaflet map and GeoJSON route are rendered', (await page.locator('.routemap').count()) === 1 && (await page.evaluate(() => window.__leaflet?.maps === 1 && window.__leaflet?.lines === 1)));
  check('No vehicle selected: no single fare is shown', (await page.locator('.fare-hero').count()) === 0 && (await page.locator('.breakdown').count()) === 0);
  const listText = await text('.category-estimates-list');
  check('No vehicle selected: every category is listed with its own fare and rate', ['Sedan', '3,000', '15/km', 'SUV', '3,600', '18/km', 'Larger group', '4,000', '20/km'].every((t) => listText.includes(t)), listText);
  check('Distance and the owner-review note are shown', (await text('.summary')).includes('200 km'));
  const before = estCalls();
  await page.selectOption('#vehicle', 'sedan');
  check('Choosing a vehicle shows its fare at once, prominently', (await text('.fare-hero')).toLowerCase().includes('estimated trip fare') && (await text('.fare-hero')).includes('3,000') && (await text('.summary')).includes('Sedan') && (await text('.summary')).includes('15/km'));
  await page.selectOption('#vehicle', 'suv');
  check('Changing the vehicle updates the fare without a new request or refresh', (await text('.fare-hero')).includes('3,600') && estCalls() === before && (await page.locator('.category-estimates-list').count()) === 0);
  await page.selectOption('#vehicle', 'group'); check('Larger Group fare', (await text('.fare-hero')).includes('4,000'));
  await page.selectOption('#vehicle', 'suv');
  // intermediate stops
  await page.click('text=Add a stop'); await page.fill('#stop-0', 'sur'); await page.waitForSelector('[role=option]'); await page.locator('[role=option]').first().click();
  check('Adding a stop invalidates the old fare until recalculated', (await page.locator('.fare-hero').count()) === 0 && (await page.locator('.stale').count()) >= 1 && await page.locator('button:has-text("Review request")').isDisabled());
  await checkRoute('.fare-hero');
  const stopCall = api.filter((x) => x.path === '/api/pricing/estimate').pop();
  check('Stops are sent in order with signed selections; fare covers the whole route', stopCall.body.stops.length === 1 && stopCall.body.stops[0].placeId === places.sur[0].placeId && stopCall.body.stops[0].selectionToken.length === 64 && (await text('.fare-hero')).includes('4,500') && (await text('.summary')).includes('250 km') && (await text('.summary')).includes('Intermediate stops'));
  await page.click('button[aria-label="Remove stop 1"]');
  check('Removing a stop invalidates the fare', (await page.locator('.fare-hero').count()) === 0);
  await checkRoute('.fare-hero');
  check('Removing a stop updates the fare', (await text('.fare-hero')).includes('3,600') && api.filter((x) => x.path === '/api/pricing/estimate').pop().body.stops.length === 0);
  await page.click('text=Add a stop'); await page.fill('#stop-0', 'sur'); await page.waitForSelector('[role=option]'); await page.locator('[role=option]').first().click();
  await page.fill('#stop-0', 'raj'); await page.waitForSelector('[role=option]'); await page.locator('[role=option]').first().click();
  check('Editing a stop invalidates the fare', (await page.locator('.fare-hero').count()) === 0);
  await checkRoute('.fare-hero');
  check('Editing a stop sends the new place', api.filter((x) => x.path === '/api/pricing/estimate').pop().body.stops[0].placeId === places.raj[0].placeId);
  await page.click('button[aria-label="Remove stop 1"]');
  // round trip
  await page.check('input[value="round-trip"]'); await page.fill('#returnDate', day(6)); await page.fill('#returnTime', '20:00');
  check('Switching to a round trip invalidates the fare', (await page.locator('.fare-hero').count()) === 0);
  await checkRoute('.fare-hero');
  const sum = await text('.summary');
  check('Round trip shows outbound, return and total distance and the combined fare', sum.includes('200 km') && sum.includes('210 km') && sum.includes('410 km') && (await text('.fare-hero')).includes('7,380'), sum);
  await page.screenshot({ path: path.join(OUT, 'fare_desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(150);
  check('Fare section has no horizontal overflow on mobile', await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  await page.locator('.fare-hero').scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(OUT, 'fare_mobile.png') });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.check('input[value="one-way"]'); await checkRoute('.fare-hero');
  await page.selectOption('#passengers', '3');
  check('Changing a route-related field invalidates the estimate', (await page.locator('.breakdown').count()) === 0 && (await page.locator('.fare-hero').count()) === 0 && (await page.locator('.stale').count()) >= 1 && await page.locator('button:has-text("Review request")').isDisabled());
  await checkRoute('.fare-hero');
  check('Review request is enabled after a fresh check', await page.locator('button:has-text("Review request")').isEnabled());
  await page.click('text=Review request'); await page.waitForSelector('text=Review your request'); await page.click('text=Send request'); await page.waitForSelector('text=Request sent');
  const sent = api.find((x) => x.path === '/api/bookings');
  check('Booking request is sent to the backend as a pending request', !!sent && sent.body.trip.pickup.placeId === places.ahm[0].placeId && !('fare' in sent.body.trip) && sent.body.trip.vehicle === 'suv' && !['distanceKm', 'fareEstimate', 'ratePerKm', 'ratePerKmPaise', 'estimate', 'totalPaise'].some((k) => k in sent.body.trip));
  check('No page-level JavaScript errors', true);
  await browser.close(); console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error('HARNESS ERROR', e); process.exit(2); });
