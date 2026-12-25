import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  ExternalLink,
  Layers,
  MapPin,
  Minus,
  Navigation,
  Plus,
  RefreshCw,
} from 'lucide-react';
import {
  GOOGLE_MAPS_API_KEY,
  buildDirectionsUrl,
  buildGoogleMapsEmbedUrl,
  buildGoogleMapsUrl,
  formatCoords,
} from './LocationWidget.jsx';

const DEFAULT_CENTER = { lat: 19.1663, lng: 77.3132 }; // Nanded District

function priorityColor(priority) {
  switch (String(priority || '').toUpperCase()) {
    case 'CRITICAL':
      return '#ef4444';
    case 'HIGH':
      return '#f59e0b';
    case 'MEDIUM':
      return '#3b82f6';
    default:
      return '#10b981';
  }
}

let googleMapsScriptPromise = null;
function loadGoogleMapsSdk(apiKey) {
  if (typeof window === 'undefined' || !apiKey) return Promise.resolve(null);
  if (window.google?.maps) return Promise.resolve(window.google.maps);
  if (googleMapsScriptPromise) return googleMapsScriptPromise;

  googleMapsScriptPromise = new Promise((resolve, reject) => {
    const existing = document.getElementById('jansetu-google-maps-sdk');
    if (existing) {
      existing.addEventListener('load', () => resolve(window.google?.maps || null));
      existing.addEventListener('error', reject);
      return;
    }
    const script = document.createElement('script');
    script.id = 'jansetu-google-maps-sdk';
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}`;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(window.google?.maps || null);
    script.onerror = (err) => reject(err);
    document.head.appendChild(script);
  });
  return googleMapsScriptPromise;
}

export default function LiveIncidentMap({
  pins = [],
  loading = false,
  selectedId = null,
  includeResolved = false,
  priorityFilter = '',
  onToggleIncludeResolved,
  onPriorityFilterChange,
  onSelectGrievance,
  onRefresh,
}) {
  const [mapLayer, setMapLayer] = useState('m'); // 'm' = Google Street, 'k' = Google Satellite
  const [embedZoom, setEmbedZoom] = useState(16);
  const [sdkReady, setSdkReady] = useState(false);
  const [sdkError, setSdkError] = useState(false);

  const gmapHostRef = useRef(null);
  const gmapInstanceRef = useRef(null);
  const gmapMarkersRef = useRef([]);

  const activePin = useMemo(
    () => pins.find((p) => p.grievance_id === selectedId) || pins[0] || null,
    [pins, selectedId]
  );

  useEffect(() => {
    if (!GOOGLE_MAPS_API_KEY) return;
    let active = true;
    loadGoogleMapsSdk(GOOGLE_MAPS_API_KEY)
      .then((maps) => {
        if (active && maps) setSdkReady(true);
      })
      .catch(() => {
        if (active) setSdkError(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Render interactive multi-pin Google Maps JS SDK when API key is configured
  useEffect(() => {
    if (!sdkReady || sdkError || !gmapHostRef.current || !window.google?.maps) return;
    const maps = window.google.maps;

    if (!gmapInstanceRef.current) {
      gmapInstanceRef.current = new maps.Map(gmapHostRef.current, {
        center: DEFAULT_CENTER,
        zoom: 11,
        mapTypeId: mapLayer === 'k' ? 'hybrid' : 'roadmap',
        streetViewControl: true,
        fullscreenControl: true,
      });
    } else {
      gmapInstanceRef.current.setMapTypeId(mapLayer === 'k' ? 'hybrid' : 'roadmap');
    }

    const map = gmapInstanceRef.current;
    gmapMarkersRef.current.forEach((m) => m.setMap(null));
    gmapMarkersRef.current = [];

    if (pins.length === 0) {
      map.setCenter(DEFAULT_CENTER);
      map.setZoom(11);
      return;
    }

    const bounds = new maps.LatLngBounds();
    pins.forEach((pin) => {
      const pos = { lat: Number(pin.location_lat), lng: Number(pin.location_lng) };
      bounds.extend(pos);
      const isSelected = pin.grievance_id === selectedId;
      const marker = new maps.Marker({
        position: pos,
        map,
        title: `${pin.grievance_id} • ${pin.priority} • ${pin.subcategory}`,
        icon: {
          path: maps.SymbolPath.CIRCLE,
          scale: isSelected ? 11 : 8,
          fillColor: priorityColor(pin.priority),
          fillOpacity: 0.95,
          strokeColor: '#ffffff',
          strokeWeight: isSelected ? 3 : 2,
        },
        zIndex: isSelected ? 999 : 10,
      });
      marker.addListener('click', () => {
        if (onSelectGrievance) onSelectGrievance(pin.grievance_id);
      });
      gmapMarkersRef.current.push(marker);
    });

    if (pins.length === 1) {
      map.setCenter({ lat: Number(pins[0].location_lat), lng: Number(pins[0].location_lng) });
      map.setZoom(16);
    } else {
      map.fitBounds(bounds, 48);
    }
  }, [sdkReady, sdkError, pins, selectedId, mapLayer, onSelectGrievance]);

  const handleFocusPin = (pin) => {
    if (!pin) return;
    if (onSelectGrievance) onSelectGrievance(pin.grievance_id);
    if (gmapInstanceRef.current) {
      gmapInstanceRef.current.panTo({ lat: Number(pin.location_lat), lng: Number(pin.location_lng) });
      if (gmapInstanceRef.current.getZoom() < 15) gmapInstanceRef.current.setZoom(16);
    }
  };

  const handleFitAll = () => {
    if (gmapInstanceRef.current && window.google?.maps && pins.length > 0) {
      const bounds = new window.google.maps.LatLngBounds();
      pins.forEach((p) => bounds.extend({ lat: Number(p.location_lat), lng: Number(p.location_lng) }));
      gmapInstanceRef.current.fitBounds(bounds, 48);
      return;
    }
    setEmbedZoom(pins.length > 0 ? 15 : 11);
  };

  const priorityCounts = useMemo(() => {
    const counts = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
    pins.forEach((p) => {
      const k = String(p.priority || 'MEDIUM').toUpperCase();
      counts[k] = (counts[k] || 0) + 1;
    });
    return counts;
  }, [pins]);

  const usingSdk = Boolean(GOOGLE_MAPS_API_KEY && sdkReady && !sdkError);
  const embedLat = activePin ? activePin.location_lat : DEFAULT_CENTER.lat;
  const embedLng = activePin ? activePin.location_lng : DEFAULT_CENTER.lng;
  const effectiveEmbedZoom = activePin ? embedZoom : 11;

  return (
    <div className="card">
      <div className="card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h3 className="card-title">
            <Layers size={18} color="var(--accent-cyan)" />
            Google Maps Live Incident Map — Active GPS Grievances ({pins.length})
          </h3>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
            {usingSdk
              ? 'Interactive multi-pin Google Maps view. Click any marker or incident card to inspect & navigate.'
              : 'Select any GPS-pinned incident on the right to preview it in Google Maps, switch Street/Satellite, or launch Directions.'}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
            <input
              id="live-map-include-resolved"
              type="checkbox"
              checked={includeResolved}
              onChange={(e) => onToggleIncludeResolved && onToggleIncludeResolved(e.target.checked)}
            />
            Include Resolved / Closed
          </label>
          <select
            id="live-map-priority-filter"
            aria-label="Filter map pins by priority"
            className="select"
            style={{ width: 'auto', padding: '5px 10px', fontSize: 12 }}
            value={priorityFilter}
            onChange={(e) => onPriorityFilterChange && onPriorityFilterChange(e.target.value)}
          >
            <option value="">All Priorities</option>
            <option value="CRITICAL">CRITICAL</option>
            <option value="HIGH">HIGH</option>
            <option value="MEDIUM">MEDIUM</option>
            <option value="LOW">LOW</option>
          </select>
          <button
            type="button"
            className="btn"
            style={{
              padding: '5px 10px',
              fontSize: 12,
              background: mapLayer === 'm' ? 'var(--primary-soft)' : undefined,
            }}
            onClick={() => setMapLayer('m')}
          >
            Street
          </button>
          <button
            type="button"
            className="btn"
            style={{
              padding: '5px 10px',
              fontSize: 12,
              background: mapLayer === 'k' ? 'var(--primary-soft)' : undefined,
            }}
            onClick={() => setMapLayer('k')}
          >
            Satellite
          </button>
          {usingSdk && (
            <button
              type="button"
              className="btn"
              style={{ padding: '5px 10px', fontSize: 12 }}
              onClick={handleFitAll}
              disabled={pins.length === 0}
            >
              <Crosshair size={13} /> Fit All Pins
            </button>
          )}
          <button
            type="button"
            className="btn"
            style={{ padding: '5px 10px', fontSize: 12 }}
            onClick={() => onRefresh && onRefresh()}
            disabled={loading}
          >
            <RefreshCw size={13} /> {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Priority Legend & Live Totals */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12, fontSize: 12 }}>
        <span className="badge badge-critical">CRITICAL: {priorityCounts.CRITICAL}</span>
        <span className="badge badge-high">HIGH: {priorityCounts.HIGH}</span>
        <span className="badge badge-medium">MEDIUM: {priorityCounts.MEDIUM}</span>
        <span className="badge badge-green">LOW: {priorityCounts.LOW}</span>
      </div>

      <div className="grid-2-map">
        {/* Google Maps Viewport */}
        <div
          style={{
            position: 'relative',
            height: 390,
            borderRadius: 12,
            overflow: 'hidden',
            border: '1px solid var(--border-strong)',
            background: 'var(--bg-elev)',
          }}
        >
          {usingSdk ? (
            <div ref={gmapHostRef} style={{ width: '100%', height: '100%' }} />
          ) : (
            <>
              <iframe
                title={
                  activePin
                    ? `Google Maps — ${activePin.grievance_id}`
                    : 'Google Maps — Nanded District Live Incident Radar'
                }
                src={buildGoogleMapsEmbedUrl(embedLat, embedLng, mapLayer, effectiveEmbedZoom)}
                style={{ width: '100%', height: '100%', border: 0, display: 'block' }}
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
              />
              {activePin ? (
                <div
                  style={{
                    position: 'absolute',
                    left: 10,
                    bottom: 10,
                    background: 'rgba(15, 23, 42, 0.88)',
                    color: '#f8fafc',
                    padding: '6px 10px',
                    borderRadius: 8,
                    fontSize: 11.5,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    boxShadow: '0 4px 12px rgba(0,0,0,0.28)',
                  }}
                >
                  <MapPin size={13} color={priorityColor(activePin.priority)} />
                  <span>
                    <strong className="mono">{activePin.grievance_id}</strong> • {activePin.subcategory} (
                    {formatCoords(activePin.location_lat, activePin.location_lng)})
                  </span>
                </div>
              ) : (
                !loading && (
                  <div
                    style={{
                      position: 'absolute',
                      left: 10,
                      bottom: 10,
                      background: 'rgba(15, 23, 42, 0.86)',
                      color: '#f8fafc',
                      padding: '6px 11px',
                      borderRadius: 8,
                      fontSize: 11.5,
                    }}
                  >
                    Showing Nanded District in Google Maps — 0 active grievances with live GPS pins right now.
                  </div>
                )
              )}

              {activePin && (
                <div
                  style={{
                    position: 'absolute',
                    right: 10,
                    top: 10,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  <button
                    type="button"
                    className="btn"
                    style={{ width: 32, height: 32, padding: 0, justifyContent: 'center' }}
                    onClick={() => setEmbedZoom((z) => Math.min(20, z + 1))}
                    aria-label="Zoom in Google Map"
                  >
                    <Plus size={15} />
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ width: 32, height: 32, padding: 0, justifyContent: 'center' }}
                    onClick={() => setEmbedZoom((z) => Math.max(10, z - 1))}
                    aria-label="Zoom out Google Map"
                  >
                    <Minus size={15} />
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {/* Right Side: Focused Pin + Pinned Grievances List */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 390 }}>
          {activePin ? (
            <div
              style={{
                padding: 10,
                borderRadius: 10,
                background: 'var(--bg-elev)',
                border: '1px solid var(--border-strong)',
                fontSize: 12,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <strong className="mono">{activePin.grievance_id}</strong>
                <span className="badge badge-cyan">{activePin.priority} • {activePin.status}</span>
              </div>
              <div style={{ fontWeight: 600, marginTop: 4 }}>{activePin.subcategory}</div>
              <div style={{ color: 'var(--text-muted)', fontSize: 11.5, marginTop: 2 }}>
                {activePin.department_name} • {activePin.broad_location_taluka}
              </div>
              <div className="mono" style={{ fontSize: 11.5, color: 'var(--accent-cyan)', marginTop: 4 }}>
                {formatCoords(activePin.location_lat, activePin.location_lng)}
                {activePin.location_accuracy_m !== null &&
                  activePin.location_accuracy_m !== undefined &&
                  ` (±${Math.round(Number(activePin.location_accuracy_m))} m)`}
              </div>
              {activePin.location_label && (
                <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 3 }}>
                  {activePin.location_label}
                </div>
              )}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                <a
                  href={buildGoogleMapsUrl(activePin.location_lat, activePin.location_lng)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn"
                  style={{ padding: '4px 8px', fontSize: 11, textDecoration: 'none' }}
                >
                  <ExternalLink size={11} /> Google Maps
                </a>
                <a
                  href={buildDirectionsUrl(activePin.location_lat, activePin.location_lng)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-primary"
                  style={{ padding: '4px 8px', fontSize: 11, textDecoration: 'none' }}
                >
                  <Navigation size={11} /> Directions
                </a>
              </div>
            </div>
          ) : (
            <div
              style={{
                padding: 12,
                borderRadius: 10,
                background: 'var(--bg-elev)',
                border: '1px solid var(--border)',
                fontSize: 12,
                color: 'var(--text-muted)',
              }}
            >
              When citizens submit a grievance with <strong>Share Live Location</strong>, their exact GPS pins will appear here for Google Maps inspection and directions.
            </div>
          )}

          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              paddingRight: 2,
            }}
          >
            {pins.map((p) => {
              const isSel = p.grievance_id === (activePin?.grievance_id || selectedId);
              return (
                <button
                  key={p.grievance_id}
                  type="button"
                  onClick={() => handleFocusPin(p)}
                  style={{
                    textAlign: 'left',
                    padding: '8px 10px',
                    borderRadius: 8,
                    background: isSel ? 'var(--primary-soft)' : 'var(--bg-elev)',
                    border: isSel ? '1px solid var(--primary)' : '1px solid var(--border)',
                    color: 'var(--text)',
                    cursor: 'pointer',
                    fontSize: 11.5,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <span className="mono" style={{ fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: '999px',
                          background: priorityColor(p.priority),
                          display: 'inline-block',
                        }}
                      />
                      {p.grievance_id}
                    </span>
                    <span style={{ color: 'var(--text-dim)', fontSize: 10.5 }}>{p.status}</span>
                  </div>
                  <div style={{ fontWeight: 600, marginTop: 2 }}>{p.subcategory}</div>
                  <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                    {p.broad_location_taluka} •{' '}
                    {p.location_label ? p.location_label.slice(0, 46) : formatCoords(p.location_lat, p.location_lng)}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
