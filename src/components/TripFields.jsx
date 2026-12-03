import useCategories from '../hooks/useCategories.js';
import LocationInput from './LocationInput.jsx';
import { MapPin, Navigation, CalendarDays, Clock, Users, Car, ShieldCheck, Info, Plus, X } from 'lucide-react';

// pickup / destination = null or a SELECTED place { placeId, label, lat, lng }.
// stops = [{ k, place }] (k = stable key for the row). days = the separate "travel days" answer. Free text is never accepted for places.
export const emptyTrip = {
  tripType: 'one-way', pickup: null, destination: null, stops: [], date: '', time: '',
  returnDate: '', returnTime: '', passengers: 2, vehicle: '', days: 1,
};
export const MAX_STOPS = 8;
export const today = () => new Date().toISOString().slice(0, 10);
// Round trips: days come from the two dates (the server calculates it again itself).
export const localDays = (v) => (v.tripType === 'round-trip' && v.date && v.returnDate ? Math.max(1, Math.round((Date.parse(v.returnDate) - Date.parse(v.date)) / 864e5) + 1) : null);
// What is sent to the server: the place the customer selected (ID, label, coordinates and the server-signed selection token),
// never a distance or a fare. The server re-verifies the signature and recalculates everything itself.
export const toWire = (v) => {
  const w = (l) => (l ? { placeId: l.placeId, label: l.label, lat: l.lat, lng: l.lng, selectionToken: l.selectionToken } : null);
  return { tripType: v.tripType, pickup: w(v.pickup), destination: w(v.destination), stops: v.stops.filter((s) => s.place).map((s) => w(s.place)),
    date: v.date, time: v.time, returnDate: v.returnDate, returnTime: v.returnTime, passengers: v.passengers, vehicle: v.vehicle,
    days: v.tripType === 'round-trip' ? undefined : Number(v.days) || 1 };
};

export function validateTrip(v) {
  const e = {};
  if (!v.pickup) e.pickup = 'Select a pickup location from the suggestions.';
  if (!v.destination) e.destination = 'Select a destination from the suggestions.';
  else if (v.pickup && v.pickup.placeId === v.destination.placeId) e.destination = 'Destination must be different from pickup.';
  v.stops.forEach((s, i) => { if (!s.place) e['stop-' + i] = 'Choose a place from the suggestions, or remove this stop.'; });
  if (!v.date) e.date = 'Choose a departure date.';
  else if (v.date < today()) e.date = 'Departure date cannot be in the past.';
  if (!v.time) e.time = 'Choose a departure time.';
  if (v.tripType === 'round-trip') {
    if (!v.returnDate) e.returnDate = 'Choose a return date.';
    else if (v.date && v.returnDate < v.date) e.returnDate = 'Return date cannot be before departure.';
    if (!v.returnTime) e.returnTime = 'Choose a return time.';
    else if (v.returnDate && v.returnDate === v.date && v.time && v.returnTime <= v.time) e.returnTime = 'Return time must be after departure.';
  } else {
    const d = Number(v.days);
    if (!Number.isInteger(d) || d < 1 || d > 30) e.days = 'Travel days must be a whole number from 1 to 30.';
  }
  const p = Number(v.passengers);
  if (!Number.isInteger(p) || p < 1 || p > 9) e.passengers = 'Passengers must be between 1 and 9.';
  return e;
}

export function Field({ id, label, icon: Icon, error, hint, wide, children }) {
  return (
    <div className={'field' + (error ? ' has-error' : '') + (wide ? ' full' : '')}>
      <label htmlFor={id}>{label}</label>
      <div className="control">{Icon && <Icon size={18} aria-hidden="true" />}{children}</div>
      {error ? <p className="err" id={id + '-err'} role="alert">{error}</p> : hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}

export function Notices() {
  return (
    <ul className="notices">
      <li><ShieldCheck size={16} aria-hidden="true" />The final price is confirmed by the owner in a written quote.</li>
      <li><Info size={16} aria-hidden="true" />Tolls are not included in the quoted fare.</li>
    </ul>
  );
}

const FALLBACK = [{ key: 'sedan', label: 'Sedan' }, { key: 'suv', label: 'SUV' }, { key: 'group', label: 'Larger group' }]; // used until the server provides real categories

export default function TripFields({ v, set, errors, extras = false }) {
  const cats = useCategories();
  const setStop = (i, place) => set('stops', v.stops.map((s, j) => (j === i ? { ...s, place } : s)));
  const addStop = () => set('stops', [...v.stops, { k: Date.now() + Math.random(), place: null }]);
  const removeStop = (i) => set('stops', v.stops.filter((_, j) => j !== i));
  const p = (name) => ({
    id: name, value: v[name], onChange: (e) => set(name, e.target.value),
    'aria-invalid': errors[name] ? true : undefined, 'aria-describedby': errors[name] ? name + '-err' : undefined,
  });
  const round = v.tripType === 'round-trip';
  return (
    <div className="fields">
      <div className="full seg" role="radiogroup" aria-label="Trip type">
        {[['one-way', 'One-way'], ['round-trip', 'Round trip']].map(([k, l]) => (
          <label key={k} className={v.tripType === k ? 'on' : ''}>
            <input type="radio" name="tripType" value={k} checked={v.tripType === k} onChange={() => set('tripType', k)} />{l}
          </label>
        ))}
      </div>
      <LocationInput id="pickup" label="Pickup location" icon={MapPin} value={v.pickup} onChange={(l) => set('pickup', l)} error={errors.pickup} wide={extras} placeholder="Search for a city or place" hint="Start typing and choose from the suggestions." />
      <LocationInput id="destination" label="Destination" icon={Navigation} value={v.destination} onChange={(l) => set('destination', l)} error={errors.destination} wide={extras} placeholder="Search for a city or place" />
      {extras && (
        <div className="full stops">
          <p className="stops-title">Stops along the way (optional)</p>
          {v.stops.map((s, i) => (
            <div className="stop-row" key={s.k}>
              <LocationInput id={`stop-${i}`} label={`Stop ${i + 1}`} icon={MapPin} value={s.place} onChange={(l) => setStop(i, l)} error={errors['stop-' + i]} placeholder="Search for a place" />
              <button type="button" className="icon-btn stop-remove" aria-label={`Remove stop ${i + 1}`} onClick={() => removeStop(i)}><X size={18} aria-hidden="true" /></button>
            </div>
          ))}
          {v.stops.length < MAX_STOPS && <button type="button" className="btn btn-secondary btn-sm" onClick={addStop}><Plus size={16} aria-hidden="true" />Add a stop</button>}
        </div>
      )}
      <Field id="date" label="Departure date" icon={CalendarDays} error={errors.date}>
        <input type="date" min={today()} {...p('date')} />
      </Field>
      <Field id="time" label="Departure time" icon={Clock} error={errors.time}>
        <input type="time" {...p('time')} />
      </Field>
      {round && (<>
        <Field id="returnDate" label="Return date" icon={CalendarDays} error={errors.returnDate}>
          <input type="date" min={v.date || today()} {...p('returnDate')} />
        </Field>
        <Field id="returnTime" label="Return time" icon={Clock} error={errors.returnTime}>
          <input type="time" {...p('returnTime')} />
        </Field>
      </>)}
      <Field id="passengers" label="Passengers" icon={Users} error={errors.passengers}>
        <select {...p('passengers')}>{[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <option key={n} value={n}>{n}</option>)}</select>
      </Field>
      <Field id="vehicle" label="Vehicle preference (optional)" icon={Car} hint="Subject to the owner's fleet. Choose one to see a fare estimate.">
        <select {...p('vehicle')}>
          <option value="">No preference</option>
          {(cats.length ? cats : FALLBACK).map((c) => <option key={c.key} value={c.key}>{c.label}{c.seats ? ` (up to ${c.seats})` : ''}</option>)}
        </select>
      </Field>
      {extras && (
        <Field id="days" label="Number of travel days" icon={CalendarDays} error={errors.days}
          hint={round ? 'Worked out from your departure and return dates.' : 'More than 1 for a multi-day journey. The owner reviews multi-day requests.'}>
          {round ? <input id="days" type="number" value={localDays(v) ?? ''} disabled readOnly /> : <input type="number" min="1" max="30" step="1" inputMode="numeric" {...p('days')} />}
        </Field>
      )}
    </div>
  );
}
