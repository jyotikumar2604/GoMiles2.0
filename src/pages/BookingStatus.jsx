import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Search } from 'lucide-react';
import { Field } from '../components/TripFields.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import PageHero from '../components/PageHero.jsx';
import { Alert } from '../components/UI.jsx';
import { getBooking, respondToQuote, createPaymentOrder, verifyPayment, reasonText } from '../services/api.js';
import { loadRazorpay } from '../services/razorpay.js';
import { BRAND } from '../config.js';

// Stages shown for a booking. A stage is never shown as done unless the booking data says it happened
// (no assumed confirmation or assignment). Confirmation comes from the owner AFTER the advance is verified.
const STAGES = ['Request submitted', 'Under owner review', 'Quote received', 'Awaiting your acceptance', 'Awaiting advance payment', 'Confirmed', 'Trip in progress', 'Completed'];
const AT = { pending: 1, needs_info: 1, quoted: 3, accepted: 4, confirmed: 5, active: 6, completed: 8 };
const NEXT = {
  pending: 'The owner is reviewing your request. The quote will appear here when it is ready.',
  needs_info: 'The owner needs a little more information and may contact you.',
  quoted: 'Read the quote, then accept or decline it.',
  accepted: 'Pay the advance (if one is set). Your booking is confirmed by the owner after the advance is verified.',
  confirmed: 'Your booking is confirmed. Vehicle and driver details are shared by the owner.',
  active: 'Your trip is in progress.', completed: 'Your trip is complete.',
  cancelled: 'This booking was cancelled. Refund steps depend on the owner\u2019s policy.', rejected: 'The owner could not accept this request.', expired: 'This request expired.',
};
const inr = (p) => '\u20B9' + (p / 100).toLocaleString('en-IN', { minimumFractionDigits: p % 100 ? 2 : 0 });

export default function BookingStatus() {
  const { state: nav } = useLocation();
  const [ref, setRef] = useState(nav?.ref || ''), [token, setToken] = useState(nav?.token || '');
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [msg, setMsg] = useState(null);
  const [b, setB] = useState(null), [act, setAct] = useState({});   // act = { busy, msg }

  const lookup = async (r = ref, t = token) => {
    const res = await getBooking(r.trim(), t.trim());
    if (res.ok) { setB(res.data); return true; }
    setB(null); setMsg(res.status === 404 ? 'We could not find a booking with that reference and tracking code. Check both and try again.' : reasonText(res, 'Booking lookup')); return false;
  };
  const find = async (e) => {
    e.preventDefault(); setMsg(null); setB(null); setAct({});
    if (!ref.trim() || !token.trim()) { setErr('Enter your booking reference and tracking code.'); return; }
    setErr(''); setBusy(true); await lookup(); setBusy(false);
  };
  const respond = async (action) => {
    setAct({ busy: true });
    const r = await respondToQuote(b.reference, token.trim(), action);
    if (r.ok) { await lookup(); setAct({ msg: { tone: 'success', text: r.data.message } }); } else setAct({ msg: { tone: 'error', text: reasonText(r, 'This') } });
  };
  const pay = async () => {
    setAct({ busy: true });
    const o = await createPaymentOrder(b.reference, token.trim());                        // the SERVER decides the amount
    if (!o.ok) { setAct({ msg: { tone: 'error', text: reasonText(o, 'Starting the payment') } }); return; }
    try {
      const Razorpay = await loadRazorpay();
      const rzp = new Razorpay({
        key: o.data.keyId, amount: o.data.amountPaise, currency: o.data.currency, order_id: o.data.orderId, name: BRAND.name, description: `Advance for ${b.reference}`,
        handler: async (resp) => {                                                         // the SERVER verifies this signature; this screen alone proves nothing
          const v = await verifyPayment(b.reference, token.trim(), { razorpay_order_id: resp.razorpay_order_id, razorpay_payment_id: resp.razorpay_payment_id, razorpay_signature: resp.razorpay_signature });
          await lookup();
          setAct({ msg: v.ok ? { tone: 'success', text: v.data.message } : { tone: 'error', text: reasonText(v, 'Verifying the payment') } });
        },
        modal: { ondismiss: () => setAct({}) },
      });
      rzp.on('payment.failed', () => setAct({ msg: { tone: 'error', text: 'The payment did not go through. You can try again.' } }));
      rzp.open();
    } catch (e) { setAct({ msg: { tone: 'error', text: e.message || 'The payment window could not be opened.' } }); }
  };

  const cur = b ? AT[b.status] ?? 0 : 0;
  const q = b && b.quote;
  return (
    <div className="wrap page">
      <PageHero title="Booking status" lead="Follow your request from review to confirmation. Each step appears only when it has actually happened." />
      <div className="split">
        <div className="stack">
          <form onSubmit={find} noValidate className="card-form inline-form">
            <Field id="ref" label="Booking reference" icon={Search} error={err}>
              <input id="ref" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="Reference from your confirmation" aria-invalid={err ? true : undefined} aria-describedby={err ? 'ref-err' : undefined} />
            </Field>
            <Field id="token" label="Tracking code" icon={Search}>
              <input id="token" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Shown once when you sent the request" autoComplete="off" />
            </Field>
            <button className="btn btn-primary" disabled={busy}>{busy ? 'Looking up\u2026' : 'Find booking'}</button>
          </form>
          {msg && <Alert tone="error" title="Could not look up booking">{msg}</Alert>}
          {!b && !msg && <p className="muted">Enter the reference and tracking code you received when you sent the request.</p>}
          {b && (
            <section className="card" aria-label="Booking details">
              <div className="card-h"><h2>{b.reference}</h2><StatusBadge status={b.status} /></div>
              <p className="trip-line"><strong>{b.route}</strong><span>{b.tripType}, {b.date}, {b.passengers} passengers</span></p>
              {!['cancelled', 'rejected', 'expired'].includes(b.status) && (
                <ol className="stages">{STAGES.map((s, i) => <li key={s} className={i < cur ? 'done' : i === cur ? 'cur' : ''} aria-current={i === cur ? 'step' : undefined}>{s}</li>)}</ol>
              )}
              {act.msg && <Alert tone={act.msg.tone}>{act.msg.text}</Alert>}

              {q && (
                <div className="quote-card" aria-label="Quote">
                  <h3 className="h-sm">Quote v{q.versionNumber} ({q.status})</h3>
                  <table className="breakdown"><tbody>
                    {q.lineItems.map((l, i) => <tr key={i}><th scope="row">{l.label}</th><td>{inr(l.amountPaise)}</td></tr>)}
                    {q.taxPaise > 0 && <tr><th scope="row">Tax</th><td>{inr(q.taxPaise)}</td></tr>}
                    <tr className="total"><th scope="row">Total</th><td>{inr(q.totalPaise)}</td></tr>
                  </tbody></table>
                  <p className="muted">{q.tollsExcludedText} {q.advanceRequiredPaise != null && (q.advanceRequiredPaise > 0 ? `Advance to pay: ${inr(q.advanceRequiredPaise)}.` : 'No advance is required.')} {q.noExpiry ? '' : q.validUntil ? `Valid until ${new Date(q.validUntil).toLocaleDateString('en-IN')}.` : ''}</p>
                  {q.notes && <p>{q.notes}</p>}
                  {b.status === 'quoted' && q.status === 'issued' && (
                    <div className="cta-row"><button className="btn btn-primary" disabled={act.busy} onClick={() => respond('accept')}>Accept quote</button>
                      <button className="btn btn-secondary" disabled={act.busy} onClick={() => respond('decline')}>Decline</button></div>)}
                </div>
              )}

              {b.status === 'accepted' && b.payment && (
                <div className="quote-card">
                  <h3 className="h-sm">Payment</h3>
                  <p>Paid so far: {inr(b.payment.paidPaise)}. Remaining: {inr(b.payment.outstandingPaise)}.</p>
                  {b.payment.advanceSatisfied ? <p>Advance received. The owner will confirm your booking.</p>
                    : b.payment.advanceRequiredPaise > 0 ? <button className="btn btn-primary" disabled={act.busy} onClick={pay}>{act.busy ? 'Please wait\u2026' : `Pay advance ${inr(b.payment.advanceRequiredPaise - b.payment.paidPaise)}`}</button>
                    : <p>The owner will contact you about the next step.</p>}
                </div>
              )}
              <p className="next"><strong>What happens next.</strong> {NEXT[b.status] || ''}</p>
            </section>
          )}
        </div>
        <aside className="aside">
          <h2 className="h-sm">Where is my tracking code?</h2>
          <p className="muted">It was shown once on the screen after you sent your request. If you lost it, contact us with your reference and the mobile number you used.</p>
        </aside>
      </div>
    </div>
  );
}
