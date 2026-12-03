import { Route as RouteIcon, Timer } from 'lucide-react';
import { reasonText } from '../services/api.js';

const d = (x) => (x ? new Date(x + 'T00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const t = (x) => { if (!x) return ''; const [h, m] = x.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const inr = (paise) => '\u20B9' + (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0 });
const REVIEW = {
  MULTI_STOP: 'Your stops are already included in the road distance above. The owner will review the route and confirm the final quote.', MULTI_DAY: 'Multi-day trips are reviewed by the owner, who confirms the final quote.',
  OUT_OF_RANGE: 'This route is beyond the standard distance, so the owner reviews it.', NO_COMPLETE_ESTIMATE: 'The owner will confirm the price.',
};

// estimate = the api result object { ok, data | reason }. Every number shown here came from the server; nothing is made up in the browser.
export default function RouteSummary({ trip, estimate, loading, onRetry }) {
  const failed = estimate && !estimate.ok;
  const data = estimate?.ok ? estimate.data : null;
  // The server prices EVERY category from the same route. Choosing or changing the vehicle only picks which server-made figure to show.
  const list = data?.estimates || (data?.estimate ? [{ ...data.estimate, categoryKey: data.estimate.category?.key }] : null);
  const est = trip.vehicle && list ? list.find((e) => (e.categoryKey || e.category?.key) === trip.vehicle) || null : null;
  const multi = !trip.vehicle && list && list.length ? list : null;
  const routeProblem = data && !data.route?.available ? data.route?.userMessage : null;
  const retry = onRetry && (failed ? estimate.reason !== 'not_configured' : data?.route?.unavailableReason && data.route.unavailableReason !== 'not_configured');
  const round = trip.tripType === 'round-trip';
  return (
    <section className="summary" aria-label="Route and estimate summary" aria-busy={loading || undefined}>
      <div className="summary-route">
        <span className="dot a" /><span className="line" /><span className="dot b" />
        <div><strong>{trip.pickup}</strong><span className="sub">to</span><strong>{trip.destination}</strong></div>
      </div>
      {trip.stops && trip.stops.length > 0 && <p className="via">via {trip.stops.join(', ')}</p>}
      <dl className="facts">
        <div><dt>Trip type</dt><dd>{round ? 'Round trip' : 'One-way'}</dd></div>
        <div><dt>Departure</dt><dd>{trip.date ? `${d(trip.date)}${trip.time ? ', ' + t(trip.time) : ''}` : <span className="pending">Not chosen yet</span>}</dd></div>
        {round && <div><dt>Return</dt><dd>{trip.returnDate ? `${d(trip.returnDate)}${trip.returnTime ? ', ' + t(trip.returnTime) : ''}` : <span className="pending">Not chosen yet</span>}</dd></div>}
        <div><dt>Passengers</dt><dd>{trip.passengers}</dd></div>
        {data?.trip?.requestedDays > 1 && <div><dt>Days</dt><dd>{data.trip.requestedDays}</dd></div>}
        {est?.category && <div><dt>Vehicle</dt><dd>{est.category.label}{est.category.seats ? ` (up to ${est.category.seats} seats)` : ''}</dd></div>}
        {est?.ratePerKmPaise != null && <div><dt>Rate</dt><dd>{'\u20B9'}{(est.ratePerKmPaise / 100).toLocaleString('en-IN')}/km</dd></div>}
        {trip.stops && trip.stops.length > 0 && <div><dt>Intermediate stops</dt><dd>{trip.stops.length}</dd></div>}
        <div><dt><RouteIcon size={15} aria-hidden="true" /> {round ? 'Total road distance' : 'Actual road distance'}</dt>
          <dd>{loading ? <span className="skel" /> : data?.distanceKm != null ? <>{data.distanceKm} km</> : <span className="pending">Not calculated yet</span>}</dd></div>
        {round && (data?.outboundKm != null || data?.oneLegKm != null) && (
          <div><dt>Outbound distance</dt><dd>{loading ? <span className="skel" /> : <>{data.outboundKm ?? data.oneLegKm} km</>}</dd></div>
        )}
        {round && (data?.returnLegKm != null || data?.oneLegKm != null) && (
          <div><dt>Return distance</dt><dd>{loading ? <span className="skel" /> : <>{data.returnLegKm ?? data.oneLegKm} km</>}</dd></div>
        )}
        <div><dt><Timer size={15} aria-hidden="true" /> Estimated travel time</dt>
          <dd>{loading ? <span className="skel" /> : data?.durationText ? data.durationText : <span className="pending">Not calculated yet</span>}</dd></div>
      </dl>

      {(failed || routeProblem) && !loading && (
        <div className="summary-problem" role="alert">
          <p>{failed ? reasonText(estimate, 'Checking the route') : routeProblem}</p>
          {retry && <button className="btn btn-secondary btn-sm" type="button" onClick={onRetry}>Try again</button>}
        </div>
      )}

      {!loading && est?.status === 'complete' && (
        <div className="fare-hero" aria-live="polite">
          <span className="fare-label">Estimated Trip Fare</span>
          <strong className="fare-amount">{inr(est.totalPaise)}</strong>
          <span className="fare-calc">{est.billableKm} km {'\u00D7'} {inr(est.ratePerKmPaise)}/km{round ? ` (${est.outboundKm} km out + ${est.returnKm} km back)` : ''}{trip.stops && trip.stops.length > 0 ? `, via ${trip.stops.length} stop${trip.stops.length > 1 ? 's' : ''}` : ''}. Tolls not included.</span>
        </div>
      )}
      {!loading && est?.status === 'complete' && (
        <table className="breakdown"><caption>Fare breakdown (estimate)</caption>
          <tbody>
            {est.lines.map((l) => <tr key={l.code}><th scope="row">{l.label}</th><td>{inr(l.amountPaise)}</td></tr>)}
            {est.taxPaise > 0 && <tr><th scope="row">{est.taxLabel || 'Tax'}</th><td>{inr(est.taxPaise)}</td></tr>}
            <tr className="total"><th scope="row">Estimated total, not a quote</th><td>{inr(est.totalPaise)}</td></tr>
          </tbody>
        </table>
      )}
      {!loading && est && est.status !== 'complete' && (
        <div className="summary-owner">
          <p><strong>Owner review required.</strong> {est.message}</p>
          <ul>{est.reasons.map((r) => <li key={r.code}>{r.message}</li>)}{est.excluded.filter((e) => e.blocking).map((e) => <li key={e.code}>{e.message}</li>)}</ul>
        </div>
      )}
      {!loading && data && !trip.vehicle && data.route?.available && <p className="stale" role="status">Choose a vehicle above to see one estimated fare, or compare the categories below.</p>}
      {!loading && trip.vehicle && data && data.route?.available && !est && <p className="stale" role="status">Check the route again to price this vehicle.</p>}
      {!loading && multi && (
        <div className="summary-owner">
          <p><strong>Estimated fare for each vehicle category:</strong></p>
          <ul className="category-estimates-list">
            {multi.map((m) => (
              <li key={m.categoryKey || 'none'}>
                <strong>{m.categoryLabel || 'Vehicle'}</strong>
                {m.category?.seats ? ` (${m.category.seats} seats)` : ''}:{' '}
                {m.status === 'complete' ? `${inr(m.totalPaise)}${m.ratePerKmPaise ? ` (${inr(m.ratePerKmPaise)}/km)` : ''}` : (m.reasons?.[0]?.message || 'the owner will quote')}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!loading && est?.manualReviewReasons?.length > 0 && <ul className="summary-owner">{est.manualReviewReasons.map((c) => <li key={c}>{REVIEW[c] || 'The owner will review this request.'}</li>)}</ul>}

      <p className="summary-note">This is an estimated trip fare, not a quote: actual road distance × the rate for your vehicle. The owner confirms the final quote. Tolls are not included.</p>
    </section>
  );
}
