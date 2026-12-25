import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Download,
  ImagePlus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import { api } from '../api.js';

const MAX_DIMENSION = 1600;
const JPEG_QUALITY = 0.82;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export async function compressImageToJpeg(fileOrBlob, baseName = 'evidence.jpg') {
  if (typeof document === 'undefined') return fileOrBlob;
  const imgUrl = URL.createObjectURL(fileOrBlob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = imgUrl;
    });
    const ratio = Math.min(1, MAX_DIMENSION / Math.max(img.width || 1, img.height || 1));
    const targetW = Math.max(1, Math.round((img.width || 1) * ratio));
    const targetH = Math.max(1, Math.round((img.height || 1) * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return fileOrBlob;
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const outBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
    if (!outBlob) return fileOrBlob;
    const cleanBase = (baseName || 'evidence').replace(/\.[^.]+$/, '');
    return new File([outBlob], `${cleanBase}.jpg`, { type: 'image/jpeg' });
  } catch {
    return fileOrBlob;
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}

export function PhotoAttachmentWidget({ items = [], onChange, maxFiles = 3, disabled = false }) {
  const fileInputRef = useRef(null);
  const mobileCamRef = useRef(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [facingMode, setFacingMode] = useState('environment');
  const [cameraError, setCameraError] = useState('');
  const [processing, setProcessing] = useState(false);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraOpen(false);
  };

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, []);

  const startCamera = async (mode = facingMode) => {
    if (disabled || items.length >= maxFiles) return;
    setCameraError('');
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      setCameraError('Live camera requires HTTPS or localhost (http://localhost:5173).');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Browser live camera API unavailable — opening device camera / file picker instead.');
      if (mobileCamRef.current) mobileCamRef.current.click();
      return;
    }
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: mode }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 40);
    } catch (err) {
      setCameraError(
        err?.name === 'NotAllowedError'
          ? 'Camera permission denied. Allow camera access in browser settings or upload an image file.'
          : `Could not start live camera (${err?.message || 'unavailable'}). You can upload an image instead.`
      );
    }
  };

  const handleFilesSelected = async (fileList, source = 'FILE_UPLOAD') => {
    if (!fileList || fileList.length === 0 || disabled) return;
    setCameraError('');
    setProcessing(true);
    try {
      const remaining = Math.max(0, maxFiles - items.length);
      const picked = Array.from(fileList).slice(0, remaining);
      const nextAdded = [];
      for (const f of picked) {
        if (f.type && !ALLOWED_TYPES.has(f.type) && !f.type.startsWith('image/')) {
          setCameraError('Only JPEG, PNG, and WEBP images are supported.');
          continue;
        }
        const compressed = await compressImageToJpeg(f, f.name || 'evidence.jpg');
        if (compressed.size > 3 * 1024 * 1024) {
          setCameraError('One image is still larger than 3 MB after compression.');
          continue;
        }
        nextAdded.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          file: compressed,
          previewUrl: URL.createObjectURL(compressed),
          capture_source: source,
          file_name: compressed.name || f.name || 'evidence.jpg',
          file_size: compressed.size,
        });
      }
      if (nextAdded.length > 0) {
        onChange([...items, ...nextAdded]);
      }
    } finally {
      setProcessing(false);
    }
  };

  const handleCaptureSnapshot = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    setProcessing(true);
    try {
      const ratio = Math.min(1, MAX_DIMENSION / Math.max(video.videoWidth, video.videoHeight));
      const w = Math.max(1, Math.round(video.videoWidth * ratio));
      const h = Math.max(1, Math.round(video.videoHeight * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0, w, h);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
      if (!blob) return;
      const fname = `live_photo_${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`;
      const file = new File([blob], fname, { type: 'image/jpeg' });
      onChange([
        ...items,
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          file,
          previewUrl: URL.createObjectURL(file),
          capture_source: 'LIVE_CAMERA',
          file_name: fname,
          file_size: file.size,
        },
      ]);
      stopCamera();
    } finally {
      setProcessing(false);
    }
  };

  const handleRemove = (id) => {
    const target = items.find((it) => it.id === id);
    if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
    onChange(items.filter((it) => it.id !== id));
  };

  const atLimit = items.length >= maxFiles;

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
            <Camera size={15} color="var(--accent-blue)" />
            <span>Evidence Photos / Live Camera (Optional — {items.length}/{maxFiles})</span>
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
            Attach spot photos or snap a live picture. EXIF metadata is stripped automatically and stored with SHA-256 verification.
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => {
              handleFilesSelected(e.target.files, 'FILE_UPLOAD');
              e.target.value = '';
            }}
          />
          <input
            ref={mobileCamRef}
            type="file"
            accept="image/*"
            capture="environment"
            style={{ display: 'none' }}
            onChange={(e) => {
              handleFilesSelected(e.target.files, 'LIVE_CAMERA');
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="btn"
            style={{ padding: '6px 10px', fontSize: 12 }}
            disabled={disabled || processing || atLimit}
            onClick={() => fileInputRef.current?.click()}
          >
            <ImagePlus size={14} />
            <span>{processing ? 'Processing...' : 'Upload Image'}</span>
          </button>
          <button
            type="button"
            className={`btn ${cameraOpen ? 'btn-mic-active' : ''}`}
            style={{ padding: '6px 10px', fontSize: 12 }}
            disabled={disabled || processing || atLimit}
            onClick={() => (cameraOpen ? stopCamera() : startCamera(facingMode))}
          >
            <Camera size={14} />
            <span>{cameraOpen ? 'Close Camera' : 'Take Live Photo'}</span>
          </button>
        </div>
      </div>

      {cameraError && (
        <div style={{ marginTop: 8, fontSize: 11.5, color: 'var(--accent-red)' }}>{cameraError}</div>
      )}

      {cameraOpen && (
        <div
          style={{
            marginTop: 10,
            padding: 10,
            borderRadius: 10,
            background: '#0f172a',
            border: '1px solid var(--border-strong)',
          }}
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            style={{
              width: '100%',
              maxHeight: 280,
              borderRadius: 8,
              background: '#000',
              objectFit: 'cover',
              display: 'block',
            }}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn"
              style={{ padding: '5px 10px', fontSize: 12 }}
              onClick={() => {
                const next = facingMode === 'environment' ? 'user' : 'environment';
                setFacingMode(next);
                startCamera(next);
              }}
            >
              <RefreshCw size={13} /> Switch Camera
            </button>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn"
                style={{ padding: '5px 10px', fontSize: 12 }}
                onClick={stopCamera}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-success"
                style={{ padding: '6px 14px', fontSize: 12 }}
                onClick={handleCaptureSnapshot}
                disabled={processing}
              >
                <Camera size={14} /> Capture Photo
              </button>
            </div>
          </div>
        </div>
      )}

      {items.length > 0 && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(145px, 1fr))',
            gap: 10,
            marginTop: 10,
          }}
        >
          {items.map((it) => (
            <div
              key={it.id}
              style={{
                borderRadius: 8,
                overflow: 'hidden',
                border: '1px solid var(--border-strong)',
                background: 'var(--bg)',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <img
                src={it.previewUrl}
                alt={it.file_name}
                style={{ width: '100%', height: 96, objectFit: 'cover', display: 'block' }}
              />
              <div style={{ padding: '6px 8px', fontSize: 11 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                  <span className={`badge ${it.capture_source === 'LIVE_CAMERA' ? 'badge-cyan' : 'badge-medium'}`} style={{ fontSize: 9.5 }}>
                    {it.capture_source === 'LIVE_CAMERA' ? 'Live Photo' : 'Uploaded'}
                  </span>
                  <button
                    type="button"
                    className="btn btn-danger"
                    style={{ padding: '2px 6px', fontSize: 10 }}
                    onClick={() => handleRemove(it.id)}
                    disabled={disabled}
                    aria-label={`Remove ${it.file_name}`}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
                <div style={{ color: 'var(--text-dim)', marginTop: 4 }}>{formatBytes(it.file_size)}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function EvidenceGallery({
  grievanceId,
  attachments = [],
  trackingToken = '',
  title = 'Citizen Evidence Photos',
}) {
  const [blobMap, setBlobMap] = useState({});
  const [lightboxAtt, setLightboxAtt] = useState(null);

  useEffect(() => {
    if (!grievanceId || !attachments || attachments.length === 0) {
      setBlobMap({});
      return;
    }
    let active = true;
    const createdUrls = [];

    Promise.all(
      attachments.map(async (att) => {
        try {
          const url = await api.fetchAttachmentBlobUrl(grievanceId, att.attachment_id, trackingToken);
          createdUrls.push(url);
          return [att.attachment_id, url];
        } catch {
          return [att.attachment_id, ''];
        }
      })
    ).then((entries) => {
      if (!active) {
        createdUrls.forEach((u) => URL.revokeObjectURL(u));
        return;
      }
      setBlobMap(Object.fromEntries(entries));
    });

    return () => {
      active = false;
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [grievanceId, attachments, trackingToken]);

  if (!attachments || attachments.length === 0) return null;

  return (
    <div
      style={{
        background: 'var(--bg-elev)',
        border: '1px solid var(--border-strong)',
        borderRadius: 10,
        padding: 12,
        marginBottom: 12,
        fontSize: 12,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 6 }}>
        <span style={{ fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--accent-blue)' }}>
          <Camera size={14} />
          {title} ({attachments.length})
        </span>
        <span className="badge badge-green" style={{ fontSize: 10.5 }}>
          <ShieldCheck size={11} /> SHA-256 Verified • EXIF Stripped
        </span>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
        {attachments.map((att) => {
          const imgUrl = blobMap[att.attachment_id];
          return (
            <div
              key={att.attachment_id}
              style={{
                borderRadius: 8,
                overflow: 'hidden',
                border: '1px solid var(--border)',
                background: 'var(--bg)',
              }}
            >
              {imgUrl ? (
                <button
                  type="button"
                  onClick={() => setLightboxAtt(att)}
                  style={{ display: 'block', width: '100%', padding: 0, border: 0, cursor: 'zoom-in', background: 'transparent' }}
                  title="Click to zoom evidence photo"
                >
                  <img
                    src={imgUrl}
                    alt={att.file_name}
                    style={{ width: '100%', height: 110, objectFit: 'cover', display: 'block' }}
                  />
                </button>
              ) : (
                <div style={{ height: 110, display: 'grid', placeItems: 'center', color: 'var(--text-dim)', fontSize: 11 }}>
                  Loading photo...
                </div>
              )}
              <div style={{ padding: '7px 8px', fontSize: 11 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                  <span className={`badge ${att.capture_source === 'LIVE_CAMERA' ? 'badge-cyan' : 'badge-medium'}`} style={{ fontSize: 9.5 }}>
                    {att.capture_source === 'LIVE_CAMERA' ? 'Live Camera' : 'Uploaded'}
                  </span>
                  <span style={{ color: 'var(--text-dim)' }}>{formatBytes(att.file_size)}</span>
                </div>
                <div className="mono" style={{ fontSize: 10, color: 'var(--text-dim)', marginTop: 4 }}>
                  SHA256: {att.sha256_hash?.slice(0, 12)}…
                </div>
                {imgUrl && (
                  <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: '2px 7px', fontSize: 10.5 }}
                      onClick={() => setLightboxAtt(att)}
                    >
                      <ZoomIn size={11} /> View
                    </button>
                    <a
                      href={imgUrl}
                      download={att.file_name}
                      className="btn"
                      style={{ padding: '2px 7px', fontSize: 10.5, textDecoration: 'none' }}
                    >
                      <Download size={11} /> Save
                    </a>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {lightboxAtt && blobMap[lightboxAtt.attachment_id] && (
        <div
          onClick={() => setLightboxAtt(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.85)',
            zIndex: 9999,
            display: 'grid',
            placeItems: 'center',
            padding: 20,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: 880,
              width: '100%',
              background: 'var(--bg-card)',
              borderRadius: 12,
              border: '1px solid var(--border-strong)',
              padding: 14,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, gap: 10 }}>
              <div>
                <strong className="mono">{lightboxAtt.attachment_id}</strong> • {lightboxAtt.file_name} (
                {lightboxAtt.capture_source === 'LIVE_CAMERA' ? 'Live Camera' : 'Uploaded'})
              </div>
              <button type="button" className="btn" onClick={() => setLightboxAtt(null)}>
                <X size={14} /> Close
              </button>
            </div>
            <img
              src={blobMap[lightboxAtt.attachment_id]}
              alt={lightboxAtt.file_name}
              style={{ width: '100%', maxHeight: '72vh', objectFit: 'contain', borderRadius: 8, background: '#000' }}
            />
            <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 8, wordBreak: 'break-all' }}>
              SHA-256 Integrity Digest: {lightboxAtt.sha256_hash}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
