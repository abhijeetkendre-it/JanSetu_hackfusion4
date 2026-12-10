import React, { useEffect, useState } from 'react';
import { CheckCircle2, FileText, Search } from 'lucide-react';
import { api } from '../api.js';
import { getTranslator } from '../translations.js';

export default function PublicPortal({ authUser, lang = 'en', translatedStrings = null, initialTrackId = '', refreshSignal }) {
  const t = getTranslator(lang, translatedStrings);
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
    try {
      const res = await api.getGrievanceDetail(gid, 'public');
      setTracked(res.grievance);
      setTrackedNotifs(res.citizen_notifications || []);
      try {
        const savedTokens = JSON.parse(sessionStorage.getItem('jansetu_tracking_tokens') || '{}');
        setFbToken(savedTokens[gid] || '');
      } catch {
        setFbToken('');
      }
    } catch (err) {
      setTracked(null);
      setTrackedNotifs([]);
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

  return (
    <div style={{ maxWidth: 820, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <Search size={18} color="var(--accent-blue)" />
              {t('trackTitle')}
            </h3>
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 4 }}>
              {t('trackSubtitle')}
            </div>
          </div>
        </div>

        <form onSubmit={handleTrackLookup} style={{ display: 'flex', gap: 8, maxWidth: 460 }}>
          <input
            className="input mono"
            placeholder={t('trackPlaceholder')}
            value={trackId}
            onChange={(e) => setTrackId(e.target.value)}
          />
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

        {tracked && (
          <div
            style={{
              marginTop: 14,
              padding: 14,
              borderRadius: 12,
              background: 'var(--bg-elev)',
              border: '1px solid var(--border)',
              fontSize: 12.5,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8, marginBottom: 6 }}>
              <span>
                <strong className="mono">{tracked.grievance_id}</strong> • {tracked.category} ({tracked.subcategory})
              </span>
              <span className="badge badge-cyan">{tracked.status}</span>
            </div>
            <div style={{ color: 'var(--text-muted)', marginBottom: 8 }}>{tracked.complaint_text}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 12, color: 'var(--text-dim)' }}>
              <span><strong>Department:</strong> {tracked.department_name}</span>
              <span><strong>Taluka:</strong> {tracked.broad_location_taluka}</span>
              <span><strong>SLA Due:</strong> {tracked.sla_info?.due_date} ({tracked.sla_info?.sla_state})</span>
              <span><strong>Feedback:</strong> {tracked.citizen_feedback}</span>
            </div>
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
                <select className="select" style={{ width: 170 }} value={fbRating} onChange={(e) => setFbRating(e.target.value)}>
                  <option value="Satisfied">Satisfied</option>
                  <option value="Partially Satisfied">Partially Satisfied</option>
                  <option value="Needs Follow-Up">Needs Follow-Up</option>
                </select>
                <input
                  className="input mono"
                  style={{ width: 170 }}
                  placeholder="Receipt token (TRK-...)"
                  value={fbToken}
                  onChange={(e) => setFbToken(e.target.value)}
                />
                <input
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
        )}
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
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              No grievances submitted under {authUser.email} yet.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {myCases.map((g) => (
                <div
                  key={g.grievance_id}
                  onClick={() => lookupGrievance(g.grievance_id)}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'var(--bg-elev)',
                    border: '1px solid var(--border)',
                    cursor: 'pointer',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>
                      <span className="mono">{g.grievance_id}</span> • {g.category} ({g.subcategory})
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                      {g.department_name} • Due {g.sla_info?.due_date}
                    </div>
                  </div>
                  <span className="badge badge-medium">{g.status}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
