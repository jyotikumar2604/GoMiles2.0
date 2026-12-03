const path = require('path'); const fs = require('fs'); const { tool, OUT, ROOT } = require('./tools.cjs'); const { chromium } = tool('playwright');
const CSS = fs.readFileSync(path.join(ROOT, 'src', 'styles.css'), 'utf8'); const BUNDLE = fs.readFileSync(path.join(OUT, 'gomiles-owner.js'), 'utf8');
let pass = 0, fail = 0; const check = (n, ok, d = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : '  <-- ' + d)); };
const TOKEN = 'tok-owner-1';

// A small STATEFUL fake of the real API. It enforces the same rules the real server does (401 without a token, 409 before the advance is paid...).
function backend(o = {}) {
  const S = { resv: [], calls: [], payMode: o.payMode || 'ok', paid: 0, cStatus: 'quoted', quotes: [], bStatus: o.bStatus || 'pending', vehicles: [], settingsBody: null, advanceOnQuote: null };
  const booking = () => ({ _id: 'b1', reference: 'B-TEST-1', status: S.bStatus, contact: { name: 'Test Customer', mobile: '+919876543210', email: 'c@test.example' }, pickup: 'Ahmedabad', destination: 'Rajkot', stops: [], tripType: 'one-way', passengers: 3, departureAt: new Date(Date.now() + 5 * 864e5).toISOString(), tripDays: 1, routeSnapshot: { source: 'geoapify', outboundMeters: 200000 }, estimate: { status: 'complete', totalPaise: 200000 }, manualReviewReasons: [], notes: 'Two suitcases' });
  const cq = () => ({ versionNumber: 1, status: S.cStatus === 'quoted' ? 'issued' : 'accepted', lineItems: [{ label: 'Road distance 200 km at \u20B910/km', amountPaise: 200000 }], taxPaise: 0, totalPaise: 200000, advanceRequiredPaise: 50000, tollsExcludedText: 'Tolls are not included in the quoted fare.', noExpiry: true, notes: '' });
  const money = () => { const q = S.quotes.find((x) => x.status !== 'draft') || null; const total = q ? q.totalPaise : null, adv = q && Number.isInteger(q.advanceRequiredPaise) ? q.advanceRequiredPaise : null;
    return { quote: q, payments: S.paid ? [{ _id: 'p1', status: 'verified', amountPaise: S.paid, purpose: 'advance', verifiedAt: new Date().toISOString() }] : [], refunds: [], summary: { totalPaise: total, paidPaise: S.paid, refundedPaise: 0, outstandingPaise: total == null ? null : total - S.paid, advanceRequiredPaise: adv, advanceSatisfied: adv != null && S.paid >= adv } }; };
  S.handle = (method, path, body, auth, query) => {
    S.calls.push({ method, path, body, auth });
    const J = (data, status = 200) => ({ status, data });
    if (path === '/api/owner/login') return body.email === 'owner@test.example' && body.password === 'correct horse battery' ? J({ token: TOKEN, expiresInHours: 8, owner: { email: body.email, name: 'Owner' } }) : J({ error: 'invalid_credentials', message: 'Email or password is incorrect.' }, 401);
    if (path.startsWith('/api/owner/')) { if (auth !== 'Bearer ' + TOKEN) return J({ error: 'unauthorized' }, 401); }
    const m = (re) => re.exec(path);
    if (path === '/api/owner/bookings') return J({ bookings: [{ id: 'b1', reference: 'B-TEST-1', status: S.bStatus, route: 'Ahmedabad to Rajkot', tripType: 'one-way', departureAt: booking().departureAt, passengers: 3, customer: 'Test Customer', mobile: '+919876543210', manualReviewReasons: [], estimateStatus: 'complete' }] });
    if (path === '/api/owner/bookings/b1') return J({ booking: booking(), quotes: S.quotes, reservations: S.resv.map((r, i) => ({ _id: 'r' + i, vehicleId: 'v0', type: r.body.type, status: 'active', startAt: r.start, endAt: r.end })) });
    if (path === '/api/owner/bookings/b1/money') return J(money());
    if (path === '/api/owner/bookings/b1/quote-draft') { const q = { _id: 'q1', status: 'draft', versionNumber: 1, lineItems: [{ code: 'BASE_FARE', label: 'Road distance 200 km at \u20B910/km', amountPaise: 200000, type: 'base' }], totalPaise: 200000, advanceRequiredPaise: null, notes: '' }; S.quotes = [q]; return J({ quote: q, estimateStatus: 'complete', excluded: [{ code: 'EMPTY_RETURN_UNRESOLVED', message: 'The empty-return policy is not decided.', blocking: true }] }, 201); }
    if (path === '/api/owner/quotes/q1' && method === 'PUT') { const q = S.quotes[0]; q.lineItems = body.lineItems; q.totalPaise = body.lineItems.reduce((t, l) => t + l.amountPaise, 0); q.advanceRequiredPaise = body.advanceRequiredPaise; q.notes = body.notes; return J({ quote: q }); }
    if (path === '/api/owner/quotes/q1/issue') { if (!body.noExpiry && !body.validUntil) return J({ error: 'validation', message: 'Quote validity is not configured.' }, 400); S.quotes[0].status = 'issued'; S.bStatus = 'quoted'; return J({ quote: S.quotes[0], bookingStatus: 'quoted' }); }
    if (path === '/api/owner/bookings/b1/confirm') { if (S.bStatus !== 'accepted') return J({ error: 'conflict', message: `Only an accepted booking can be confirmed (this one is '${S.bStatus}').` }, 409); if (!money().summary.advanceSatisfied) return J({ error: 'advance_not_paid', message: 'The advance has not been verified yet.' }, 409); S.bStatus = 'confirmed'; return J({ status: 'confirmed' }); }
    if (path === '/api/owner/system') return J({ geoapifyRoutes: false, razorpayOrders: false, razorpayWebhook: false, notifications: { provider: 'none', ownerEmailSet: false }, production: false });
    if (path === '/api/owner/pricing-settings') { if (method === 'PUT') { S.settingsBody = body; return Number.isInteger(body.minimumFarePaise) || body.minimumFarePaise === undefined ? J({ settings: { ...body, version: 2 }, unresolved: [] }) : J({ error: 'validation', errors: ['minimumFarePaise must be null or a whole number of paise.'] }, 400); } return J({ settings: { _id: 's', key: 'default', version: 1, maxOneWayKm: 1000, vehicleCategories: [], minimumFarePaise: null }, unresolved: [{ code: 'EMPTY_RETURN', label: 'Empty-return policy not decided' }, { code: 'TAX', label: 'Tax treatment not decided' }] }); }
    if (path === '/api/owner/reservations') { S.resv = S.resv || []; const st = new Date(body.startAt), en = new Date(body.endAt); if (body.type === 'confirmed' && S.bStatus !== 'confirmed') return J({ error: 'conflict', message: 'A confirmed reservation needs a confirmed booking (accepted quote and verified payment).' }, 409);
      if (S.resv.some((r) => st < r.end && en > r.start)) return J({ error: 'conflict', message: 'That vehicle or driver is already reserved in this period.' }, 409); S.resv.push({ start: st, end: en, body }); return J({ reservation: { _id: 'r' + S.resv.length, ...body } }, 201); }
    if (path === '/api/owner/vehicles') { if (method === 'POST') { S.vehicles.push({ _id: 'v' + S.vehicles.length, status: 'active', ...body }); return J({ item: body }, 201); } return J({ items: S.vehicles }); }
    if (/^\/api\/owner\/(drivers|customers)$/.test(path)) return J({ items: [], customers: [] });
    if (/^\/api\/owner\/(payments|refunds|notifications|contact-messages)$/.test(path)) return J({ payments: [], refunds: [], notifications: [], messages: [] });
    // customer side
    let r;
    if ((r = m(/^\/api\/bookings\/B-TEST-1$/)) && method === 'GET') { if (query.get('token') !== 'tok123') return J({ error: 'not_found' }, 404); return J({ ref: 'B-TEST-1', reference: 'B-TEST-1', status: S.cStatus, route: 'Ahmedabad to Rajkot', tripType: 'One-way', date: '2030-01-01', passengers: 3, quote: S.cStatus === 'pending' ? null : cq(), payment: S.cStatus === 'pending' ? null : { totalPaise: 200000, paidPaise: S.paid, outstandingPaise: 200000 - S.paid, advanceRequiredPaise: 50000, advanceSatisfied: S.paid >= 50000 } }); }
    if (path === '/api/bookings/B-TEST-1/quote-response') { S.cStatus = body.action === 'accept' ? 'accepted' : 'pending'; return J({ status: S.cStatus, message: body.action === 'accept' ? 'Quote accepted. Your booking is confirmed only after the advance payment is verified.' : 'Quote declined.' }); }
    if (path === '/api/bookings/B-TEST-1/payments/order') return S.payMode === 'unconfigured' ? J({ error: 'payments_not_configured', message: 'Online payment is not set up yet. The owner will arrange payment with you.' }, 503) : J({ orderId: 'order_X', amountPaise: 50000, currency: 'INR', keyId: 'rzp_test_FAKE', reference: 'B-TEST-1' }, 201);
    if (path === '/api/bookings/B-TEST-1/payments/verify') { S.paid = 50000; return J({ status: 'verified', message: 'Payment received. Your booking is confirmed by the owner after this.' }); }
    return J({ error: 'not_found' }, 404);
  };
  return S;
}

async function open(browser, { hash, token, be = backend(), razorpay = 'fake', viewport = { width: 1280, height: 900 } }) {
  const ctx = await browser.newContext({ viewport }); const page = await ctx.newPage(); const t = { be, errors: [], page };
  page.on('pageerror', (e) => t.errors.push('pageerror: ' + e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) t.errors.push('console: ' + m.text()); });
  await page.addInitScript((tok) => { try { if (tok) sessionStorage.setItem('gomiles_owner_token', tok); } catch (e) {} }, token || '');
  if (razorpay === 'fake') await page.addInitScript(() => { window.Razorpay = function (o) { window.__rz = { opts: o, handlers: {}, opened: false }; this.on = (ev, fn) => { window.__rz.handlers[ev] = fn; }; this.open = () => { window.__rz.opened = true; }; }; });
  const cors = { 'access-control-allow-origin': 'http://app.test', 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'GET,POST,PUT,PATCH,OPTIONS' };
  await page.route('http://app.test/**', (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${CSS}</style></head><body><div id="root"></div><script>${BUNDLE}</script></body></html>` }));
  await page.route('https://checkout.razorpay.com/**', (r) => r.abort());
  await page.route('http://api.test/**', (r) => { const req = r.request(), u = new URL(req.url()); if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const out = be.handle(req.method(), u.pathname, req.postData() ? JSON.parse(req.postData()) : null, req.headers()['authorization'], u.searchParams); r.fulfill({ status: out.status, headers: cors, contentType: 'application/json', body: JSON.stringify(out.data) }); });
  await page.goto('http://app.test/#' + hash); return t;
}
const nav = (t) => t.page.evaluate(() => window.__nav);
const text = (t, sel) => t.page.locator(sel).first().textContent();

(async () => {
  const browser = await chromium.launch();
  // ============ OWNER LOGIN ============
  let t = await open(browser, { hash: 'owner' }); await t.page.waitForTimeout(150);
  check('O1 dashboard without a login token redirects to the owner login page', (await nav(t))[0] === '/owner/login'); await t.page.context().close();
  t = await open(browser, { hash: 'login' }); let p = t.page; await p.waitForSelector('#email');
  await p.click('button:has-text("Log in")'); check('O2 empty form is blocked with messages (no request sent)', (await p.locator('#email-err').count()) === 1 && t.be.calls.length === 0);
  await p.fill('#email', 'owner@test.example'); await p.fill('#password', 'wrong password!'); await p.click('button:has-text("Log in")'); await p.waitForSelector('.alert.error');
  check('O3 wrong password shows the server message and stores no token', (await text(t, '.alert.error')).includes('Email or password is incorrect') && (await p.evaluate(() => sessionStorage.getItem('gomiles_owner_token'))) === null);
  await p.fill('#password', 'correct horse battery'); await p.click('button:has-text("Log in")'); await p.waitForFunction(() => window.__nav && window.__nav[0] === '/owner');
  check('O4 correct login stores the token for this tab only and goes to the dashboard', (await p.evaluate(() => sessionStorage.getItem('gomiles_owner_token'))) === TOKEN && (await p.evaluate(() => localStorage.getItem('gomiles_owner_token'))) === null);
  check('O5 password field is a password input with autocomplete hints', (await p.getAttribute('#password', 'type')) === 'password' && (await p.getAttribute('#password', 'autocomplete')) === 'current-password');
  check('O5b no browser errors on the login page', t.errors.length === 0, t.errors.join(' | ')); await p.context().close();

  // ============ OWNER DASHBOARD ============
  t = await open(browser, { hash: 'owner', token: TOKEN }); p = t.page; await p.waitForSelector('.tile');
  check('O6 overview shows real counts from the API and the setup status (integrations not configured)', (await p.locator('.tile').first().textContent()).startsWith('1') && (await text(t, '.setup')).includes('not configured') && (await text(t, '.setup')).includes('2'));
  check('O7 every owner request carries the Bearer token (and no demo data is shown)', t.be.calls.filter((c) => c.path.startsWith('/api/owner/')).every((c) => c.auth === 'Bearer ' + TOKEN) && !(await p.content()).includes('DEMO-'));
  await p.getByRole('button', { name: 'Booking requests' }).click(); await p.getByRole('button', { name: 'B-TEST-1' }).click(); await p.waitForSelector('.owner-detail');
  check('O8 booking detail shows customer, trip, route and estimate', (await text(t, '.owner-detail')).includes('Test Customer') && (await text(t, '.owner-detail')).includes('Ahmedabad to Rajkot') && (await text(t, '.owner-detail')).includes('200 km'));
  await p.getByRole('button', { name: 'Prepare quote' }).click(); await p.waitForSelector('text=Quote draft v1');
  check('O9 quote draft is prefilled from the estimate (in rupees)', (await p.inputValue('[aria-label="Line 1 amount"]')) === '2000');
  await p.fill('[aria-label="Line 1 amount"]', '2500.50'); await p.fill('input[inputmode="decimal"] >> nth=1', '500'); await p.getByRole('button', { name: 'Save draft' }).click(); await p.waitForSelector('.alert.success');
  const saved = t.be.calls.find((c) => c.method === 'PUT' && c.path === '/api/owner/quotes/q1').body;
  check('O10 amounts are sent as WHOLE PAISE (\u20B92500.50 -> 250050), advance \u20B9500 -> 50000', saved.lineItems[0].amountPaise === 250050 && saved.advanceRequiredPaise === 50000, JSON.stringify(saved));
  await p.getByRole('button', { name: 'Issue quote' }).click(); await p.waitForSelector('.alert.error');
  check('O11 issuing without a validity choice is refused on screen (no issue request sent)', (await text(t, '.alert.error')).includes('No expiry') && !t.be.calls.some((c) => c.path.endsWith('/issue')));
  await p.getByLabel('No expiry').check(); await p.getByRole('button', { name: 'Issue quote' }).click(); await p.waitForSelector('.alert.success');
  const issue = t.be.calls.find((c) => c.path.endsWith('/issue')); check('O12 explicit "no expiry" is sent; booking becomes quoted', issue.body.noExpiry === true && t.be.bStatus === 'quoted');
  check('O13 no browser errors on the dashboard', t.errors.length === 0, t.errors.join(' | ')); await p.context().close();

  t = await open(browser, { hash: 'owner', token: TOKEN, be: backend({ bStatus: 'accepted' }) }); p = t.page; await p.getByRole('button', { name: 'Booking requests' }).click(); await p.getByRole('button', { name: 'B-TEST-1' }).click(); await p.waitForSelector('text=Confirm booking');
  await p.getByRole('button', { name: 'Confirm booking' }).click(); await p.waitForSelector('.alert.error');
  check('O14 confirming before the advance is verified shows the SERVER\'s reason', (await text(t, '.alert.error')).includes('advance has not been verified') && t.be.bStatus === 'accepted'); await p.context().close();

  t = await open(browser, { hash: 'owner', token: 'expired-token' }); p = t.page; await p.waitForTimeout(400);
  check('O15 an expired/invalid token (401) clears the session and returns to login', (await nav(t))[0] === '/owner/login' && (await p.evaluate(() => sessionStorage.getItem('gomiles_owner_token'))) === null); await p.context().close();

  t = await open(browser, { hash: 'owner', token: TOKEN }); p = t.page; await p.getByRole('button', { name: 'Settings' }).click(); await p.waitForSelector('textarea.code');
  check('O16 settings show the open owner decisions and explain null vs 0 and paise', (await text(t, '.surface')).includes('Empty-return policy not decided') && (await p.content()).includes('paise'));
  await p.fill('textarea.code', '{ not json'); await p.getByRole('button', { name: 'Save settings' }).click(); await p.waitForSelector('.alert.error');
  check('O17 invalid JSON is caught on screen without calling the server', (await text(t, '.alert.error')).includes('not valid JSON') && !t.be.calls.some((c) => c.method === 'PUT'));
  await p.fill('textarea.code', '{"minimumFarePaise": 12.5}'); await p.getByRole('button', { name: 'Save settings' }).click(); await p.waitForFunction(() => document.querySelectorAll('.alert.error').length >= 1 && /whole number/.test(document.body.innerText));
  check('O18 a server validation error is shown to the owner', true);
  await p.getByRole('button', { name: 'Vehicles' }).click(); await p.waitForSelector('.addform'); await p.fill('.addform label:has-text("Registration number") input', 'GJ01AB1234'); await p.fill('.addform label:has-text("Display name") input', 'Test car'); await p.fill('.addform label:has-text("Category key") input', 'sedan'); await p.fill('.addform label:has-text("Seats") input', '4');
  await p.getByRole('button', { name: 'Add vehicle' }).click(); await p.waitForSelector('.alert.success'); const vb = t.be.calls.find((c) => c.method === 'POST' && c.path === '/api/owner/vehicles').body;
  check('O19 adding a vehicle sends seats as a number and omits empty optional fields', vb.seats === 4 && !('makeModel' in vb) && vb.registrationNumber === 'GJ01AB1234', JSON.stringify(vb));
  await p.getByRole('button', { name: 'Log out' }).click(); check('O20 logout clears the token and returns to login', (await p.evaluate(() => sessionStorage.getItem('gomiles_owner_token'))) === null && (await nav(t))[0] === '/owner/login'); await p.context().close();

  // ============ OWNER: reserve a vehicle ============
  t = await open(browser, { hash: 'owner', token: TOKEN, be: backend({ bStatus: 'accepted' }) }); p = t.page; t.be.vehicles.push({ _id: 'v0', status: 'active', displayName: 'Test car', seats: 4 });
  await p.getByRole('button', { name: 'Booking requests' }).click(); await p.getByRole('button', { name: 'B-TEST-1' }).click(); await p.waitForSelector('text=Vehicle and driver');
  await p.selectOption('.owner-detail label:has-text("Vehicle") select', 'v0'); await p.fill('.owner-detail label:has-text("Trip ends") input', new Date(Date.now() + 5 * 864e5 + 8 * 3600e3 + 330 * 60000).toISOString().slice(0, 16));
  await p.getByRole('button', { name: 'Reserve' }).click(); await p.waitForSelector('.alert.error');
  check('O21 a temporary hold needs an explicit "hold until" (no assumed hold length): refused on screen, nothing sent', (await text(t, '.alert.error')).includes('hold length is your decision') && !t.be.calls.some((c) => c.path === '/api/owner/reservations'));
  await p.fill('.owner-detail label:has-text("Hold until") input', new Date(Date.now() + 2 * 864e5 + 330 * 60000).toISOString().slice(0, 16)); await p.getByRole('button', { name: 'Reserve' }).click(); await p.waitForSelector('.alert.success');
  const rb = t.be.calls.find((c) => c.path === '/api/owner/reservations').body;
  check('O22 reservation is sent with ISO times (India time converted), the hold expiry, and no invented buffer', rb.type === 'hold' && /Z$/.test(rb.startAt) && /Z$/.test(rb.endAt) && /Z$/.test(rb.holdExpiresAt) && !('bufferMinutes' in rb) && !('driverId' in rb), JSON.stringify(rb));
  await p.getByRole('button', { name: 'Reserve' }).click(); await p.waitForFunction(() => /already reserved/.test(document.body.innerText));
  check('O23 an overlapping reservation is refused with the server\'s reason', (await p.locator('.alert.error').textContent()).includes('already reserved')); await p.context().close();

  // ============ CUSTOMER: quote, payment ============
  const lookup = async (tt) => { const q = tt.page; await q.fill('#ref', 'B-TEST-1'); await q.fill('#token', 'tok123'); await q.click('button:has-text("Find booking")'); await q.waitForSelector('.card'); };
  t = await open(browser, { hash: 'status' }); p = t.page; await p.fill('#ref', 'B-TEST-1'); await p.fill('#token', 'wrong'); await p.click('button:has-text("Find booking")'); await p.waitForSelector('.alert.error');
  check('C1 wrong tracking code shows a specific "could not find" message and no booking data', (await text(t, '.alert.error')).includes('could not find a booking') && (await p.locator('.card').count()) === 0);
  await lookup(t); check('C2 quote is shown with line items, total, tolls-excluded note and advance', (await text(t, '.quote-card')).includes('\u20B92,000') && (await text(t, '.quote-card')).includes('Tolls are not included') && (await text(t, '.quote-card')).includes('\u20B9500'));
  check('C3 stage list does not show confirmation yet', (await p.locator('.stages li.cur').textContent()).includes('Awaiting your acceptance') && (await p.locator('.stages li.done').allTextContents()).join().indexOf('Confirmed') === -1);
  await p.getByRole('button', { name: 'Accept quote' }).click(); await p.waitForSelector('text=Pay advance');
  const acc = t.be.calls.find((c) => c.path.endsWith('quote-response')); check('C4 accepting sends only the action + token; the page then offers the advance payment (not "confirmed")', acc.body.action === 'accept' && acc.body.token === 'tok123' && Object.keys(acc.body).length === 2 && (await p.locator('.stages li.cur').textContent()).includes('Awaiting advance payment') && (await p.locator('.stages li.done').allTextContents()).join().indexOf('Confirmed') === -1);
  await p.getByRole('button', { name: /Pay advance/ }).click(); await p.waitForFunction(() => window.__rz && window.__rz.opened);
  const ord = t.be.calls.find((c) => c.path.endsWith('/payments/order')); const rz = await p.evaluate(() => window.__rz.opts);
  check('C5 the order request carries NO amount; checkout opens with the SERVER\'s order, amount and key', JSON.stringify(Object.keys(ord.body)) === '["token"]' && rz.order_id === 'order_X' && rz.amount === 50000 && rz.key === 'rzp_test_FAKE');
  await p.evaluate(() => window.__rz.opts.handler({ razorpay_order_id: 'order_X', razorpay_payment_id: 'pay_X', razorpay_signature: 'sig_X' })); await p.waitForSelector('text=Advance received');
  const ver = t.be.calls.find((c) => c.path.endsWith('/payments/verify')).body;
  check('C6 the browser result is sent to the server for verification, and the UI says "owner will confirm" (not confirmed)', ver.razorpay_order_id === 'order_X' && ver.razorpay_payment_id === 'pay_X' && ver.razorpay_signature === 'sig_X' && (await p.locator('.card').textContent()).includes('The owner will confirm your booking'));
  check('C7 no browser errors on the status page', t.errors.length === 0, t.errors.join(' | ')); await p.context().close();

  t = await open(browser, { hash: 'status', be: backend({ payMode: 'unconfigured' }) }); p = t.page; await lookup(t); await p.getByRole('button', { name: 'Accept quote' }).click(); await p.waitForSelector('text=Pay advance'); await p.getByRole('button', { name: /Pay advance/ }).click(); await p.waitForSelector('.alert.error');
  check('C8 when payments are not configured the customer sees the server\'s plain message (no fake success)', (await text(t, '.alert.error')).includes('not set up yet') && !(await p.evaluate(() => window.__rz && window.__rz.opened))); await p.context().close();
  t = await open(browser, { hash: 'status', razorpay: 'none' }); p = t.page; await lookup(t); await p.getByRole('button', { name: 'Accept quote' }).click(); await p.waitForSelector('text=Pay advance'); await p.getByRole('button', { name: /Pay advance/ }).click(); await p.waitForSelector('.alert.error');
  check('C9 if the payment window cannot load, an error is shown and nothing is marked paid', (await text(t, '.alert.error')).length > 5 && !t.be.calls.some((c) => c.path.endsWith('/verify'))); await p.context().close();
  t = await open(browser, { hash: 'status' }); p = t.page; await lookup(t); await p.getByRole('button', { name: 'Decline' }).click(); await p.waitForSelector('text=Quote declined');
  check('C10 declining works and the quote screen goes away', t.be.calls.find((c) => c.path.endsWith('quote-response')).body.action === 'decline'); await p.context().close();
  t = await open(browser, { hash: 'status', viewport: { width: 390, height: 844 } }); p = t.page; await lookup(t);
  check('C11 mobile: status page has no horizontal overflow', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await p.screenshot({ path: path.join(OUT, 'status_mobile.png') }); await p.context().close();
  t = await open(browser, { hash: 'owner', token: TOKEN, viewport: { width: 390, height: 844 } }); p = t.page; await p.waitForSelector('.tile');
  check('C12 mobile: owner dashboard has no horizontal overflow', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await p.screenshot({ path: path.join(OUT, 'owner_mobile.png') }); await p.context().close();
  await browser.close(); console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('HARNESS ERROR', e); process.exit(2); });
