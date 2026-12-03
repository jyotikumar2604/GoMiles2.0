const React = require('react');
module.exports = { Link: (p) => React.createElement('a', { href: p.to, className: p.className }, p.children), NavLink: (p) => React.createElement('a', { href: p.to }, p.children),
  Navigate: (p) => { window.__nav = [p.to]; return null; },
  useLocation: () => ({ state: window.__routerState || null, pathname: '/', hash: '' }), useNavigate: () => (to, opts) => { window.__nav = [to, opts]; } };
