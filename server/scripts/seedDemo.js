// DEMO ONLY. Fills the owner's settings (limits, seat counts, review rules) and a few sample vehicles for a showcase.
// Per-kilometre rates are NOT set here: customer fares always use the approved fixed rates in server/src/config/approvedRates.js
// (Sedan 15, SUV 18, Larger Group 20, other categories 25 per km). Every other number below is a SAMPLE to replace in Dashboard > Settings.
//   npm run seed:demo            creates demo settings + vehicles if none exist
//   npm run seed:demo -- --force overwrites the pricing settings with the demo values
// It never creates an owner login: use  npm run create-owner -- --email you@example.com --name "Your Name"
require('dotenv').config();
const mongoose = require('mongoose');
const Settings = require('../src/models/PricingSettings');
const Vehicle = require('../src/models/Vehicle');
const rupees = (n) => Math.round(n * 100); // money is stored as whole paise
const DEMO = {
  maxOneWayKm: 1000, maxDistanceConfirmed: true, distanceLimitAppliesTo: 'perLeg', minDistanceKm: 1, outOfRangeBehaviour: 'manual_review',
  vehicleCategories: [
    { key: 'sedan', label: 'Sedan', seats: 4, active: true },
    { key: 'suv', label: 'SUV', seats: 5, active: true },
    { key: 'group', label: 'Larger group', seats: 12, active: true },
  ],
  emptyReturn: { mode: 'none' }, tax: { mode: 'none' },
  driverAllowanceMode: 'multi_day_only', driverAllowancePerDayPaise: rupees(500), overnightChargePerNightPaise: rupees(300),
  extraStopChargePaise: rupees(200), waitingChargePerHourPaise: rupees(150), minimumFarePaise: rupees(1500),
  manualReview: { multiStop: true, multiDay: true }, quoteValidityHours: 48,
};
const VEHICLES = [
  { registrationNumber: 'GJ00DEMO0001', categoryKey: 'sedan', displayName: 'Demo Sedan', makeModel: 'Sample sedan', seats: 4 },
  { registrationNumber: 'GJ00DEMO0002', categoryKey: 'suv', displayName: 'Demo SUV', makeModel: 'Sample SUV', seats: 5 },
  { registrationNumber: 'GJ00DEMO0003', categoryKey: 'group', displayName: 'Demo Traveller', makeModel: 'Sample van', seats: 12 },
];
(async () => {
  if (!process.env.MONGODB_URI) { console.error('MONGODB_URI is not set (server/.env).'); process.exit(1); }
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
  const force = process.argv.includes('--force');
  const existing = await Settings.findOne({ key: 'default' });
  if (existing && !force) console.log('Pricing settings already exist. Kept as they are (use --force to overwrite with demo values).');
  else if (existing) { Object.assign(existing, DEMO, { version: (existing.version || 1) + 1, updatedBy: 'seed:demo' }); await existing.save(); console.log('Pricing settings overwritten with DEMO values.'); }
  else { await Settings.create({ key: 'default', updatedBy: 'seed:demo', ...DEMO }); console.log('Created DEMO pricing settings.'); }
  for (const v of VEHICLES) { if (!(await Vehicle.findOne({ registrationNumber: v.registrationNumber }))) { await Vehicle.create(v); console.log('Added vehicle ' + v.displayName); } }
  console.log('Done. These are sample rates and vehicles: replace them in the owner dashboard before real use.');
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
