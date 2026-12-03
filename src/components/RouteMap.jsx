import { useEffect, useRef, useState } from 'react';
import { locationSearchConfigured as mapsConfigured } from '../services/locationService.js';

let leafletPromise;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (!leafletPromise) leafletPromise = new Promise((resolve, reject) => {
    if (!document.querySelector('link[data-leaflet]')) {
      const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; css.dataset.leaflet = 'true'; document.head.appendChild(css);
    }
    const existing = document.querySelector('script[data-leaflet]');
    if (existing) { existing.addEventListener('load', () => resolve(window.L), { once: true }); existing.addEventListener('error', reject, { once: true }); return; }
    const script = document.createElement('script'); script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'; script.async = true; script.dataset.leaflet = 'true';
    script.onload = () => resolve(window.L); script.onerror = () => { leafletPromise = null; reject(new Error('Leaflet failed to load')); }; document.head.appendChild(script);
  });
  return leafletPromise;
}

// The map is display-only. Route distance and fare always come from the server.
export default function RouteMap({ pickup, destination, stops = [], geometry }) {
  const el = useRef(null), mapRef = useRef(null), layersRef = useRef(null);
  const [status, setStatus] = useState('idle');
  const points = [pickup && { ...pickup, glyph: 'A' }, ...stops.map((s, i) => ({ ...s, glyph: String(i + 1) })), destination && { ...destination, glyph: 'B' }]
    .filter((p) => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)));
  const sig = JSON.stringify(points.map((p) => [p.glyph, Number(p.lat), Number(p.lng)]));
  useEffect(() => {
    if (!mapsConfigured || !points.length || !el.current) return undefined;
    let dead = false;
    (async () => {
      try {
        if (!mapRef.current) setStatus('loading');
        const L = await loadLeaflet(); if (dead || !el.current) return;
        if (!mapRef.current) {
          mapRef.current = L.map(el.current, { zoomControl: true, scrollWheelZoom: false, attributionControl: true }).setView([22.3, 71.7], 6);
          L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(mapRef.current);
        }
        if (layersRef.current) layersRef.current.forEach((layer) => mapRef.current.removeLayer(layer));
        const layers = points.map((p) => L.marker([Number(p.lat), Number(p.lng)], { title: p.label || p.glyph }).bindTooltip(p.glyph, { permanent: true, direction: 'top' }).addTo(mapRef.current));
        if (geometry && typeof geometry === 'object') layers.push(L.geoJSON(geometry, { style: { color: '#B38A33', weight: 5, opacity: 0.95 } }).addTo(mapRef.current));
        layersRef.current = layers;
        const bounds = L.latLngBounds(points.map((p) => [Number(p.lat), Number(p.lng)]));
        if (geometry) { const routeLayer = layers[layers.length - 1]; if (routeLayer?.getBounds?.().isValid()) bounds.extend(routeLayer.getBounds()); }
        if (bounds.isValid()) mapRef.current.fitBounds(bounds, { padding: [28, 28], maxZoom: 12 });
        setStatus('ready');
      } catch { if (!dead) setStatus('error'); }
    })();
    return () => { dead = true; };
  }, [sig, geometry]);
  useEffect(() => () => { if (mapRef.current) { mapRef.current.remove(); mapRef.current = null; layersRef.current = null; } }, []);
  if (!mapsConfigured) return <p className="map-note">The map appears once the backend URL and Geoapify server key are configured.</p>;
  if (!points.length) return <p className="map-note">Choose your pickup and destination to see them on the map.</p>;
  return <div className="routemap" role="region" aria-label="Map of your journey"><div ref={el} className="routemap-canvas" />{status === 'loading' && <div className="routemap-msg" role="status">Loading map&hellip;</div>}{status === 'error' && <div className="routemap-msg" role="alert">The map could not be loaded. Your route and estimate still work.</div>}</div>;
}
