// The dropdown under a location box. Purely visual: it shows loading, results, no-results or an error. No data is invented here.
export default function SuggestionList({ id, status, items, active, message, onPick, onRetry }) {
  if (status === 'loading') return <div className="loc-list" role="status">Searching&hellip;</div>;
  if (status === 'empty') return <div className="loc-list" role="status">No matching places. Try adding the city or district name.</div>;
  if (status === 'error') return (
    <div className="loc-list" role="alert">{message}{onRetry && <> <button type="button" className="link" onClick={onRetry}>Try again</button></>}</div>
  );
  if (status !== 'ready') return null;
  return (
    <ul className="loc-list" id={id + '-list'} role="listbox" aria-label="Place suggestions">
      {items.map((it, i) => (
        <li key={it.placeId} id={`${id}-opt-${i}`} role="option" aria-selected={i === active} className={i === active ? 'on' : undefined} onClick={() => onPick(it)}>
          <strong>{it.main}</strong>{it.secondary && <span>{it.secondary}</span>}
        </li>
      ))}
      <li className="loc-attr" role="presentation" aria-hidden="true">Powered by Geoapify</li>
    </ul>
  );
}
