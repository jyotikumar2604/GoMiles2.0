import { useEffect, useRef, useState } from 'react';
import { Field } from './TripFields.jsx';
import SuggestionList from './SuggestionList.jsx';
import { locationSearchConfigured as mapsConfigured, searchPlaces, placePosition, friendlyLocationError as friendlyMapsError } from '../services/locationService.js';

// A search box that only accepts a place the customer CHOSEN from the Geoapify suggestions.
// value = null | { placeId, label, lat, lng }.  Typing anything new clears the selection, so free text can never be submitted.
export default function LocationInput({ id, label, icon, value, onChange, error, hint, placeholder, wide }) {
  const [text, setText] = useState(value ? value.label : '');
  const [status, setStatus] = useState('idle'); // idle | loading | ready | empty | error
  const [items, setItems] = useState([]);
  const [active, setActive] = useState(-1);
  const [message, setMessage] = useState('');
  const [touched, setTouched] = useState(false);
  const timer = useRef(null), seq = useRef(0), lastQuery = useRef(''), choosing = useRef(false);

  useEffect(() => { if (value) setText(value.label); }, [value && value.placeId]); // eslint-disable-line
  useEffect(() => () => clearTimeout(timer.current), []);

  const fail = (e) => { setMessage(friendlyMapsError(e)); setStatus('error'); };
  const run = async (q) => {
    const mine = ++seq.current;            // a newer search makes older answers irrelevant
    setStatus('loading'); lastQuery.current = q;
    try {
      const found = await searchPlaces(q);
      if (mine !== seq.current) return;
      setItems(found); setActive(-1); setStatus(found.length ? 'ready' : 'empty');
    } catch (e) { if (mine === seq.current) fail(e); }
  };
  const onInput = (e) => {
    const t = e.target.value;
    setText(t); setTouched(false);
    if (value && t !== value.label) onChange(null); // editing the text un-selects the place
    clearTimeout(timer.current);
    if (t.trim().length < 3) { seq.current++; setStatus('idle'); return; }
    timer.current = setTimeout(() => run(t.trim()), 250); // wait for a pause in typing to save lookups
  };
  const choose = async (it) => {
    seq.current++; choosing.current = true; setStatus('loading');
    try {
      const pos = placePosition(it.prediction);
      setText(it.label); setStatus('idle'); setItems([]); setTouched(false);
      onChange({ placeId: it.placeId, label: it.label, lat: pos.lat, lng: pos.lng, selectionToken: it.selectionToken });
    } catch (e) { setMessage('We could not load that place. Please try again or choose another.'); setStatus('error'); }
    finally { choosing.current = false; }
  };
  // Leaving the box cancels any search still in flight, so late results can never pop open under an unfocused field.
  const onBlur = () => { setTouched(true); if (!choosing.current) { clearTimeout(timer.current); seq.current++; setStatus('idle'); } };
  const onKeyDown = (e) => {
    if (status === 'ready' && items.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => (a + 1) % items.length); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => (a <= 0 ? items.length - 1 : a - 1)); }
      else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(items[active]); }
    }
    if (e.key === 'Escape') { seq.current++; setStatus('idle'); }
  };
  const onFocus = () => { if (!mapsConfigured) { setMessage(friendlyMapsError({ code: 'no_key' })); setStatus('error'); } };
  const showUnselected = touched && text.trim() && !value;
  const shown = error || (showUnselected ? 'Choose a place from the suggestions.' : '');
  const open = status !== 'idle';
  return (
    <Field id={id} label={label} icon={icon} error={shown} hint={hint} wide={wide}>
      <input id={id} type="text" role="combobox" autoComplete="off" autoCorrect="off" spellCheck="false" enterKeyHint="search" placeholder={placeholder}
        value={text} onChange={onInput} onKeyDown={onKeyDown} onFocus={onFocus} onBlur={onBlur}
        aria-autocomplete="list" aria-expanded={open} aria-controls={id + '-list'} aria-activedescendant={active >= 0 ? `${id}-opt-${active}` : undefined}
        aria-invalid={shown ? true : undefined} aria-describedby={shown ? id + '-err' : undefined} />
      {open && (
        <div onMouseDown={(e) => e.preventDefault()}>{/* keeps the box focused while tapping a suggestion */}
          <SuggestionList id={id} status={status} items={items} active={active} message={message} onPick={choose} onRetry={status === 'error' && mapsConfigured ? () => run(lastQuery.current || text.trim()) : null} />
        </div>
      )}
    </Field>
  );
}
