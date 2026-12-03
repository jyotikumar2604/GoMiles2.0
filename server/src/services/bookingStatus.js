// Allowed booking status moves. Anything not listed is refused, so a completed trip can never silently become
// 'pending' again and nothing can skip straight to 'confirmed' (which needs an accepted quote AND verified payment).
const TRANSITIONS = {
  pending: ['needs_info', 'rejected', 'quoted', 'cancelled', 'expired'],
  needs_info: ['pending', 'rejected', 'quoted', 'cancelled'],
  quoted: ['accepted', 'pending', 'rejected', 'expired', 'cancelled'], // back to 'pending' = customer declined
  accepted: ['confirmed', 'quoted', 'cancelled', 'expired'],           // back to 'quoted' = owner issued a revised quote
  confirmed: ['active', 'cancelled'],
  active: ['completed', 'cancelled'],
  completed: [], cancelled: [], rejected: [], expired: [],
};
const canTransition = (from, to) => from === to || (TRANSITIONS[from] || []).includes(to);
const isTerminal = (s) => (TRANSITIONS[s] || []).length === 0;
module.exports = { TRANSITIONS, canTransition, isTerminal };
