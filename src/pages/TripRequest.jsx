import { useState } from 'react';
import { useLocation, Link } from 'react-router-dom';
import TripFields, { Field, emptyTrip, validateTrip, toWire, Notices } from '../components/TripFields.jsx';
import RouteSummary from '../components/RouteSummary.jsx';
import RouteMap from '../components/RouteMap.jsx';
import { Alert } from '../components/UI.jsx';
import PageHero from '../components/PageHero.jsx';
import { UserRound, Phone, Mail } from 'lucide-react';
import { getRouteEstimate, submitTripRequest, reasonText } from '../services/api.js';

const emptyX = { name: '', phone: '', email: '', notes: '' };

export default function TripRequest() {
  const { state } = useLocation();
  const [v, setV] = useState({ ...emptyTrip, ...(state?.trip || {}) });
  const [x, setX] = useState(emptyX);
  const [errors, setErrors] = useState({});
  const [step, setStep] = useState('form');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState(null);
  const [liveEst, setLiveEst] = useState(null);   // result of the last "Check route" click
  const [liveSig, setLiveSig] = useState('');     // the exact inputs that result belongs to
  const [liveBusy, setLiveBusy] = useState(false);
  const set = (k, val) => setV((s) => ({ ...s, [k]: val }));
  const setx = (k, val) => setX((s) => ({ ...s, [k]: val }));
  const px = (n) => ({ id: n, value: x[n], onChange: (e) => setx(n, e.target.value), 'aria-invalid': errors[n] ? true : undefined, 'aria-describedby': errors[n] ? n + '-err' : undefined });

  // A route/estimate only counts for the exact inputs it was calculated for (Place IDs, stops in order, dates, days, passengers). The vehicle is not part of this: the server prices every category from the same route, so changing the vehicle updates the fare at once..
  // Change any of them and the old result is treated as out of date and is not shown.
  const sigOf = () => JSON.stringify([v.tripType, v.pickup?.placeId, v.destination?.placeId, v.stops.map((s) => s.place?.placeId), v.date, v.time, v.returnDate, v.returnTime, v.passengers, v.tripType === 'round-trip' ? null : Number(v.days)]);
  const fresh = liveSig === sigOf();

  const check = async () => { // the "Check Route & Estimate" button: the ONLY thing that asks the server for a route and estimate
    const er = validateTrip(v);
    setErrors(er);
    const first = Object.keys(er)[0];
    if (first) { document.getElementById(first)?.focus(); return; }
    setLiveBusy(true); const sig = sigOf();
    const r = await getRouteEstimate(toWire(v));
    setLiveEst(r); setLiveSig(sig); setLiveBusy(false);
  };

  const review = (e) => {
    e.preventDefault();
    const er = validateTrip(v);
    if (!x.name.trim()) er.name = 'Enter your name.';
    if (!/^(\+91)?[6-9]\d{9}$/.test(x.phone.replace(/[\s-]/g, ''))) er.phone = 'Enter a 10-digit Indian mobile number.';
    if (x.email && !/^\S+@\S+\.\S+$/.test(x.email)) er.email = 'Enter a valid email address or leave it blank.';
    setErrors(er);
    const first = Object.keys(er)[0];
    if (first) { document.getElementById(first)?.focus(); return; }
    if (!(fresh && liveEst?.ok)) { setErrors({ ...er, check: 'Check the route and estimate for these exact details first.' }); return; }
    setResult(null); setStep('review'); window.scrollTo(0, 0);
  };

  const send = async () => {
    setSending(true); setResult(null);
    const res = await submitTripRequest({ trip: toWire(v), contact: x });
    setSending(false);
    if (res.ok) setResult({ ok: true, ref: res.data?.reference, token: res.data?.trackingToken });
    else setResult({ ok: false, text: reasonText(res, 'Sending your request') });
  };

  if (result?.ok) return (
    <div className="wrap page narrow">
      <Alert tone="success" title="Request sent">Reference {result.ref}. Your tracking code is {result.token}. Save both now: the code is shown only once and is needed to check your status. The owner will review your request and send a quote. This is not a confirmed booking.</Alert>
      <p><Link className="btn btn-secondary" to="/status" state={{ ref: result.ref, token: result.token }}>Check booking status</Link></p>
    </div>
  );

  const stopPlaces = v.stops.map((s) => s.place).filter(Boolean);
  // What the summary displays (labels only). The real places, with their IDs, stay in `v`.
  const tv = { ...v, pickup: v.pickup?.label || 'Pickup', destination: v.destination?.label || 'Destination', stops: stopPlaces.map((p) => p.label) };
  const needsReview = stopPlaces.length > 0 || (v.tripType === 'one-way' && Number(v.days) > 1);
  return (
    <div className="wrap page">
      <PageHero title={step === 'form' ? 'Request a trip' : 'Review your request'}
        lead={step === 'form' ? 'Tell us where and when. The owner reviews every request and replies with a written quote.' : 'Check the details. Nothing is booked until you accept a quote and your advance is verified.'} />
      <div className="split">
        {step === 'form' ? (<>
          <form onSubmit={review} noValidate className="card-form">
            <TripFields v={v} set={set} errors={errors} extras />
            <h2 className="h-sm">Your details</h2>
            <div className="fields">
              <Field id="name" label="Full name" icon={UserRound} error={errors.name}><input type="text" autoComplete="name" {...px('name')} /></Field>
              <Field id="phone" label="Mobile number" icon={Phone} error={errors.phone} hint="Indian mobile, with or without +91."><input type="tel" autoComplete="tel" {...px('phone')} /></Field>
              <Field id="email" label="Email (optional)" icon={Mail} error={errors.email}><input type="email" autoComplete="email" {...px('email')} /></Field>
              <div className="full"><Field id="notes" label="Notes for the owner (optional)"><textarea rows="3" placeholder="Anything the owner should know, such as luggage or timing." {...px('notes')} /></Field></div>
            </div>
            <Notices />
            {errors.check && <p className="err" role="alert">{errors.check}</p>}
            {!fresh && !errors.check && <p className="hint">Check your route and fare estimate using the button beside your journey before reviewing your request.</p>}
            <button className="btn btn-primary" type="submit" disabled={!fresh || !liveEst?.ok}>Review request</button>
          </form>
          <aside className="aside" aria-label="Your journey so far"><h2 className="h-sm">Your journey</h2>
            <RouteMap pickup={v.pickup} destination={v.destination} stops={stopPlaces} geometry={fresh && liveEst?.ok ? liveEst.data.route?.geometry : null} />
            <RouteSummary trip={tv} estimate={fresh ? liveEst : null} loading={liveBusy} onRetry={check} />
            {liveSig && !fresh && !liveBusy && <p className="stale" role="status">Your details changed since the last check. Check again for an up-to-date route and estimate.</p>}
            <button className="btn btn-secondary btn-block" type="button" onClick={check} disabled={liveBusy}>{liveBusy ? 'Checking route & estimate\u2026' : fresh && liveEst ? 'Recalculate Route & Estimate' : 'Check Route & Estimate'}</button></aside>
        </>) : (
          <div className="stack full-col">
            <RouteMap pickup={v.pickup} destination={v.destination} stops={stopPlaces} geometry={liveEst?.ok ? liveEst.data.route?.geometry : null} />
            <RouteSummary trip={tv} estimate={liveEst} loading={false} />
            {needsReview && <Alert title="Manual review">Extra stops or multi-day trips are reviewed by the owner before a quote is sent.</Alert>}
            <dl className="facts plain surface"><div><dt>Name</dt><dd>{x.name}</dd></div><div><dt>Mobile</dt><dd>{x.phone}</dd></div>{x.email && <div><dt>Email</dt><dd>{x.email}</dd></div>}{x.notes && <div><dt>Notes</dt><dd>{x.notes}</dd></div>}</dl>
            {result && !result.ok && <Alert tone="error" title="Request not sent">{result.text}</Alert>}
            <Notices />
            <div className="cta-row">
              <button className="btn btn-secondary" onClick={() => setStep('form')}>Edit details</button>
              <button className="btn btn-primary" onClick={send} disabled={sending}>{sending ? 'Sending\u2026' : 'Send request'}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
