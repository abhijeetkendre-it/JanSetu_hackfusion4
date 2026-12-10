import React, { useEffect, useState } from 'react';
import { ArrowRight, Clock, FileText, LogIn } from 'lucide-react';
import { api } from '../api.js';
import { getTranslator } from '../translations.js';

export default function HistoryPanel({ authUser, lang = 'en', translatedStrings = null, refreshSignal, onOpenTrack, onOpenAuth }) {
  const t = getTranslator(lang, translatedStrings);
  const isCitizen = Boolean(authUser?.is_citizen);
  const isOfficer = Boolean(authUser?.is_officer);

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);

  let sessionTokens = {};
  try {
    sessionTokens = JSON.parse(sessionStorage.getItem('jansetu_tracking_tokens') || '{}');
  } catch {
    sessionTokens = {};
  }
  const sessionIds = Object.keys(sessionTokens);
  const extraSessionIds = sessionIds.filter(
    (gid) => !rows.some((r) => r.grievance_id === gid)
  );

  const renderSessionList = (ids, heading) =>
    ids.length > 0 && (
      <div>
        <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8, color: 'var(--text-muted)' }}>
          {heading} ({ids.length})
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {ids.map((gid) => (
            <div
              key={gid}
              style={{
                padding: '10px 12px',
                borderRadius: 10,
                background: 'var(--bg-elev)',
                border: '1px solid var(--border)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <span className="mono" style={{ fontWeight: 700 }}>
                <FileText size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                {gid}
              </span>
              <button type="button" className="btn" onClick={() => onOpenTrack && onOpenTrack(gid)}>
                {t('trackBtn')} <ArrowRight size={14} />
              </button>
            </div>
          ))}
        </div>
      </div>
    );

  useEffect(() => {
    if (!isCitizen) {
      setRows([]);
      return;
    }
    let active = true;
    setLoading(true);
    api
      .getMyGrievances()
      .then((res) => {
        if (active) setRows(res.grievances || []);
      })
      .catch(() => {
        if (active) setRows([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isCitizen, refreshSignal]);

  return (
    <div style={{ maxWidth: 880, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">
              <Clock size={18} color="var(--accent-blue)" />
              {t('historyTitle')}
            </h3>
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 4 }}>
              {t('historySubtitle')}
            </div>
          </div>
          {isCitizen && <span className="badge badge-cyan">{authUser.email}</span>}
        </div>

        {isCitizen ? (
          loading ? (
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Loading your grievance history...</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {rows.length === 0 ? (
                <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                  No grievances submitted under {authUser.email} yet.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {rows.map((g) => (
                    <div
                      key={g.grievance_id}
                      style={{
                        padding: '12px 14px',
                        borderRadius: 12,
                        background: 'var(--bg-elev)',
                        border: '1px solid var(--border)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 12,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ flex: 1, minWidth: 220 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
                          <strong className="mono">{g.grievance_id}</strong>
                          <span className="badge badge-medium">{g.status}</span>
                          <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{g.submission_date}</span>
                        </div>
                        <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 3 }}>
                          {g.category} — {g.subcategory}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                          {g.department_name} • Due {g.sla_info?.due_date}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => onOpenTrack && onOpenTrack(g.grievance_id)}
                      >
                        {t('trackBtn')} <ArrowRight size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {renderSessionList(extraSessionIds, 'Also submitted in this browser session')}
            </div>
          )
        ) : isOfficer ? (
          <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
            Signed in as <strong>{authUser.actor}</strong>. View and manage district-wide grievances in Case Triage.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {renderSessionList(sessionIds, 'Submitted in this browser session')}

            <div
              style={{
                padding: '14px 16px',
                borderRadius: 12,
                background: 'var(--bg-elev)',
                border: '1px solid var(--border)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                Sign in with your citizen account to view all your past grievances across devices.
              </div>
              <button type="button" className="btn btn-primary" onClick={onOpenAuth}>
                <LogIn size={14} />
                {t('navSignIn')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
