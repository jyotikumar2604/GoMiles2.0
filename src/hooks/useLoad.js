import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { errText } from '../services/ownerApi.js';

// Runs an owner API call and tracks loading / ready / error. An expired login sends the owner back to the login page.
export default function useLoad(fn, deps) {
  const nav = useNavigate();
  const [s, setS] = useState({ state: 'loading' });
  const run = useCallback(async () => {
    setS((x) => ({ ...x, state: 'loading' }));
    const r = await fn();
    if (r.reason === 'unauthorized') { nav('/owner/login'); return; }
    setS(r.ok ? { state: 'ready', data: r.data } : { state: 'error', error: errText(r) });
  }, deps); // eslint-disable-line
  useEffect(() => { run(); }, [run]);
  return { ...s, reload: run };
}
