import { useEffect, useState } from 'react';
import { Camera, Check, CheckCircle2, FileText, MapPin, Search, Send } from 'lucide-react';
import { api } from '../api.js';
import { getTranslator } from '../translations.js';
import { LiveLocationPicker, LocationPreviewCard } from './LocationWidget.jsx';
import { EvidenceGallery, PhotoAttachmentWidget } from './PhotoAttachmentWidget.jsx';

const STATUS_FLOW = ['Submitted', 'In Progress', 'Resolved', 'Closed'];

function getStatusBadgeClass(status) {
  if (status === 'Resolved' || status === 'Closed') return 'badge-green';
  if (status === 'In Progress') return 'badge-cyan';
  return 'badge-medium';
}

export default function PublicPortal({ authUser, initialTrackId = '', refreshSignal }) {
  const t = getTranslator();
  const [trackId, setTrackId] = useState('');
  const [tracked, setTracked] = useState(null);
  const [trackedNotifs, setTrackedNotifs] = useState([]);
  const [trackLoading, setTrackLoading] = useState(false);
  const [trackError, setTrackError] = useState('');
  const [fbRating, setFbRating] = useState('Satisfied');
  const [fbComment, setFbComment] = useState('');
  const [fbToken, setFbToken] = useState('');
  const [fbMsg, setFbMsg] = useState('');
  const [myCases, setMyCases] = useState([]);
  const [myLoading, setMyLoading] = useState(false);
  const [showLocationUpdater, setShowLocationUpdater] = useState(false);
  const [pendingLocation, setPendingLocation] = useState(null);
  const [locBusy, setLocBusy] = useState(false);
  const [locMsg, setLocMsg] = useState('');
  const [trackedAttachments, setTrackedAttachments] = useState([]);
  const [showPhotoUploader, setShowPhotoUploader] = useState(false);
  const [pendingPhotos, setPendingPhotos] = useState([]);
  const [photoBusy, setPhotoBusy] = useState(false);

  const isCitizen = Boolean(authUser?.is_citizen);

  useEffect(() => {
    if (!isCitizen) {
      setMyCases([]);
      return;
    }
    let active = true;
    setMyLoading(true);
    api
      .getMyGrievances()
      .then((res) => {
        if (active) setMyCases(res.grievances || []);
      })
      .catch(() => {
        if (active) setMyCases([]);
      })
      .finally(() => {
        if (active) setMyLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isCitizen, refreshSignal]);

  useEffect(() => {
    if (initialTrackId) {
      lookupGrievance(initialTrackId);
    }
  }, [initialTrackId]);

  const lookupGrievance = async (gidRaw) => {
    const gid = gidRaw.trim().toUpperCase();
    if (!gid) return;
    setTrackId(gid);
    setTrackLoading(true);
    setTrackError('');
    setFbMsg('');
    setLocMsg('');
    setShowLocationUpdater(false);
    setPendingLocation(null);
    setShowPhotoUploader(false);
    setPendingPhotos([]);
    try {
      const res = await api.getGrievanceDetail(gid, 'public');
      setTracked(res.grievance);
      setTrackedNotifs(res.citizen_notifications || []);
      let savedTok = '';
      try {
        const savedTokens = JSON.parse(sessionStorage.getItem('jansetu_tracking_tokens') || '{}');
        savedTok = savedTokens[gid] || '';
        setFbToken(savedTok);
      } catch {
        setFbToken('');
      }
      if (res.attachments && res.attachments.length > 0) {
        setTrackedAttachments(res.attachments);
      } else if ((res.attachment_count || 0) > 0 && (isCitizen || savedTok)) {
        try {
          const attRes = await api.listGrievanceAttachments(gid, savedTok);
          setTrackedAttachments(attRes.attachments || []);
        } catch {
          setTrackedAttachments([]);
        }
      } else {
        setTrackedAttachments([]);
      }
    } catch (err) {
      setTracked(null);
      setTrackedNotifs([]);
      setTrackedAttachments([]);
      setTrackError(err.message || `Could not find grievance ${gid}`);
    } finally {
      setTrackLoading(false);
    }
  };

  const handleTrackLookup = async (e) => {
    e.preventDefault();
    await lookupGrievance(trackId);
  };

  const handleFeedbackSubmit = async (e) => {
    e.preventDefault();
    if (!tracked) return;
    setTrackError('');
    setFbMsg('');
    try {
      const res = await api.submitFeedback(tracked.grievance_id, fbRating, fbComment, fbToken);
      setTracked(res.grievance);
      setFbComment('');
      setFbMsg('Thank you! Your feedback has been recorded.');
    } catch (err) {
      setTrackError(err.message || 'Failed to submit feedback.');
    }
  };

  const handleUpdateTrackedLocation = async () => {
    if (!tracked || !pendingLocation || locBusy) return;
    setTrackError('');
    setLocMsg('');
    setLocBusy(true);
    try {
      const res = await api.updateGrievanceLocation(tracked.grievance_id, {
        location_lat: pendingLocation.lat,
        location_lng: pendingLocation.lng,
        location_accuracy_m: pendingLocation.accuracy_m ?? null,
        location_label: pendingLocation.label || '',
        location_captured_at: pendingLocation.captured_at || '',
        location_source: pendingLocation.source || 'GPS_LIVE',
        tracking_token: fbToken || '',
      });
      setTracked(res.grievance);
      setShowLocationUpdater(false);
      setPendingLocation(null);
      setLocMsg('Exact incident location updated and shared with the assigned officer.');
    } catch (err) {
      setTrackError(err.message || 'Could not update exact location.');
    } finally {
      setLocBusy(false);
    }
  };

  const handleUploadTrackedPhotos = async () => {
    if (!tracked || pendingPhotos.length === 0 || photoBusy) return;
    setTrackError('');
    setLocMsg('');
    setPhotoBusy(true);
    try {
      for (const item of pendingPhotos) {
        await api.uploadGrievanceAttachment(
          tracked.grievance_id,
          item.file,
          item.capture_source,
          fbToken || ''
        );
      }
      pendingPhotos.forEach((it) => {
        if (it.previewUrl) URL.revokeObjectURL(it.previewUrl);
      });
      setPendingPhotos([]);
      setShowPhotoUploader(false);
      const attRes = await api.listGrievanceAttachments(tracked.grievance_id, fbToken || '');
      setTrackedAttachments(attRes.attachments || []);
      setTracked((prev) => (prev ? { ...prev, attachment_count: attRes.attachment_count } : prev));
      setLocMsg('Evidence photo(s) uploaded and verified with SHA-256.');
    } catch (err) {
      setTrackError(err.message || 'Could not upload evidence photos.');
    } finally {
      setPhotoBusy(false);
    }
  };

  return (
    <div style={{ maxWidth: 820, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <Search size={18} color="var(--accent-blue)" />
              {t('trackTitle')}
            </h3>
            <div className="card-subtitle">
              {t('trackSubtitle')}
            </div>
          </div>
        </div>

        <form onSubmit={handleTrackLookup} style={{ display: 'flex', gap: 8, maxWidth: 480 }}>
          <div style={{ position: 'relative', flex: 1 }}>
            <Search size={14} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--text-dim)' }} />
            <input
              id="track-grievance-id"
              name="grievance_id"
              aria-label={t('trackPlaceholder')}
              className="input mono"
              style={{ paddingLeft: 32 }}
              placeholder={t('trackPlaceholder')}
              value={trackId}
              onChange={(e) => setTrackId(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary" disabled={trackLoading}>
            {trackLoading ? t('checking') : t('trackBtn')}
          </button>
        </form>

        {trackError && (
          <div className="alert-box alert-error" style={{ marginTop: 12 }}>
            {trackError}
          </div>
        )}
        {fbMsg && (
          <div className="alert-box alert-ok" style={{ marginTop: 12 }}>
            <CheckCircle2 size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            {fbMsg}
          </div>
        )}
        {locMsg && (
          <div className="alert-box alert-ok" style={{ marginTop: 12 }}>
            <CheckCircle2 size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            {locMsg}
          </div>
        )}

        {tracked && (() => {
          const currentIdx = Math.max(0, STATUS_FLOW.indexOf(tracked.status));
          return (
          <div
            className="surface-box"
            style={{
              marginTop: 16,
              fontSize: 12.5,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
              <span style={{ fontSize: 13.5 }}>
                <strong className="mono">{tracked.grievance_id}</strong> • {tracked.category} ({tracked.subcategory})
              </span>
              <span className={`badge ${getStatusBadgeClass(tracked.status)}`}>{tracked.status}</span>
            </div>

            {/* Visual Status Lifecycle Stepper */}
            <div className="stepper" style={{ marginBottom: 12 }}>
              {STATUS_FLOW.map((stepLabel, idx) => {
                const isDone = idx < currentIdx || (idx === currentIdx && (tracked.status === 'Resolved' || tracked.status === 'Closed'));
                const isCurrent = idx === currentIdx && !isDone;
                return (
                  <div
                    key={stepLabel}
                    className={`stepper-step ${isDone ? 'done' : isCurrent ? 'active' : ''}`}
                    style={{ padding: '7px 10px', fontSize: 12 }}
                  >
                    <span className="stepper-dot" style={{ width: 20, height: 20, fontSize: 11 }}>
                      {isDone ? <Check size={12} /> : idx + 1}
                    </span>
                    <span>{stepLabel}</span>
                  </div>
                );
              })}
            </div>

            <div style={{ color: 'var(--text)', marginBottom: 10, lineHeight: 1.5 }}>{tracked.complaint_text}</div>

            <div className="kv-grid" style={{ background: 'var(--bg-card)' }}>
              <div className="kv-item">
                <span className="kv-label">Assigned Department</span>
                <span className="kv-value">{tracked.department_name}</span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Taluka</span>
                <span className="kv-value">{tracked.broad_location_taluka}</span>
              </div>
              <div className="kv-item">
                <span className="kv-label">SLA Due Date</span>
                <span className="kv-value">
                  <span className="mono">{tracked.sla_info?.due_date}</span> ({tracked.sla_info?.sla_state})
                </span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Citizen Feedback</span>
                <span className="kv-value">{tracked.citizen_feedback}</span>
              </div>
              {(tracked.has_exact_location || (tracked.attachment_count || 0) > 0) && (
                <div className="kv-item" style={{ gridColumn: '1 / -1', flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                  {tracked.has_exact_location && (
                    <span className="badge badge-cyan">
                      <MapPin size={11} /> Exact GPS Shared with Officer
                    </span>
                  )}
                  {(tracked.attachment_count || 0) > 0 && (
                    <span className="badge badge-medium">
                      <Camera size={11} /> {tracked.attachment_count} Evidence Photo{tracked.attachment_count === 1 ? '' : 's'}
                    </span>
                  )}
                </div>
              )}
            </div>
            {tracked.location_lat != null && tracked.location_lng != null && (
              <div style={{ marginTop: 10 }}>
                <LocationPreviewCard
                  lat={tracked.location_lat}
                  lng={tracked.location_lng}
                  accuracyM={tracked.location_accuracy_m}
                  label={tracked.location_label}
                  capturedAt={tracked.location_captured_at}
                  source={tracked.location_source}
                  title="Your Shared Incident Location"
                  compact
                />
              </div>
            )}
            {trackedAttachments.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <EvidenceGallery
                  grievanceId={tracked.grievance_id}
                  attachments={trackedAttachments}
                  trackingToken={fbToken}
                  title="Your Submitted Evidence Photos"
                />
              </div>
            )}
            {(tracked.status === 'Submitted' || tracked.status === 'In Progress') && (isCitizen || fbToken) && (
              <div style={{ marginTop: 10 }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '5px 10px', fontSize: 12 }}
                    onClick={() => setShowLocationUpdater((v) => !v)}
                  >
                    <MapPin size={13} color="var(--accent-cyan)" />
                    <span>{showLocationUpdater ? 'Hide Live Location Update' : tracked.has_exact_location ? 'Update Live Location' : 'Share Live Location'}</span>
                  </button>
                  {(tracked.attachment_count || 0) < 3 && (
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: '5px 10px', fontSize: 12 }}
                      onClick={() => setShowPhotoUploader((v) => !v)}
                    >
                      <Camera size={13} color="var(--accent-blue)" />
                      <span>{showPhotoUploader ? 'Hide Photo Upload' : 'Attach / Capture Photo'}</span>
                    </button>
                  )}
                </div>
                {showLocationUpdater && (
                  <div style={{ marginTop: 8 }}>
                    <LiveLocationPicker value={pendingLocation} onChange={setPendingLocation} disabled={locBusy} />
                    {pendingLocation && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ marginTop: 8 }}
                        onClick={handleUpdateTrackedLocation}
                        disabled={locBusy}
                      >
                        <Send size={14} />
                        <span>{locBusy ? 'Sending...' : 'Send Exact Location to Officer'}</span>
                      </button>
                    )}
                  </div>
                )}
                {showPhotoUploader && (
                  <div style={{ marginTop: 8 }}>
                    <PhotoAttachmentWidget
                      items={pendingPhotos}
                      onChange={setPendingPhotos}
                      maxFiles={Math.max(1, 3 - (tracked.attachment_count || 0))}
                      disabled={photoBusy}
                    />
                    {pendingPhotos.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ marginTop: 8 }}
                        onClick={handleUploadTrackedPhotos}
                        disabled={photoBusy}
                      >
                        <Send size={14} />
                        <span>{photoBusy ? 'Uploading...' : 'Upload Evidence Photo(s)'}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
            {tracked.resolution_text && (
              <div style={{ marginTop: 8, color: 'var(--accent-green)' }}>
                <strong>Resolution Note:</strong> {tracked.resolution_text}
              </div>
            )}

            {trackedNotifs.length > 0 && (
              <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent-cyan)', marginBottom: 6 }}>
                  Status Update Notifications ({trackedNotifs.length})
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {trackedNotifs.map((cn) => (
                    <div
                      key={cn.notification_id}
                      style={{
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: 'var(--bg)',
                        border: '1px solid var(--border)',
                        fontSize: 11.5,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                        <strong>{cn.subject}</strong>
                        <span className="mono" style={{ color: 'var(--text-dim)' }}>
                          {cn.channel} • {cn.delivery_status} • {cn.created_at?.slice(0, 16).replace('T', ' ')}
                        </span>
                      </div>
                      <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>{cn.message}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(tracked.status === 'Resolved' || tracked.status === 'Closed') && (
              <form
                onSubmit={handleFeedbackSubmit}
                style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border)' }}
              >
                <select
                  id="track-fb-rating"
                  name="rating"
                  aria-label="Feedback rating"
                  className="select"
                  style={{ width: 170 }}
                  value={fbRating}
                  onChange={(e) => setFbRating(e.target.value)}
                >
                  <option value="Satisfied">Satisfied</option>
                  <option value="Partially Satisfied">Partially Satisfied</option>
                  <option value="Needs Follow-Up">Needs Follow-Up</option>
                </select>
                <input
                  id="track-fb-token"
                  name="tracking_token"
                  aria-label="Receipt token"
                  className="input mono"
                  style={{ width: 170 }}
                  placeholder="Receipt token (TRK-...)"
                  value={fbToken}
                  onChange={(e) => setFbToken(e.target.value)}
                />
                <input
                  id="track-fb-comment"
                  name="comment"
                  aria-label="Optional feedback comment"
                  className="input"
                  style={{ flex: 1, minWidth: 180 }}
                  placeholder="Optional feedback comment..."
                  value={fbComment}
                  onChange={(e) => setFbComment(e.target.value)}
                />
                <button type="submit" className="btn btn-success">
                  Submit Feedback
                </button>
              </form>
            )}
          </div>
          );
        })()}
      </div>

      {isCitizen && (
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <FileText size={18} color="var(--accent-blue)" />
              {t('myGrievances')}
            </h3>
            <span className="badge badge-cyan">{authUser.email}</span>
          </div>
          {myLoading ? (
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Loading your grievances...</div>
          ) : myCases.length === 0 ? (
            <div className="empty-state">
              No grievances submitted under <strong>{authUser.email}</strong> yet.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {myCases.map((g) => (
                <div
                  key={g.grievance_id}
                  onClick={() => lookupGrievance(g.grievance_id)}
                  className="case-list-item"
                  style={{ cursor: 'pointer' }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>
                      <span className="mono">{g.grievance_id}</span> • {g.category} ({g.subcategory})
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                      {g.department_name} • Due {g.sla_info?.due_date}
                    </div>
                  </div>
                  <span className={`badge ${getStatusBadgeClass(g.status)}`}>{g.status}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
