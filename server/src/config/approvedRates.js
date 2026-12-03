// APPROVED CUSTOMER-FACING RATES. The single place where per-kilometre rates are defined.
// Rates are in integer paise per km (INR). They live only on the server: the browser cannot send or change them.
//   Sedan 15/km | SUV (five-seater category) 18/km | Larger Group 20/km | any other category 25/km
const SEDAN = 1500, SUV = 1800, LARGER_GROUP = 2000, OTHER = 2500;
const APPROVED_RATES_PER_KM_PAISE = Object.freeze({ sedan: SEDAN, suv: SUV, group: LARGER_GROUP });
const OTHER_RATE_PER_KM_PAISE = OTHER;

// Existing categories are matched by their key (and label as a fallback). The shipped keys are sedan, suv and group.
const GROUP_OF = (c) => {
  const text = `${c?.key || ''} ${c?.label || ''}`.toLowerCase();
  const key = String(c?.key || '').toLowerCase();
  if (key === 'sedan' || /\bsedan\b/.test(text)) return 'sedan';
  if (key === 'suv' || /\bsuv\b/.test(text)) return 'suv';
  if (key === 'group' || key === 'larger-group' || key === 'larger_group' || /larger\s*group/.test(text)) return 'group';
  return 'other';
};
const approvedRateFor = (category) => { const g = GROUP_OF(category); return g === 'other' ? OTHER_RATE_PER_KM_PAISE : APPROVED_RATES_PER_KM_PAISE[g]; };

// The categories that already exist in the project (seed data and the booking form fallback). Used only when the owner has not
// configured any category yet, so the customer can still see an estimate. Never added next to categories the owner created.
const DEFAULT_CATEGORIES = Object.freeze([
  { key: 'sedan', label: 'Sedan', seats: null, active: true },
  { key: 'suv', label: 'SUV', seats: null, active: true },
  { key: 'group', label: 'Larger group', seats: null, active: true },
]);
const effectiveCategories = (settings) => {
  const own = (settings?.vehicleCategories || []).filter((c) => c.active !== false);
  return own.length ? own : DEFAULT_CATEGORIES.map((c) => ({ ...c }));
};
module.exports = { APPROVED_RATES_PER_KM_PAISE, OTHER_RATE_PER_KM_PAISE, approvedRateFor, effectiveCategories, DEFAULT_CATEGORIES };
