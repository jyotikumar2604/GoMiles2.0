import { useState } from 'react';
import Modal from './Modal.jsx';
import StatusBadge from './StatusBadge.jsx';
import { Alert } from './UI.jsx';
import useLoad from '../hooks/useLoad.js';
import { api, errText, toPaise, inr } from '../services/ownerApi.js';

const Mini = ({ label, children }) => <label className="mini">{label}{children}</label>;
const when = (d) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '\u2014');

// Everything the owner does with ONE booking: review, quote, confirm, run the trip, take payments, refunds, expenses.
// The server enforces every rule (allowed status moves, advance paid before confirming...). This screen only shows its answers.
export default function OwnerBookingDetail({ id, onClose, onChanged }) {
  const { state, data, error, reload } = useLoad(async () => {
    const [b, m] = await Promise.all([api.booking(id), api.money(id)]);
    if (!b.ok) return b; if (!m.ok) return m;
    return { ok: true, data: { ...b.data, money: m.data } };
  }, [id]);
  const [msg, setMsg] = useState(null);        // { tone, text }
  const act = async (fn, okText) => { setMsg(null); const r = await fn(); if (r.reason === 'unauthorized') { window.location.assign('/owner/login'); return r; } setMsg(r.ok ? { tone: 'success', text: okText } : { tone: 'error', text: errText(r) }); if (r.ok) { await reload(); onChanged && onChanged(); } return r; };

  return (
    <Modal wide title={data ? data.booking.reference : 'Booking'} onClose={onClose}>
      {state === 'loading' && !data && <p role="status">Loading&hellip;</p>}
      {state === 'error' && <Alert tone="error" title="Could not load this booking">{error}</Alert>}
      {data && <Body d={data} act={act} msg={msg} id={id} reload={reload} />}
    </Modal>
  );
}

function Body({ d, act, msg, id, reload }) {
  const b = d.booking, m = d.money, s = m.summary;
  const rs = b.routeSnapshot || {}, est = b.estimate;
  const [reason, setReason] = useState(''), [off, setOff] = useState({ amount: '', method: 'cash', note: '', purpose: 'balance_offline' });
  const [exp, setExp] = useState({ type: 'toll', amount: '', paidBy: 'driver', note: '', recoverable: false });
  const [refund, setRefund] = useState({}); const [expenses, setExpenses] = useState(null);
  const loadExpenses = async () => { const r = await api.expenses(id); if (r.ok) setExpenses(r.data.expenses); };
  if (expenses === null && ['confirmed', 'active', 'completed'].includes(b.status)) loadExpenses();
  const quotes = d.quotes || [];

  return (
    <div className="owner-detail">
      <div className="row"><StatusBadge status={b.status} />{b.manualReviewReasons?.map((c) => <span className="tag" key={c}>{c.replace(/_/g, ' ').toLowerCase()}</span>)}</div>
      {msg && <Alert tone={msg.tone === 'success' ? 'success' : 'error'}>{msg.text}</Alert>}
      <dl className="facts plain">
        <div><dt>Customer</dt><dd>{b.contact?.name} &middot; {b.contact?.mobile}{b.contact?.email ? ' \u00B7 ' + b.contact.email : ''}</dd></div>
        <div><dt>Trip</dt><dd>{b.pickup} to {b.destination}{b.stops?.length ? ` via ${b.stops.join(', ')}` : ''} &middot; {b.tripType} &middot; {b.passengers} passenger(s)</dd></div>
        <div><dt>Departure</dt><dd>{when(b.departureAt)}{b.returnAt ? ' \u2192 return ' + when(b.returnAt) : ''} &middot; {b.tripDays} day(s)</dd></div>
        <div><dt>Route</dt><dd>{rs.source === 'unavailable' || !rs.outboundMeters ? <span className="pending">Not calculated (route service unavailable or not set up)</span> : `${Math.round(((rs.outboundMeters || 0) + (rs.returnMeters || 0)) / 100) / 10} km, source: ${rs.source}`}</dd></div>
        <div><dt>Estimate</dt><dd>{est ? `${est.status}${est.status === 'complete' ? ' \u00B7 ' + inr(est.totalPaise) : ''}` : 'none'}</dd></div>
        {b.notes && <div><dt>Customer notes</dt><dd>{b.notes}</dd></div>}
      </dl>
      {['pending', 'needs_info', 'quoted'].includes(b.status) && (
        <div className="row"><button className="btn btn-secondary btn-sm" onClick={() => act(() => api.recalcRoute(id), 'Route recalculated.')}>Recalculate route (Geoapify)</button>
          {b.status !== 'quoted' && b.status !== 'needs_info' && <button className="btn btn-secondary btn-sm" onClick={() => act(() => api.setStatus(id, 'needs_info', 'Asked customer for details'), 'Marked as needs info.')}>Needs info</button>}
          <button className="btn btn-secondary btn-sm" onClick={() => act(() => api.setStatus(id, 'rejected', 'Rejected by owner'), 'Request rejected.')}>Reject</button></div>
      )}
      {['pending', 'needs_info', 'quoted', 'accepted'].includes(b.status) && <QuoteEditor key={quotes.map((q) => q.status + q.versionNumber).join()} id={id} quotes={quotes} act={act} hasPaid={s.paidPaise > 0} />}
      {quotes.some((q) => q.status !== 'draft') && (
        <div className="panel-sec"><h3 className="h-sm">Quotes</h3>
          <table className="tbl small"><thead><tr><th>Version</th><th>Status</th><th>Total</th><th>Advance</th><th>Valid until</th></tr></thead>
            <tbody>{quotes.filter((q) => q.status !== 'draft').map((q) => <tr key={q._id}><td>v{q.versionNumber}</td><td>{q.status}</td><td>{inr(q.totalPaise)}</td><td>{inr(q.advanceRequiredPaise)}</td><td>{q.noExpiry ? 'no expiry' : when(q.validUntil)}</td></tr>)}</tbody></table></div>
      )}

      {['accepted', 'confirmed', 'active'].includes(b.status) && <Assign booking={b} reservations={d.reservations || []} act={act} />}

      {b.status === 'accepted' && (
        <div className="panel-sec"><h3 className="h-sm">Confirm booking</h3>
          <p className="muted">Advance required: {inr(s.advanceRequiredPaise)} &middot; verified so far: {inr(s.paidPaise)}. A booking can be confirmed only after the advance is verified.</p>
          <button className="btn btn-primary btn-sm" onClick={() => act(() => api.confirm(id), 'Booking confirmed.')}>Confirm booking</button></div>
      )}
      {b.status === 'confirmed' && <div className="panel-sec"><button className="btn btn-primary btn-sm" onClick={() => act(() => api.trip(id, 'start'), 'Trip started.')}>Start trip</button></div>}
      {b.status === 'active' && <div className="panel-sec"><button className="btn btn-primary btn-sm" onClick={() => act(() => api.trip(id, 'complete'), 'Trip completed.')}>Complete trip</button></div>}

      {s.totalPaise != null && (
        <div className="panel-sec"><h3 className="h-sm">Payments</h3>
          <p className="muted">Total {inr(s.totalPaise)} &middot; paid {inr(s.paidPaise)} &middot; refunded {inr(s.refundedPaise)} &middot; outstanding {inr(s.outstandingPaise)}</p>
          {m.payments.length > 0 && (
            <table className="tbl small"><thead><tr><th>Date</th><th>Type</th><th>Amount</th><th>Status</th><th>Refund</th></tr></thead>
              <tbody>{m.payments.map((p) => (
                <tr key={p._id}><td>{when(p.verifiedAt || p.createdAt)}</td><td>{p.purpose}{p.method ? ` (${p.method})` : ''}{p.flags?.length ? ' \u26A0 ' + p.flags.join(',') : ''}</td><td>{inr(p.amountPaise)}</td><td>{p.status}</td>
                  <td>{['verified', 'partially_refunded'].includes(p.status) && (
                    <span className="row"><input aria-label="Refund amount in rupees" size="6" placeholder="\u20B9" value={refund[p._id] || ''} onChange={(e) => setRefund({ ...refund, [p._id]: e.target.value })} />
                      <button className="btn btn-secondary btn-sm" onClick={() => { const a = toPaise(refund[p._id]); if (!a) return act(async () => ({ ok: false, message: 'Enter a refund amount in rupees.' }), ''); act(() => api.createRefund(p._id, { amountPaise: a, note: 'Owner approved' }), 'Refund approved. Process it below.'); }}>Approve refund</button></span>)}</td></tr>))}</tbody></table>)}
          {m.refunds.length > 0 && (
            <table className="tbl small"><thead><tr><th>Refund</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>{m.refunds.map((r) => (
                <tr key={r._id}><td>{inr(r.approvedAmountPaise ?? r.requestedAmountPaise)}</td><td>{r.status}{r.failureReason ? ` (${r.failureReason})` : ''}</td>
                  <td>{['approved', 'failed'].includes(r.status) && <span className="row">
                    <button className="btn btn-secondary btn-sm" onClick={() => act(() => api.processRefund(r._id), 'Refund sent to the gateway.')}>Process via Razorpay</button>
                    <button className="btn btn-secondary btn-sm" onClick={() => act(() => api.completeRefund(r._id, window.prompt('How and when did you refund it? (required)') || ''), 'Marked as refunded.')}>Mark refunded by hand</button>
                    <button className="btn btn-secondary btn-sm" onClick={() => act(() => api.denyRefund(r._id, 'Denied by owner'), 'Refund denied.')}>Deny</button></span>}</td></tr>))}</tbody></table>)}
          {m.quote?.status === 'accepted' && s.outstandingPaise > 0 && (
            <form className="row" onSubmit={(e) => { e.preventDefault(); const a = toPaise(off.amount); act(() => (a ? api.offlinePayment(id, { amountPaise: a, method: off.method, note: off.note, purpose: off.purpose }) : Promise.resolve({ ok: false, message: 'Enter the amount in rupees.' })), 'Payment recorded.'); }}>
              <Mini label="Record payment received (\u20B9)"><input inputMode="decimal" value={off.amount} onChange={(e) => setOff({ ...off, amount: e.target.value })} /></Mini>
              <Mini label="For"><select value={off.purpose} onChange={(e) => setOff({ ...off, purpose: e.target.value })}><option value="balance_offline">Balance</option><option value="advance">Advance</option></select></Mini>
              <Mini label="Method"><input value={off.method} onChange={(e) => setOff({ ...off, method: e.target.value })} /></Mini>
              <Mini label="Receipt / note (required)"><input value={off.note} onChange={(e) => setOff({ ...off, note: e.target.value })} /></Mini>
              <button className="btn btn-secondary btn-sm">Record</button></form>)}
        </div>
      )}

      {expenses && (
        <div className="panel-sec"><h3 className="h-sm">Trip expenses</h3>
          {expenses.length > 0 && <table className="tbl small"><tbody>{expenses.map((x) => <tr key={x._id}><td>{x.type}</td><td>{inr(x.amountPaise)}</td><td>paid by {x.paidBy}{x.recoverableFromCustomer ? ', recoverable' : ''}</td><td>{x.note}</td></tr>)}</tbody></table>}
          <form className="row" onSubmit={(e) => { e.preventDefault(); const a = toPaise(exp.amount); act(async () => { const r = a ? await api.addExpense(id, { type: exp.type, amountPaise: a, paidBy: exp.paidBy, recoverableFromCustomer: exp.recoverable, note: exp.note }) : { ok: false, message: 'Enter the amount in rupees.' }; if (r.ok) { setExp({ ...exp, amount: '', note: '' }); await loadExpenses(); } return r; }, 'Expense recorded.'); }}>
            <Mini label="Type"><select value={exp.type} onChange={(e) => setExp({ ...exp, type: e.target.value })}>{['toll', 'parking', 'fuel', 'other'].map((t) => <option key={t}>{t}</option>)}</select></Mini>
            <Mini label="Amount (\u20B9)"><input inputMode="decimal" value={exp.amount} onChange={(e) => setExp({ ...exp, amount: e.target.value })} /></Mini>
            <Mini label="Paid by"><select value={exp.paidBy} onChange={(e) => setExp({ ...exp, paidBy: e.target.value })}>{['owner', 'driver', 'customer'].map((t) => <option key={t}>{t}</option>)}</select></Mini>
            <Mini label="Note"><input value={exp.note} onChange={(e) => setExp({ ...exp, note: e.target.value })} /></Mini>
            <button className="btn btn-secondary btn-sm">Add expense</button></form></div>
      )}

      {!['completed', 'cancelled', 'rejected', 'expired'].includes(b.status) && (
        <div className="panel-sec"><h3 className="h-sm">Cancel booking</h3>
          <form className="row" onSubmit={(e) => { e.preventDefault(); act(() => api.cancel(id, reason), 'Booking cancelled. Decide about any refund.'); }}>
            <Mini label="Reason (required)"><input value={reason} onChange={(e) => setReason(e.target.value)} /></Mini><button className="btn btn-secondary btn-sm">Cancel booking</button></form>
          <p className="muted">Cancelling never refunds automatically. Refund rules are an owner decision.</p></div>
      )}
    </div>
  );
}

// Draft -> edit lines in rupees -> issue. The server recomputes all totals and applies tax only from the owner's settings.
function QuoteEditor({ id, quotes, act, hasPaid }) {
  const draft = quotes.find((q) => q.status === 'draft');
  const [lines, setLines] = useState(() => (draft ? draft.lineItems.map((l) => ({ ...l, amount: String(l.amountPaise / 100) })) : []));
  const [advance, setAdvance] = useState(draft && draft.advanceRequiredPaise != null ? String(draft.advanceRequiredPaise / 100) : '');
  const [notes, setNotes] = useState(draft ? draft.notes || '' : '');
  const [until, setUntil] = useState(''), [noExp, setNoExp] = useState(false), [hint, setHint] = useState(null);
  if (!draft) return (
    <div className="panel-sec"><h3 className="h-sm">Quote</h3>
      {hint && <Alert title="Not in the estimate">{hint}</Alert>}
      <button className="btn btn-primary btn-sm" onClick={async () => { const r = await act(() => api.quoteDraft(id), 'Draft created from the estimate.'); if (r.ok && r.data.excluded?.length) setHint(r.data.excluded.filter((e) => e.blocking).map((e) => e.message).join(' ') || null); }}>Prepare quote</button>
      <p className="muted">The draft is filled from the estimate. Items the owner has not decided are left out for you to add.</p></div>
  );
  const body = () => {
    const items = lines.map((l) => ({ code: l.code || '', label: l.label, type: l.type || 'approved_extra', amountPaise: toPaise(l.amount) }));
    if (items.some((i) => i.amountPaise === null || !i.label.trim())) return { error: 'Every line needs a label and an amount in rupees.' };
    const adv = advance === '' ? null : toPaise(advance); if (advance !== '' && adv === null) return { error: 'The advance must be an amount in rupees.' };
    return { value: { lineItems: items, advanceRequiredPaise: adv, notes } };
  };
  const save = (then) => { const b = body(); if (b.error) return act(async () => ({ ok: false, message: b.error }), ''); return act(() => api.saveQuote(draft._id, b.value), then); };
  const issue = async () => {
    const b = body(); if (b.error) return act(async () => ({ ok: false, message: b.error }), '');
    if (!noExp && !until) return act(async () => ({ ok: false, message: 'Choose a "valid until" date, or tick "No expiry". The default validity is an owner decision.' }), '');
    await act(async () => { const s = await api.saveQuote(draft._id, b.value); if (!s.ok) return s; return api.issueQuote(draft._id, noExp ? { noExpiry: true } : { validUntil: new Date(until + 'T23:59:59+05:30').toISOString() }); }, 'Quote issued to the customer.');
  };
  return (
    <div className="panel-sec"><h3 className="h-sm">Quote draft v{draft.versionNumber}</h3>
      {hasPaid && <Alert title="A payment exists">Issuing a revised quote replaces the accepted one. Check the amounts and any refund first.</Alert>}
      <table className="tbl small"><thead><tr><th>Item</th><th>Amount (\u20B9)</th><th /></tr></thead>
        <tbody>{lines.map((l, i) => (
          <tr key={i}><td><input aria-label={`Line ${i + 1} label`} value={l.label} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} /></td>
            <td><input aria-label={`Line ${i + 1} amount`} inputMode="decimal" value={l.amount} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} /></td>
            <td><button type="button" className="link" onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</button></td></tr>))}</tbody></table>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setLines([...lines, { label: '', amount: '', type: 'approved_extra' }])}>Add an approved charge</button>
      <div className="row" style={{ marginTop: 12 }}>
        <Mini label="Advance to pay now (\u20B9). 0 = none"><input inputMode="decimal" value={advance} onChange={(e) => setAdvance(e.target.value)} /></Mini>
        <Mini label="Valid until"><input type="date" value={until} disabled={noExp} onChange={(e) => setUntil(e.target.value)} /></Mini>
        <label className="check"><input type="checkbox" checked={noExp} onChange={(e) => setNoExp(e.target.checked)} />No expiry</label></div>
      <Mini label="Note to customer"><textarea rows="2" value={notes} onChange={(e) => setNotes(e.target.value)} /></Mini>
      <p className="muted">Tolls are not included in the quote. Tax is added by the server only if the owner's tax rule is set.</p>
      <div className="row"><button className="btn btn-secondary btn-sm" onClick={() => save('Draft saved.')}>Save draft</button><button className="btn btn-primary btn-sm" onClick={issue}>Issue quote</button></div>
    </div>
  );
}

// Assign a vehicle (and driver) to the trip. The SERVER refuses overlapping bookings for the same vehicle or driver, and
// refuses a firm ("confirmed") reservation until the booking itself is confirmed. Hold length and buffer are the owner's choice: nothing is assumed.
const istInput = (d) => (d ? new Date(new Date(d).getTime() + 330 * 60000).toISOString().slice(0, 16) : '');
const fromIst = (v) => (v ? new Date(v + ':00+05:30').toISOString() : '');
function Assign({ booking: b, reservations, act }) {
  const V = useLoad(() => api.vehicles(), []), D = useLoad(() => api.drivers(), []);
  const [f, setF] = useState({ vehicleId: '', driverId: '', type: 'hold', start: istInput(b.departureAt), end: istInput(b.returnAt), buffer: '', holdUntil: '' });
  const vehicles = (V.data?.items || []).filter((v) => v.status === 'active'), drivers = (D.data?.items || []).filter((x) => x.status === 'active');
  const nameOf = (list, id) => (list || []).find((x) => x._id === id);
  const submit = (e) => {
    e.preventDefault();
    if (!f.vehicleId || !f.start || !f.end) return act(async () => ({ ok: false, message: 'Choose a vehicle and the start and end of the trip.' }), '');
    if (f.type === 'hold' && !f.holdUntil) return act(async () => ({ ok: false, message: 'Choose when the hold ends. The hold length is your decision, so none is assumed.' }), '');
    const body = { bookingId: b._id, vehicleId: f.vehicleId, type: f.type, startAt: fromIst(f.start), endAt: fromIst(f.end) };
    if (f.driverId) body.driverId = f.driverId; if (f.buffer !== '') body.bufferMinutes = Number(f.buffer); if (f.type === 'hold') body.holdExpiresAt = fromIst(f.holdUntil);
    return act(() => api.createReservation(body), 'Vehicle reserved.');
  };
  return (
    <div className="panel-sec"><h3 className="h-sm">Vehicle and driver</h3>
      {reservations.length > 0 && <table className="tbl small"><thead><tr><th>Vehicle</th><th>Driver</th><th>Type</th><th>When</th><th /></tr></thead><tbody>{reservations.map((r) => (
        <tr key={r._id}><td>{nameOf(V.data?.items, r.vehicleId)?.displayName || r.vehicleId}</td><td>{nameOf(D.data?.items, r.driverId)?.name || '\u2014'}</td><td>{r.type} ({r.status})</td><td>{when(r.startAt)} to {when(r.endAt)}</td>
          <td>{r.status === 'active' && <button className="link" onClick={() => act(() => api.releaseReservation(r._id, 'Released by owner'), 'Reservation released.')}>Release</button>}</td></tr>))}</tbody></table>}
      {vehicles.length === 0 ? <p className="muted">Add an active vehicle under Vehicles first.</p> : (
        <form className="row" onSubmit={submit}>
          <Mini label="Vehicle"><select value={f.vehicleId} onChange={(e) => setF({ ...f, vehicleId: e.target.value })}><option value="">Choose</option>{vehicles.map((v) => <option key={v._id} value={v._id}>{v.displayName} ({v.seats} seats)</option>)}</select></Mini>
          <Mini label="Driver (optional)"><select value={f.driverId} onChange={(e) => setF({ ...f, driverId: e.target.value })}><option value="">None yet</option>{drivers.map((x) => <option key={x._id} value={x._id}>{x.name}</option>)}</select></Mini>
          <Mini label="Type"><select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}><option value="hold">Temporary hold</option><option value="confirmed">Confirmed</option></select></Mini>
          <Mini label="Trip starts (India time)"><input type="datetime-local" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Mini>
          <Mini label="Trip ends (India time)"><input type="datetime-local" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></Mini>
          <Mini label="Buffer after trip (minutes, optional)"><input inputMode="numeric" value={f.buffer} onChange={(e) => setF({ ...f, buffer: e.target.value })} /></Mini>
          {f.type === 'hold' && <Mini label="Hold until"><input type="datetime-local" value={f.holdUntil} onChange={(e) => setF({ ...f, holdUntil: e.target.value })} /></Mini>}
          <button className="btn btn-secondary btn-sm">Reserve</button></form>)}
      <p className="muted">Overlaps for the same vehicle or driver are refused. A confirmed reservation needs a confirmed booking. Hold length and buffer are your decision: nothing is assumed.</p></div>
  );
}
