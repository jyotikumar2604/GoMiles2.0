import { useState } from 'react';
import { Search } from 'lucide-react';
import StatusBadge from '../components/StatusBadge.jsx';
import Modal from '../components/Modal.jsx';
import { Alert, EmptyState } from '../components/UI.jsx';
import useLoad from '../hooks/useLoad.js';
import { api, errText, inr } from '../services/ownerApi.js';

const when = (d) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '\u2014');
const istDay = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export const COUNTS = [['pending', 'Requests to review'], ['quoted', 'Quotes awaiting reply'], ['accepted', 'Accepted, awaiting payment'], ['confirmed', 'Confirmed'], ['active', 'In progress'], ['completed', 'Completed'], ['cancelled', 'Cancelled']];
export const VIEW_FOR = { pending: 'requests', completed: 'requests', cancelled: 'requests', quoted: 'quotes', accepted: 'quotes', confirmed: 'trips', active: 'trips' };

// Shared wrapper: loading, error with retry, or the content.
function Async({ L, children }) {
  if (L.state === 'loading' && !L.data) return <div className="skel-block" role="status" aria-busy="true">Loading&hellip;</div>;
  if (L.state === 'error') return <Alert tone="error" title="Could not load">{L.error} <button className="link" onClick={L.reload}>Try again</button></Alert>;
  return children;
}

export function Overview({ go }) {
  const L = useLoad(async () => {
    const [b, s, sys] = await Promise.all([api.bookings(), api.settings(), api.system()]);
    if (!b.ok) return b;
    return { ok: true, data: { bookings: b.data.bookings, unresolved: s.ok ? s.data.unresolved : null, system: sys.ok ? sys.data : null } };
  }, []);
  return (
    <Async L={L}>{L.data && (<>
      <div className="tiles">{COUNTS.map(([k, label]) => (
        <button key={k} className="tile" onClick={() => go(VIEW_FOR[k])}><span className="tile-n">{L.data.bookings.filter((b) => b.status === k).length}</span><span>{label}</span></button>))}</div>
      <div className="surface setup">
        <h2 className="h-sm">Setup status</h2>
        <ul className="plain-list">
          <li>Owner decisions still open: <strong>{L.data.unresolved ? L.data.unresolved.length : 'unknown'}</strong> <button className="link" onClick={() => go('settings')}>Review in Settings</button></li>
          {L.data.system && <>
            <li>Geoapify route calculation: {L.data.system.geoapifyRoutes ? 'configured' : <strong>not configured</strong>}</li>
            <li>Razorpay payments: {L.data.system.razorpayOrders ? 'configured' : <strong>not configured</strong>}; webhook secret: {L.data.system.razorpayWebhook ? 'set' : <strong>not set</strong>}</li>
            <li>Notifications: {L.data.system.notifications.provider === 'none' ? <strong>no channel chosen (messages are recorded, not sent)</strong> : L.data.system.notifications.provider}; owner email {L.data.system.notifications.ownerEmailSet ? 'set' : <strong>not set</strong>}</li></>}
        </ul>
      </div></>)}</Async>
  );
}

export function BookingsView({ preset, onOpen }) {
  const [status, setStatus] = useState('all'), [q, setQ] = useState(''), [qIn, setQIn] = useState('');
  const L = useLoad(() => api.bookings({ status: status === 'all' ? '' : status, q }), [status, q]);
  const rows = (L.data?.bookings || []).filter((b) => !preset || preset.includes(b.status));
  const options = preset || COUNTS.map(([k]) => k).concat(['needs_info', 'rejected', 'expired']);
  return (<>
    <form className="filters" onSubmit={(e) => { e.preventDefault(); setQ(qIn.trim()); }}>
      <label className="search"><Search size={18} aria-hidden="true" /><span className="sr">Search bookings</span><input value={qIn} onChange={(e) => setQIn(e.target.value)} placeholder="Search reference, customer or mobile" /></label>
      <label>Status <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="all">All</option>{options.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</select></label>
      <button className="btn btn-secondary btn-sm">Search</button>
    </form>
    <Async L={L}>{rows.length === 0 ? <EmptyState title="No bookings match">New requests appear here when customers submit them.</EmptyState> : (
      <div className="tbl-wrap"><table className="tbl">
        <thead><tr><th>Reference</th><th>Customer</th><th>Route</th><th>Departure</th><th>Status</th></tr></thead>
        <tbody>{rows.map((b) => (
          <tr key={b.id}><td><button className="link" onClick={() => onOpen(b.id)}>{b.reference}</button></td><td>{b.customer}<br /><span className="muted">{b.mobile}</span></td>
            <td>{b.route}{b.manualReviewReasons?.length > 0 && <span className="tag">manual review</span>}</td><td>{when(b.departureAt)}</td><td><StatusBadge status={b.status} /></td></tr>))}</tbody></table></div>)}</Async>
  </>);
}

export function CalendarView({ onOpen }) {
  const [off, setOff] = useState(0);
  const L = useLoad(() => api.bookings(), []);
  const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() + off * 14);
  const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(start); d.setDate(d.getDate() + i); return d; });
  const key = (d) => d.toLocaleDateString('en-CA');
  const live = (L.data?.bookings || []).filter((b) => !['cancelled', 'rejected', 'expired'].includes(b.status));
  return (<Async L={L}><div className="cal">
    <div className="cal-h"><button className="btn btn-secondary btn-sm" onClick={() => setOff(off - 1)}>Previous 2 weeks</button>
      <strong>{days[0].toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} to {days[13].toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</strong>
      <button className="btn btn-secondary btn-sm" onClick={() => setOff(off + 1)}>Next 2 weeks</button></div>
    <p className="muted">Bookings by departure date (India time). Vehicle and driver assignment is shown inside each booking.</p>
    <div className="cal-grid" role="grid">{days.map((d) => (
      <div key={key(d)} className="cal-day" role="gridcell"><span className="cal-n">{d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' })}</span>
        {live.filter((b) => istDay(b.departureAt) === key(d)).map((b) => <button key={b.id} className={'chip s-' + b.status} onClick={() => onOpen(b.id)}>{b.reference}: {b.route.split(' to ')[0]}</button>)}</div>))}</div></div></Async>);
}

export function CustomersView({ onOpen }) {
  const [q, setQ] = useState(''), [qIn, setQIn] = useState(''), [sel, setSel] = useState(null);
  const L = useLoad(() => api.customers(q), [q]);
  const D = useLoad(() => (sel ? api.customer(sel) : Promise.resolve({ ok: true, data: null })), [sel]);
  return (<>
    <form className="filters" onSubmit={(e) => { e.preventDefault(); setQ(qIn.trim()); }}>
      <label className="search"><Search size={18} aria-hidden="true" /><span className="sr">Search customers</span><input value={qIn} onChange={(e) => setQIn(e.target.value)} placeholder="Search name, mobile or email" /></label><button className="btn btn-secondary btn-sm">Search</button></form>
    <Async L={L}>{(L.data?.customers || []).length === 0 ? <EmptyState title="No customers yet">Customers appear when they send a trip request.</EmptyState> : (
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Name</th><th>Mobile</th><th>Email</th><th>Since</th></tr></thead>
        <tbody>{L.data.customers.map((c) => <tr key={c._id}><td><button className="link" onClick={() => setSel(c._id)}>{c.name}</button></td><td>{c.mobile}</td><td>{c.email || '\u2014'}</td><td>{when(c.createdAt)}</td></tr>)}</tbody></table></div>)}</Async>
    {sel && <Modal title="Customer" onClose={() => setSel(null)}>{D.data ? (<><p><strong>{D.data.customer.name}</strong> &middot; {D.data.customer.mobile}</p>
      <table className="tbl small"><tbody>{D.data.bookings.map((b) => <tr key={b.id}><td><button className="link" onClick={() => { setSel(null); onOpen(b.id); }}>{b.reference}</button></td><td>{b.route}</td><td><StatusBadge status={b.status} /></td></tr>)}</tbody></table></>) : <p role="status">Loading&hellip;</p>}</Modal>}
  </>);
}

const CFG = {
  vehicles: { title: 'vehicle', load: () => api.vehicles(), add: (b) => api.addVehicle(b), patch: (id, b) => api.patchVehicle(id, b), statuses: ['active', 'maintenance', 'retired'],
    fields: [['registrationNumber', 'Registration number'], ['displayName', 'Display name'], ['categoryKey', 'Category key (e.g. sedan)'], ['seats', 'Seats', 'number'], ['makeModel', 'Make / model (optional)']], cols: [['displayName', 'Vehicle'], ['registrationNumber', 'Registration'], ['categoryKey', 'Category'], ['seats', 'Seats']] },
  drivers: { title: 'driver', load: () => api.drivers(), add: (b) => api.addDriver(b), patch: (id, b) => api.patchDriver(id, b), statuses: ['active', 'on_leave', 'inactive'],
    fields: [['name', 'Name'], ['mobile', 'Mobile (optional)'], ['licenceNumber', 'Licence number (optional)'], ['licenceExpiry', 'Licence expiry (optional)', 'date']], cols: [['name', 'Driver'], ['mobile', 'Mobile']] },
};
export function FleetView({ kind }) {
  const c = CFG[kind]; const L = useLoad(c.load, [kind]); const [v, setV] = useState({}); const [msg, setMsg] = useState(null);
  const submit = async (e) => {
    e.preventDefault(); setMsg(null);
    const body = Object.fromEntries(c.fields.map(([k,, t]) => [k, v[k]]).filter(([, x]) => x !== undefined && x !== '').map(([k, x]) => [k, c.fields.find((f) => f[0] === k)[2] === 'number' ? Number(x) : x]));
    const r = await c.add(body); if (r.ok) { setV({}); setMsg({ tone: 'success', text: `${c.title} added.` }); L.reload(); } else setMsg({ tone: 'error', text: errText(r) });
  };
  const patch = async (id, b) => { const r = await c.patch(id, b); setMsg(r.ok ? null : { tone: 'error', text: errText(r) }); L.reload(); };
  return (<>
    {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
    <Async L={L}>{(L.data?.items || []).length === 0 ? <EmptyState title={`No ${c.title}s yet`}>Add your first {c.title} below. Nothing is shown to customers until it is real.</EmptyState> : (
      <div className="tbl-wrap"><table className="tbl"><thead><tr>{c.cols.map(([, l]) => <th key={l}>{l}</th>)}{kind === 'drivers' && <th>Licence verified</th>}<th>Status</th></tr></thead>
        <tbody>{L.data.items.map((it) => (
          <tr key={it._id}>{c.cols.map(([k]) => <td key={k}>{it[k] ?? '\u2014'}</td>)}
            {kind === 'drivers' && <td><input type="checkbox" aria-label={`Licence verified for ${it.name}`} checked={!!it.licenceVerified} onChange={(e) => patch(it._id, { licenceVerified: e.target.checked })} /></td>}
            <td><select aria-label="Status" value={it.status} onChange={(e) => patch(it._id, { status: e.target.value })}>{c.statuses.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</select></td></tr>))}</tbody></table></div>)}</Async>
    <form className="surface row addform" onSubmit={submit}><h2 className="h-sm" style={{ width: '100%' }}>Add a {c.title}</h2>
      {c.fields.map(([k, label, type]) => <label className="mini" key={k}>{label}<input type={type || 'text'} value={v[k] || ''} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></label>)}
      <button className="btn btn-primary btn-sm">Add {c.title}</button></form>
  </>);
}

export function PaymentsView({ onOpen }) {
  const L = useLoad(() => api.payments(), []);
  return (<Async L={L}>{(L.data?.payments || []).length === 0 ? <EmptyState title="No payments recorded">Verified payments and offline receipts appear here.</EmptyState> : (
    <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Date</th><th>Booking</th><th>Type</th><th>Amount</th><th>Status</th><th /></tr></thead>
      <tbody>{L.data.payments.map((p) => <tr key={p._id}><td>{when(p.verifiedAt || p.createdAt)}</td><td>{p.reference || '\u2014'}</td><td>{p.purpose}{p.method ? ` (${p.method})` : ''}</td><td>{inr(p.amountPaise)}</td>
        <td>{p.status}{p.flags?.length > 0 && <span className="tag">{p.flags.join(', ')}</span>}</td><td><button className="link" onClick={() => onOpen(p.bookingId)}>Open</button></td></tr>)}</tbody></table></div>)}</Async>);
}
export function RefundsView({ onOpen }) {
  const L = useLoad(() => api.refunds(), []);
  return (<Async L={L}>{(L.data?.refunds || []).length === 0 ? <EmptyState title="No refunds">Refunds are approved and processed from inside a booking. Cancelling never refunds automatically.</EmptyState> : (
    <div className="tbl-wrap"><table className="tbl"><thead><tr><th>Date</th><th>Booking</th><th>Amount</th><th>Status</th><th /></tr></thead>
      <tbody>{L.data.refunds.map((r) => <tr key={r._id}><td>{when(r.createdAt)}</td><td>{r.reference || '\u2014'}</td><td>{inr(r.approvedAmountPaise ?? r.requestedAmountPaise)}</td><td>{r.status}{r.failureReason ? ` (${r.failureReason})` : ''}</td><td><button className="link" onClick={() => onOpen(r.bookingId)}>Open to act</button></td></tr>)}</tbody></table></div>)}</Async>);
}

export function ReportsView() {
  const L = useLoad(async () => { const [b, p] = await Promise.all([api.bookings(), api.payments()]); if (!b.ok) return b; if (!p.ok) return p; return { ok: true, data: { b: b.data.bookings, p: p.data.payments } }; }, []);
  return (<Async L={L}>{L.data && (() => {
    const paid = L.data.p.filter((x) => ['verified', 'partially_refunded', 'refunded'].includes(x.status)).reduce((t, x) => t + x.amountPaise, 0);
    return (<><p className="muted">Simple totals from your real records (latest 100 bookings and 200 payments). Detailed reports are not built yet.</p>
      <div className="tiles">{COUNTS.map(([k, label]) => <div key={k} className="tile"><span className="tile-n">{L.data.b.filter((b) => b.status === k).length}</span><span>{label}</span></div>)}
        <div className="tile"><span className="tile-n">{inr(paid)}</span><span>Verified payments received (before refunds)</span></div></div></>);
  })()}</Async>);
}

export function NotificationsView() {
  const L = useLoad(async () => { const [n, m] = await Promise.all([api.notifications(), api.messages()]); if (!n.ok) return n; return { ok: true, data: { n: n.data.notifications, m: m.ok ? m.data.messages : [] } }; }, []);
  const [msg, setMsg] = useState(null);
  const retry = async () => { const r = await api.retryNotifications(); setMsg(r.ok ? { tone: 'success', text: `Retried ${r.data.retried}, sent ${r.data.sent}.` } : { tone: 'error', text: errText(r) }); L.reload(); };
  return (<Async L={L}>{L.data && (<>
    {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
    <div className="row"><button className="btn btn-secondary btn-sm" onClick={retry}>Retry failed messages</button></div>
    <h2 className="h-sm">Messages sent by the system</h2>
    {L.data.n.length === 0 ? <EmptyState title="Nothing yet">Messages for requests, quotes and payments are recorded here. Status "skipped" means no channel is configured.</EmptyState> : (
      <div className="tbl-wrap"><table className="tbl"><thead><tr><th>When</th><th>Event</th><th>To</th><th>Status</th></tr></thead>
        <tbody>{L.data.n.map((n) => <tr key={n._id}><td>{when(n.createdAt)}</td><td>{n.event.replace(/_/g, ' ')}{n.bookingReference ? ` \u00B7 ${n.bookingReference}` : ''}</td><td>{n.audience}</td><td>{n.status}{n.lastError ? <span className="muted"> ({n.lastError})</span> : null}</td></tr>)}</tbody></table></div>)}
    <h2 className="h-sm">Website contact messages</h2>
    {L.data.m.length === 0 ? <p className="muted">No messages yet.</p> : <div className="tbl-wrap"><table className="tbl"><tbody>{L.data.m.map((m) => <tr key={m._id}><td>{when(m.createdAt)}</td><td>{m.name}<br /><span className="muted">{m.email}</span></td><td>{m.message}</td></tr>)}</tbody></table></div>}</>)}</Async>);
}

const SYSTEM_KEYS = ['_id', '__v', 'key', 'version', 'updatedBy', 'createdAt', 'updatedAt'];
export function SettingsView() {
  const L = useLoad(() => api.settings(), []);
  const [text, setText] = useState(null), [msg, setMsg] = useState(null);
  const current = L.data?.settings ? JSON.stringify(Object.fromEntries(Object.entries(L.data.settings).filter(([k]) => !SYSTEM_KEYS.includes(k))), null, 2) : '{\n  "vehicleCategories": []\n}';
  const save = async () => {
    let body; try { body = JSON.parse(text ?? current); } catch { setMsg({ tone: 'error', text: 'That is not valid JSON. Check the commas and quotes.' }); return; }
    const r = await api.saveSettings(body); setMsg(r.ok ? { tone: 'success', text: 'Settings saved.' } : { tone: 'error', text: errText(r) }); if (r.ok) { setText(null); L.reload(); }
  };
  return (<Async L={L}><>
    <Alert title="How to read this">Money is in <strong>paise</strong> (\u20B91 = 100). <code>null</code> means "the owner has not decided" and the system will ask for owner review; <code>0</code> means "decided: no charge". Customer fare estimates use fixed approved rates set in the backend (Sedan \u20B915, SUV \u20B918, Larger group \u20B920, any other category \u20B925 per km), so a rate entered here does not change them. Use this page for limits, seat counts and quote validity; you can add any extra charge when you write a quote.</Alert>
    {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
    <div className="surface"><h2 className="h-sm">Open owner decisions ({L.data?.unresolved?.length ?? 0})</h2>
      {L.data?.unresolved?.length ? <ul className="plain-list">{L.data.unresolved.map((u) => <li key={u.code}>{u.label}</li>)}</ul> : <p className="muted">None.</p>}</div>
    <label className="mini">Pricing settings (JSON)<textarea className="code" rows="18" spellCheck="false" value={text ?? current} onChange={(e) => setText(e.target.value)} /></label>
    <div className="row"><button className="btn btn-primary btn-sm" onClick={save}>Save settings</button>{text !== null && <button className="btn btn-secondary btn-sm" onClick={() => { setText(null); setMsg(null); }}>Discard changes</button>}</div></></Async>);
}
