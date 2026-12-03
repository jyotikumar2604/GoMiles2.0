const React = require('react');
module.exports = new Proxy({}, { get: (_, n) => (n === '__esModule' ? false : (p) => React.createElement('svg', { 'data-icon': String(n), width: (p && p.size) || 20, height: (p && p.size) || 20, 'aria-hidden': 'true' })) });
