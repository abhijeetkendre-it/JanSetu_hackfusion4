import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  Info,
  MapPin,
  Search,
  Send,
} from 'lucide-react';
import { api } from '../api.js';
import { getTranslator } from '../translations.js';
import { LiveLocationPicker } from './LocationWidget.jsx';
import { EvidenceGallery, PhotoAttachmentWidget } from './PhotoAttachmentWidget.jsx';

const STATUS_META = {
  Submitted: {
    label: 'Submitted',
    badgeClass: 'badge-medium',
    plainDesc: 'Your grievance has been recorded and routed to the responsible department for initial review.',
    nextStep: 'Await department triage. If needed, you can still attach evidence photos or share an exact location below.',
  },
  'In Progress': {
    label: 'Under Review / In Progress',
    badgeClass: 'badge-cyan',
    plainDesc: 'An authorized department officer has picked up the grievance and is coordinating review or field action.',
    nextStep: 'No action needed right now. Check back here for updates before the target SLA date.',
  },
  Resolved: {
    label: 'Resolved',
    badgeClass: 'badge-green',
    plainDesc: 'The department has recorded a resolution summary for this grievance.',
    nextStep: 'Read the resolution note below and share your feedback so the case can be confirmed or flagged for follow-up.',
  },
  Closed: {
    label: 'Closed',
    badgeClass: 'badge-green',
    plainDesc: 'This grievance is closed after resolution.',
    nextStep: 'If you have not submitted feedback yet, you may still record your satisfaction rating below.',
  },
};

function getStatusMeta(status) {
  return STATUS_META[status] || STATUS_META.Submitted;
}

function buildVerticalTimeline(tracked, notifications) {
  const status = tracked.status || 'Submitted';
  const isInProgressOrLater = status === 'In Progress' || status === 'Resolved' || status === 'Closed';
  const isResolvedOrClosed = status === 'Resolved' || status === 'Closed';
  const isClosed = status === 'Closed';

  const latestNotif = notifications[0] || null;
  const assignNotif = notifications.find((n) => n.event_type === 'DEPARTMENT_ASSIGNED' || n.event_type === 'STATUS_UPDATED');
  const resolvedNotif = notifications.find((n) => n.event_type === 'GRIEVANCE_RESOLVED');
  const closedNotif = notifications.find((n) => n.event_type === 'GRIEVANCE_CLOSED');

  return [
    {
      key: 'submitted',
      title: 'Submitted',
      state: status === 'Submitted' ? 'active' : 'done',
      date: tracked.submission_date || '',
      summary: `Logged under ${tracked.department_name || 'assigned department'} (${tracked.broad_location_taluka || 'district'}).`,
    },
    {
      key: 'review',
      title: 'Under Review & Assigned',
      state: isResolvedOrClosed ? 'done' : status === 'In Progress' ? 'active' : 'pending',
      date: assignNotif?.created_at ? assignNotif.created_at.slice(0, 10) : '',
      summary: isInProgressOrLater
        ? `Under active handling by ${tracked.department_name || 'department team'}.`
        : 'Pending department assignment and field scheduling.',
    },
    {
      key: 'resolved',
      title: 'Resolved',
      state: isClosed ? 'done' : status === 'Resolved' ? 'active' : 'pending',
      date: tracked.resolution_date || (resolvedNotif?.created_at ? resolvedNotif.created_at.slice(0, 10) : ''),
      summary: isResolvedOrClosed
        ? tracked.resolution_text || 'Department recorded resolution completion.'
        : `Target resolution date: ${tracked.sla_info?.due_date || 'Pending SLA schedule'}.`,
    },
    {
      key: 'closed',
      title: 'Closed',
      state: isClosed ? 'done' : 'pending',
      date: isClosed ? (closedNotif?.created_at ? closedNotif.created_at.slice(0, 10) : tracked.resolution_date || '') : '',
      summary: isClosed
        ? 'Case formally closed.'
        : latestNotif && !isResolvedOrClosed
        ? `Latest update: ${latestNotif.subject}`
        : 'Case closes once resolution is confirmed.',
    },
  ];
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
    if (!gid) {
      setTrackError('Enter a Reference ID such as GRV-00001.');
      return;
    }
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
      setTrackError(err.message || `Could not find grievance ${gid}.`);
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
      setFbMsg('Thank you. Your feedback has been recorded.');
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
      setLocMsg('Evidence photo(s) uploaded and verified.');
    } catch (err) {
      setTrackError(err.message || 'Could not upload evidence photos.');
    } finally {
      setPhotoBusy(false);
    }
  };

  const statusMeta = tracked ? getStatusMeta(tracked.status) : null;
  const timelineSteps = tracked ? buildVerticalTimeline(tracked, trackedNotifs) : [];
  const latestUpdateText = tracked
    ? trackedNotifs[0]?.subject ||
      (tracked.resolution_text ? `Resolution: ${tracked.resolution_text}` : statusMeta.plainDesc)
    : '';

  return (
    <div style={{ maxWidth: 840, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="card">
        <div className="card-header">
          <div>
            <h1 className="page-h1" style={{ fontSize: '1.35rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Search size={19} color="var(--accent-blue)" />
              <span>{t('trackTitle')}</span>
            </h1>
            <p className="card-subtitle">
              {t('trackSubtitle')}
            </p>
          </div>
        </div>

        <form onSubmit={handleTrackLookup} style={{ display: 'flex', flexWrap: 'wrap', gap: 8, maxWidth: 520 }}>
          <div style={{ position: 'relative', flex: '1 1 220px' }}>
            <Search size={14} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--text-dim)' }} />
            <input
              id="track-grievance-id"
              name="grievance_id"
              aria-label="Reference ID"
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

        <div className="field-hint" style={{ marginTop: 6 }}>
          Sample Reference ID available in the preloaded dataset: <button type="button" className="footer-link-btn mono" onClick={() => lookupGrievance('GRV-00001')}>GRV-00001</button> (Demo data).
        </div>

        {trackError && (
          <div className="alert-box alert-error" role="alert" aria-live="polite" style={{ marginTop: 12 }}>
            <AlertCircle size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            {trackError}
          </div>
        )}
        {fbMsg && (
          <div className="alert-box alert-ok" role="status" aria-live="polite" style={{ marginTop: 12 }}>
            <CheckCircle2 size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            {fbMsg}
          </div>
        )}
        {locMsg && (
          <div className="alert-box alert-ok" role="status" aria-live="polite" style={{ marginTop: 12 }}>
            <CheckCircle2 size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            {locMsg}
          </div>
        )}

        {tracked && (
          <div className="surface-box" style={{ marginTop: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
              <div>
                <div style={{ fontSize: 12, color: 'var(--text-dim)', fontWeight: 600 }}>Reference ID</div>
                <div className="mono" style={{ fontSize: 16, fontWeight: 700 }}>{tracked.grievance_id}</div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 2 }}>
                  {tracked.category} — {tracked.subcategory}
                </div>
              </div>
              <span className={`badge ${statusMeta.badgeClass}`}>
                {tracked.status === 'Resolved' || tracked.status === 'Closed' ? (
                  <CheckCircle2 size={12} />
                ) : (
                  <Clock size={12} />
                )}
                <span>{statusMeta.label}</span>
              </span>
            </div>

            {tracked.sensitive && (
              <div className="alert-box alert-sensitive" style={{ marginBottom: 12 }}>
                This grievance is marked confidential. Personal details and sensitive location identifiers are hidden from public view.
              </div>
            )}

            <div className="kv-grid" style={{ background: 'var(--bg-card)', marginBottom: 14 }}>
              <div className="kv-item">
                <span className="kv-label">Submission Date</span>
                <span className="kv-value mono">{tracked.submission_date || '—'}</span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Assigned Department</span>
                <span className="kv-value">{tracked.department_name || '—'}</span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Taluka</span>
                <span className="kv-value">{tracked.broad_location_taluka || '—'}</span>
              </div>
              <div className="kv-item">
                <span className="kv-label">Target Resolution Date</span>
                <span className="kv-value">
                  <span className="mono">{tracked.sla_info?.due_date || '—'}</span>{' '}
                  {tracked.sla_info?.sla_state ? `(${tracked.sla_info.sla_state})` : ''}
                </span>
              </div>
              <div className="kv-item" style={{ gridColumn: '1 / -1' }}>
                <span className="kv-label">Latest Update</span>
                <span className="kv-value">{latestUpdateText}</span>
              </div>
              <div className="kv-item" style={{ gridColumn: '1 / -1' }}>
                <span className="kv-label">Grievance Summary</span>
                <span className="kv-value">{tracked.complaint_text}</span>
              </div>
            </div>

            {/* Plain-language Next Step Box */}
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--primary-soft)',
                border: '1px solid var(--border-strong)',
                fontSize: 12.5,
                marginBottom: 14,
              }}
            >
              <div style={{ fontWeight: 700, color: 'var(--accent-blue)', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 }}>
                <Info size={14} />
                <span>What Happens Next</span>
              </div>
              <div style={{ color: 'var(--text)' }}>{statusMeta.nextStep}</div>
            </div>

            {/* Vertical Status Timeline */}
            <div style={{ marginBottom: 14 }}>
              <h2 className="section-heading">Status Timeline</h2>
              <ol className="timeline">
                {timelineSteps.map((step, idx) => (
                  <li key={step.key} className={`timeline-item ${step.state}`}>
                    <div className="timeline-marker">
                      {step.state === 'done' ? <Check size={12} /> : idx + 1}
                    </div>
                    <div className="timeline-content">
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 13 }}>{step.title}</strong>
                        {step.date && <span className="mono" style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>{step.date}</span>}
                      </div>
                      <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 2 }}>{step.summary}</div>
                    </div>
                  </li>
                ))}
              </ol>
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
                  title="Shared Incident Location"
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
                  title="Submitted Evidence Photos"
                />
              </div>
            )}

            {(tracked.status === 'Submitted' || tracked.status === 'In Progress') && (isCitizen || fbToken) && (
              <div style={{ marginTop: 12 }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn"
                    style={{ fontSize: 12.5 }}
                    onClick={() => setShowLocationUpdater((v) => !v)}
                  >
                    <MapPin size={13} color="var(--accent-cyan)" />
                    <span>{showLocationUpdater ? 'Hide Live Location Update' : tracked.has_exact_location ? 'Update Live Location' : 'Share Live Location'}</span>
                  </button>
                  {(tracked.attachment_count || 0) < 3 && (
                    <button
                      type="button"
                      className="btn"
                      style={{ fontSize: 12.5 }}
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
              <div className="alert-box alert-ok" style={{ marginTop: 12, marginBottom: 0 }}>
                <strong>Department Resolution Note:</strong> {tracked.resolution_text}
              </div>
            )}

            {trackedNotifs.length > 0 && (
              <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}>
                <h2 className="section-heading">Update Log ({trackedNotifs.length})</h2>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {trackedNotifs.map((cn) => (
                    <div
                      key={cn.notification_id}
                      style={{
                        padding: '8px 10px',
                        borderRadius: 8,
                        background: 'var(--bg-card)',
                        border: '1px solid var(--border)',
                        fontSize: 12,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                        <strong>{cn.subject}</strong>
                        <span className="mono" style={{ color: 'var(--text-dim)', fontSize: 11.5 }}>
                          {cn.created_at?.slice(0, 16).replace('T', ' ')}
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
                style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border)' }}
              >
                <select
                  id="track-fb-rating"
                  name="rating"
                  aria-label="Feedback rating"
                  className="select"
                  style={{ flex: '1 1 160px' }}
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
                  style={{ flex: '1 1 160px' }}
                  placeholder="Receipt token (TRK-...)"
                  value={fbToken}
                  onChange={(e) => setFbToken(e.target.value)}
                />
                <input
                  id="track-fb-comment"
                  name="comment"
                  aria-label="Optional feedback comment"
                  className="input"
                  style={{ flex: '2 1 200px' }}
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
        )}
      </div>

      {isCitizen && (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">
              <FileText size={18} color="var(--accent-blue)" />
              <span>{t('myGrievances')}</span>
            </h2>
            <span className="badge badge-cyan">{authUser.email}</span>
          </div>
          {myLoading ? (
            <div role="status" aria-live="polite" style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              Loading your grievances...
            </div>
          ) : myCases.length === 0 ? (
            <div className="empty-state">
              No grievances submitted under <strong>{authUser.email}</strong> yet.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {myCases.map((g) => {
                const sm = getStatusMeta(g.status);
                return (
                  <button
                    key={g.grievance_id}
                    type="button"
                    onClick={() => lookupGrievance(g.grievance_id)}
                    className="case-list-item"
                    style={{ cursor: 'pointer', width: '100%', textAlign: 'left', fontFamily: 'inherit' }}
                  >
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>
                        <span className="mono">{g.grievance_id}</span> • {g.category} ({g.subcategory})
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                        {g.department_name} • Due {g.sla_info?.due_date}
                      </div>
                    </div>
                    <span className={`badge ${sm.badgeClass}`}>{g.status}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
