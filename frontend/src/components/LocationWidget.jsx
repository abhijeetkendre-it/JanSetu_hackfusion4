import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  LocateFixed,
  MapPin,
  Navigation,
  Radio,
  Trash2,
} from 'lucide-react';

export const GOOGLE_MAPS_API_KEY = (import.meta.env?.VITE_GOOGLE_MAPS_API_KEY || '').trim();

export function formatCoords(lat, lng) {
  if (lat === null || lat === undefined || lng === null || lng === undefined) return '';
  return `${Number(lat).toFixed(6)}, ${Number(lng).toFixed(6)}`;
}

export function buildGoogleMapsEmbedUrl(lat, lng, mapType = 'm', zoom = 17) {
  const nLat = Number(lat).toFixed(6);
  const nLng = Number(lng).toFixed(6);
  const tParam = mapType === 'k' ? 'k' : 'm';
  return `https://maps.google.com/maps?q=${nLat},${nLng}&z=${zoom}&t=${tParam}&output=embed`;
}

export function buildGoogleMapsUrl(lat, lng) {
  return `https://www.google.com/maps?q=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
}

export function buildDirectionsUrl(lat, lng) {
  return `https://www.google.com/maps/dir/?api=1&destination=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
}

export function parseCoordinatesInput(raw) {
  const text = (raw || '').trim();
  if (!text) return null;

  const patterns = [
    /[?&](?:q|query|ll)=(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i,
    /@(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/,
    /mlat=(-?\d+(?:\.\d+)?)[^0-9-]+mlon=(-?\d+(?:\.\d+)?)/i,
    /#map=\d+\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/i,
    /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/,
  ];

  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        return { lat: Number(lat.toFixed(7)), lng: Number(lng.toFixed(7)) };
      }
    }
  }
  return null;
}

async function reverseGeocodeCoords(lat, lng) {
  if (typeof fetch === 'undefined') return '';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    if (GOOGLE_MAPS_API_KEY) {
      const gUrl = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${encodeURIComponent(
        `${lat},${lng}`
      )}&key=${encodeURIComponent(GOOGLE_MAPS_API_KEY)}`;
      const gRes = await fetch(gUrl, { signal: controller.signal });
      if (gRes.ok) {
        const gData = await gRes.json().catch(() => null);
        const formatted = gData?.results?.[0]?.formatted_address;
        if (formatted) return formatted.slice(0, 240);
      }
    }
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
      lat
    )}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return '';
    const data = await res.json().catch(() => null);
    if (!data) return '';
    return (data.display_name || '').slice(0, 240);
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

export function LocationPreviewCard({
  lat,
  lng,
  accuracyM,
  label,
  capturedAt,
  source,
  title = 'Exact Incident Location',
  compact = false,
  showMap = true,
}) {
  const [copied, setCopied] = useState(false);
  const [mapVisible, setMapVisible] = useState(showMap);
  const [mapLayer, setMapLayer] = useState('m'); // 'm' = Google Street, 'k' = Google Satellite

  if (lat === null || lat === undefined || lng === null || lng === undefined) {
    return null;
  }

  const coordsText = formatCoords(lat, lng);
  const sourceLabel =
    source === 'GPS_LIVE'
      ? 'Live GPS'
      : source === 'MAP_PIN'
      ? 'Map Pin'
      : source === 'MANUAL_COORDS'
      ? 'Coordinates Pin'
      : 'Exact Location';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(coordsText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      style={{
        background: 'var(--bg-elev)',
        border: '1px solid var(--border-strong)',
        borderRadius: 10,
        padding: compact ? 10 : 12,
        fontSize: 12,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--accent-cyan)' }}>
          <MapPin size={14} />
          {title}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span className="badge badge-cyan">{sourceLabel}</span>
          {accuracyM !== null && accuracyM !== undefined && (
            <span className="badge badge-green">±{Math.round(Number(accuracyM))} m</span>
          )}
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
          marginTop: 8,
        }}
      >
        <div className="mono" style={{ fontWeight: 600, fontSize: 12.5 }}>
          {coordsText}
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn"
            style={{ padding: '3px 8px', fontSize: 11.5 }}
            onClick={handleCopy}
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          {mapVisible && (
            <>
              <button
                type="button"
                className="btn"
                style={{
                  padding: '3px 8px',
                  fontSize: 11.5,
                  background: mapLayer === 'm' ? 'var(--primary-soft)' : undefined,
                }}
                onClick={() => setMapLayer('m')}
                title="Google Maps Street View"
              >
                Street
              </button>
              <button
                type="button"
                className="btn"
                style={{
                  padding: '3px 8px',
                  fontSize: 11.5,
                  background: mapLayer === 'k' ? 'var(--primary-soft)' : undefined,
                }}
                onClick={() => setMapLayer('k')}
                title="Google Maps Satellite View"
              >
                Satellite
              </button>
            </>
          )}
          <button
            type="button"
            className="btn"
            style={{ padding: '3px 8px', fontSize: 11.5 }}
            onClick={() => setMapVisible((v) => !v)}
          >
            {mapVisible ? 'Hide Map' : 'Show Map'}
          </button>
        </div>
      </div>

      {label && (
        <div style={{ marginTop: 6, color: 'var(--text-muted)', lineHeight: 1.4 }}>
          <strong>Spot / Address:</strong> {label}
        </div>
      )}

      {capturedAt && (
        <div style={{ marginTop: 4, fontSize: 11, color: 'var(--text-dim)' }}>
          Captured: {capturedAt.slice(0, 19).replace('T', ' ')} UTC
        </div>
      )}

      {mapVisible && (
        <div style={{ marginTop: 8, borderRadius: 8, overflow: 'hidden', border: '1px solid var(--border)' }}>
          <iframe
            title={`Google Maps preview for ${coordsText}`}
            src={buildGoogleMapsEmbedUrl(lat, lng, mapLayer)}
            style={{ width: '100%', height: compact ? 165 : 220, border: 0, display: 'block' }}
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
          />
        </div>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        <a
          href={buildGoogleMapsUrl(lat, lng)}
          target="_blank"
          rel="noopener noreferrer"
          className="btn"
          style={{ padding: '4px 9px', fontSize: 11.5, textDecoration: 'none' }}
        >
          <ExternalLink size={12} />
          <span>Open in Google Maps</span>
        </a>
        <a
          href={buildDirectionsUrl(lat, lng)}
          target="_blank"
          rel="noopener noreferrer"
          className="btn"
          style={{ padding: '4px 9px', fontSize: 11.5, textDecoration: 'none' }}
        >
          <Navigation size={12} />
          <span>Directions</span>
        </a>
      </div>
    </div>
  );
}

export function LiveLocationPicker({ value, onChange, disabled = false }) {
  const [capturing, setCapturing] = useState(false);
  const [liveWatch, setLiveWatch] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [statusIsError, setStatusIsError] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [manualInput, setManualInput] = useState('');

  const watchIdRef = useRef(null);
  const labelRef = useRef(value?.label || '');
  const valueRef = useRef(value);

  useEffect(() => {
    valueRef.current = value;
    labelRef.current = value?.label || '';
  }, [value]);

  const stopWatch = () => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setLiveWatch(false);
  };

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const formatGeoError = (err) => {
    switch (err?.code) {
      case 1:
        return 'Location permission denied. Please allow location access in your browser site settings or paste coordinates below.';
      case 2:
        return 'Device location unavailable right now. Try moving near a window or paste a Google Maps link / coordinates.';
      case 3:
        return 'Location request timed out. Click Share Live Location again or enter coordinates manually.';
      default:
        return err?.message || 'Could not acquire live location.';
    }
  };

  const applyPosition = async (pos, source = 'GPS_LIVE') => {
    const lat = Number(pos.coords.latitude.toFixed(7));
    const lng = Number(pos.coords.longitude.toFixed(7));
    const acc = Number.isFinite(pos.coords.accuracy) ? Number(pos.coords.accuracy.toFixed(1)) : null;
    const capturedAt = new Date(pos.timestamp || Date.now()).toISOString();

    const initialPayload = {
      lat,
      lng,
      accuracy_m: acc,
      label: labelRef.current,
      captured_at: capturedAt,
      source,
    };
    onChange(initialPayload);
    setStatusIsError(false);
    setStatusMsg(
      acc !== null
        ? `Exact location captured (${formatCoords(lat, lng)}, accuracy ±${Math.round(acc)} m).`
        : `Exact location captured (${formatCoords(lat, lng)}).`
    );

    if (!labelRef.current) {
      const resolved = await reverseGeocodeCoords(lat, lng);
      const latest = valueRef.current;
      if (resolved && latest && latest.lat === lat && latest.lng === lng && !latest.label) {
        onChange({ ...latest, label: resolved });
      }
    }
  };

  const handleShareLiveLocation = () => {
    if (disabled) return;
    setStatusIsError(false);
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      setStatusIsError(true);
      setStatusMsg('Live GPS requires HTTPS or localhost (http://localhost:5173).');
      return;
    }
    if (!navigator.geolocation) {
      setStatusIsError(true);
      setStatusMsg('Browser geolocation is unavailable. You can still paste coordinates or a Google Maps link.');
      setShowManual(true);
      return;
    }

    setCapturing(true);
    setStatusMsg('Requesting exact GPS coordinates...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCapturing(false);
        applyPosition(pos, 'GPS_LIVE');
      },
      (err) => {
        setCapturing(false);
        setStatusIsError(true);
        setStatusMsg(formatGeoError(err));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const toggleLiveWatch = () => {
    if (disabled) return;
    if (liveWatch) {
      stopWatch();
      setStatusIsError(false);
      setStatusMsg('Live auto-update paused; latest coordinates locked.');
      return;
    }
    if (!navigator.geolocation) {
      setStatusIsError(true);
      setStatusMsg('Browser geolocation is unavailable.');
      return;
    }
    setStatusIsError(false);
    setStatusMsg('Live tracking active — refining exact GPS coordinates...');
    setLiveWatch(true);
    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        applyPosition(pos, 'GPS_LIVE');
      },
      (err) => {
        stopWatch();
        setStatusIsError(true);
        setStatusMsg(formatGeoError(err));
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
    );
  };

  const handleApplyManual = async () => {
    const parsed = parseCoordinatesInput(manualInput);
    if (!parsed) {
      setStatusIsError(true);
      setStatusMsg('Could not parse coordinates. Enter "19.1383, 77.3210" or paste a Google Maps / OpenStreetMap URL.');
      return;
    }
    stopWatch();
    const capturedAt = new Date().toISOString();
    onChange({
      lat: parsed.lat,
      lng: parsed.lng,
      accuracy_m: null,
      label: labelRef.current,
      captured_at: capturedAt,
      source: 'MANUAL_COORDS',
    });
    setStatusIsError(false);
    setStatusMsg(`Exact pin set to ${formatCoords(parsed.lat, parsed.lng)}.`);
    setManualInput('');
    setShowManual(false);

    if (!labelRef.current) {
      const resolved = await reverseGeocodeCoords(parsed.lat, parsed.lng);
      const latest = valueRef.current;
      if (resolved && latest && latest.lat === parsed.lat && latest.lng === parsed.lng && !latest.label) {
        onChange({ ...latest, label: resolved });
      }
    }
  };

  const handleClear = () => {
    stopWatch();
    onChange(null);
    setStatusMsg('');
    setStatusIsError(false);
  };

  return (
    <div
      style={{
        marginTop: 12,
        padding: 12,
        borderRadius: 10,
        background: 'var(--bg-elev)',
        border: '1px solid var(--border)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 12.5, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
            <MapPin size={15} color="var(--accent-cyan)" />
            <span>Exact Incident Location (Optional)</span>
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
            Share your live GPS spot so the assigned field officer can navigate to the exact place.
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className="btn"
            onClick={handleShareLiveLocation}
            disabled={disabled || capturing}
            style={{
              padding: '6px 11px',
              fontSize: 12,
              borderColor: value ? 'var(--cyan)' : undefined,
            }}
          >
            <LocateFixed size={14} color="var(--accent-cyan)" />
            <span>{capturing ? 'Locating...' : value ? 'Refresh Live Location' : 'Share Live Location'}</span>
          </button>

          <button
            type="button"
            className={`btn ${liveWatch ? 'btn-mic-active' : ''}`}
            onClick={toggleLiveWatch}
            disabled={disabled}
            title="Continuously refine live GPS position until paused or submitted"
            style={{ padding: '6px 10px', fontSize: 12 }}
          >
            <Radio size={13} />
            <span>{liveWatch ? 'Live Tracking On' : 'Live Auto-Update'}</span>
          </button>

          <button
            type="button"
            className="btn"
            onClick={() => setShowManual((v) => !v)}
            disabled={disabled}
            style={{ padding: '6px 10px', fontSize: 12 }}
          >
            {showManual ? 'Close Manual' : 'Paste Coords / Map Link'}
          </button>

          {value && (
            <button
              type="button"
              className="btn btn-danger"
              onClick={handleClear}
              disabled={disabled}
              style={{ padding: '6px 9px', fontSize: 12 }}
              title="Remove shared exact location"
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </div>

      {showManual && (
        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          <input
            id="intake-manual-coords"
            name="manual_coords"
            aria-label="Coordinates or Google Maps link"
            className="input mono"
            style={{ flex: 1, minWidth: 220, fontSize: 12 }}
            placeholder="e.g., 19.1383, 77.3210 or https://maps.google.com/?q=19.1383,77.3210"
            value={manualInput}
            onChange={(e) => setManualInput(e.target.value)}
            disabled={disabled}
          />
          <button
            type="button"
            className="btn btn-primary"
            style={{ padding: '6px 12px', fontSize: 12 }}
            onClick={handleApplyManual}
            disabled={disabled}
          >
            Apply Pin
          </button>
        </div>
      )}

      {statusMsg && (
        <div
          style={{
            marginTop: 8,
            fontSize: 11.5,
            color: statusIsError ? 'var(--accent-red)' : 'var(--accent-cyan)',
          }}
        >
          {statusMsg}
        </div>
      )}

      {value && (
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div>
            <label
              htmlFor="intake-location-label"
              style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}
            >
              Exact Landmark / Spot Description (auto-filled or editable)
            </label>
            <input
              id="intake-location-label"
              name="location_label"
              className="input"
              style={{ fontSize: 12 }}
              placeholder="e.g., Near Hanuman Mandir Gate, Main Road..."
              value={value.label || ''}
              onChange={(e) => onChange({ ...value, label: e.target.value })}
              disabled={disabled}
            />
          </div>

          <LocationPreviewCard
            lat={value.lat}
            lng={value.lng}
            accuracyM={value.accuracy_m}
            label={value.label}
            capturedAt={value.captured_at}
            source={value.source}
            title="Live Location Attached (Shared with Assigned Officer)"
            compact
          />
        </div>
      )}
    </div>
  );
}
