import { useEffect, useState } from 'react';
import { getVehicleCategories } from '../services/api.js';

// Vehicle categories (names and seats) come from the server. Empty until the backend answers, so callers keep a fallback list.
export default function useCategories() {
  const [cats, setCats] = useState([]);
  useEffect(() => {
    let live = true;
    getVehicleCategories().then((r) => { if (live && r.ok && r.data?.categories?.length) setCats(r.data.categories); });
    return () => { live = false; };
  }, []);
  return cats;
}
