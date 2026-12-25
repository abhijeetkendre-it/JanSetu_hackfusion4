import { useEffect, useState } from 'react';
import { Activity, AlertCircle, BellRing, ExternalLink, FileText, Terminal, Webhook } from 'lucide-react';
import { api } from '../api.js';

export default function ObservabilityPanel({ authUser, refreshSignal }) {
  const [audits, setAudits] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [citizenNotifs, setCitizenNotifs] = useState([]);
  const [traces, setTraces] = useState([]);
  const [chainStatus, setChainStatus] = useState(null);
  const [langfuseStatus, setLangfuseStatus] = useState(null);
  const [selectedTrace, setSelectedTrace] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const hasGlobalScope = Boolean(
    authUser?.role === 'ADMIN' || (authUser?.departments || []).includes('*')
  );

  useEffect(() => {
    let active = true;
    const loadAll = async () => {
      setErrorMsg('');
      try {
        const [nRes, cnRes, lfRes] = await Promise.allSettled([
          api.getNotifications(50),
          api.getCitizenNotifications(50),
          api.getLangfuseStatus(true),
        ]);
        let aRes = { status: 'skipped' };
        let tRes = { status: 'skipped' };
        let chRes = { status: 'skipped' };
        if (hasGlobalScope) {
          [aRes, tRes, chRes] = await Promise.allSettled([
            api.getAuditLogs(80),
            api.getTraces(25),
            api.verifyAuditChain(),
          ]);
        }
        if (!active) return;
        const a = aRes.status === 'fulfilled' ? aRes.value : { audit_logs: [] };
        const n = nRes.status === 'fulfilled' ? nRes.value : { notifications: [] };
        const cn = cnRes.status === 'fulfilled' ? cnRes.value : { notifications: [] };
        const t = tRes.status === 'fulfilled' ? tRes.value : { traces: [] };
        const ch = chRes.status === 'fulfilled' ? chRes.value : null;
        const lf = lfRes.status === 'fulfilled' ? lfRes.value : null;
        if (nRes.status === 'rejected') {
          setErrorMsg(nRes.reason?.message || 'Failed to load logs and notifications.');
        } else if (!hasGlobalScope) {
          setErrorMsg('System-wide audit logs require supervisor or administrator privileges. Showing department and citizen notifications.');
        }
        const traceList = t.traces || [];
        setAudits(a.audit_logs || []);
        setNotifications(n.notifications || []);
        setCitizenNotifs(cn.notifications || []);
        setTraces(traceList);
        setChainStatus(ch);
        setLangfuseStatus(lf);
        setSelectedTrace((prev) => {
          if (traceList.length === 0) return null;
          if (!prev) return traceList[0];
          return traceList.find((tr) => tr.trace_id === prev.trace_id) || traceList[0];
        });
      } catch (err) {
        if (active) setErrorMsg(err.message || 'Failed to load logs and notifications.');
      }
    };
    loadAll();
    return () => {
      active = false;
    };
  }, [refreshSignal, hasGlobalScope]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div>
        <h1 className="page-h1" style={{ fontSize: '1.35rem' }}>Audit Trail &amp; Notifications</h1>
        <p className="card-subtitle" style={{ marginTop: 2 }}>
          Inspect system audit logs, dispatch notifications, and citizen update records.
        </p>
      </div>
      {errorMsg && (
        <div className="alert-box alert-error">
          <AlertCircle size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          {errorMsg}
        </div>
      )}
      {langfuseStatus?.enabled && (
        <div
          className="card"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
            padding: '12px 16px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <Activity size={18} color="var(--accent-cyan)" />
            <strong style={{ fontSize: 13.5 }}>Langfuse Agent Observability</strong>
            <span className={`badge ${langfuseStatus.connected ? 'badge-green' : 'badge-medium'}`}>
              {langfuseStatus.connected ? 'Connected' : 'Configured'}
            </span>
            <span className="mono" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              {langfuseStatus.project_name ? `${langfuseStatus.project_name} • ` : ''}
              {langfuseStatus.host} ({langfuseStatus.environment})
            </span>
          </div>
          {langfuseStatus.project_url && (
            <a
              href={langfuseStatus.project_url}
              target="_blank"
              rel="noreferrer"
              className="btn btn-primary"
              style={{ padding: '6px 12px', fontSize: 12, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              Open Langfuse Traces <ExternalLink size={13} />
            </a>
          )}
        </div>
      )}
      <div className="grid-2">
        {/* Processing Logs */}
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <Activity size={18} color="var(--accent-blue)" />
              Automated Processing Logs
            </h3>
            <span className="badge badge-cyan">{traces.length} recent</span>
          </div>

          {traces.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              No automated routing logs recorded yet.
            </div>
          ) : (
            <div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                {traces.map((tr) => (
                  <button
                    key={tr.trace_id}
                    className={`btn ${selectedTrace?.trace_id === tr.trace_id ? 'btn-primary' : ''}`}
                    style={{ padding: '6px 10px', fontSize: 12 }}
                    onClick={() => setSelectedTrace(tr)}
                  >
                    <span className="mono">{tr.grievance_id || tr.trace_id}</span> ({tr.total_latency_ms}ms)
                  </button>
                ))}
              </div>

              {selectedTrace && (
                <div>
                  <div
                    style={{
                      padding: 10,
                      borderRadius: 9,
                      background: 'var(--bg-elev)',
                      border: '1px solid var(--border)',
                      fontSize: 12.5,
                      marginBottom: 10,
                    }}
                  >
                    <div>
                      <strong>Trace:</strong> <span className="mono">{selectedTrace.trace_id}</span> |{' '}
                      <strong>Grievance:</strong> <span className="mono">{selectedTrace.grievance_id}</span> |{' '}
                      <strong>Language:</strong> {selectedTrace.detected_language}
                    </div>
                    <div style={{ color: 'var(--text-muted)', marginTop: 4 }}>
                      Input: {selectedTrace.input_text}
                    </div>
                  </div>
                  {selectedTrace.steps.map((st) => (
                    <div key={st.step_no} className="trace-step">
                      <div className="trace-num">{st.step_no}</div>
                      <div style={{ flex: 1 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, fontWeight: 600 }}>
                          <span>{st.name}</span>
                          <span className="mono" style={{ color: 'var(--accent-cyan)', fontSize: 11 }}>
                            {st.tool} • {st.duration_ms}ms
                          </span>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{st.output_summary}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Department Dispatch Notifications */}
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <Webhook size={18} color="var(--accent-purple)" />
              Department Dispatch Notifications
            </h3>
            <span className="badge badge-purple">{notifications.length} sent</span>
          </div>

          {notifications.length === 0 ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              No department notifications dispatched yet.
            </div>
          ) : (
            <div style={{ maxHeight: 420, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {notifications.map((n) => (
                <div
                  key={n.notification_id}
                  style={{
                    padding: 10,
                    borderRadius: 9,
                    background: 'var(--bg-elev)',
                    border: '1px solid var(--border)',
                    fontSize: 12,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                    <span>
                      <strong className="mono">{n.notification_id}</strong> •{' '}
                      <span className="mono">{n.department_id}</span>
                    </span>
                    <span className="badge badge-cyan">{n.grievance_id}</span>
                  </div>
                  <div style={{ color: 'var(--text-muted)' }}>
                    Contact: <span className="mono">{n.mock_email}</span> | {n.channel}
                  </div>
                  <pre
                    className="mono"
                    style={{
                      margin: '6px 0 0',
                      padding: 7,
                      borderRadius: 6,
                      background: 'var(--bg)',
                      border: '1px solid var(--border)',
                      color: 'var(--text)',
                      fontSize: 11,
                      overflowX: 'auto',
                    }}
                  >
                    {JSON.stringify(n.payload, null, 2)}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Citizen Status Update Notifications (Email / SMS / In-App) */}
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <BellRing size={18} color="var(--accent-blue)" />
            Citizen Status-Update Notifications (Email / SMS / In-App)
          </h3>
          <span className="badge badge-cyan">{citizenNotifs.length} dispatched</span>
        </div>
        {citizenNotifs.length === 0 ? (
          <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
            No citizen notifications dispatched yet. Submit or update a grievance to log Email/SMS/In-App updates.
          </div>
        ) : (
          <div className="table-wrap" style={{ maxHeight: 300, overflowY: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>ID &amp; Time</th>
                  <th>Grievance &amp; Event</th>
                  <th>Channel &amp; Recipient</th>
                  <th>Subject &amp; Message</th>
                  <th>Delivery</th>
                </tr>
              </thead>
              <tbody>
                {citizenNotifs.map((cn) => (
                  <tr key={cn.notification_id}>
                    <td className="mono" style={{ fontSize: 11.5 }}>
                      <div style={{ fontWeight: 700 }}>{cn.notification_id}</div>
                      <div style={{ color: 'var(--text-dim)' }}>{cn.created_at?.slice(0, 19).replace('T', ' ')}</div>
                    </td>
                    <td style={{ fontSize: 12 }}>
                      <span className="badge badge-cyan mono">{cn.grievance_id}</span>
                      <div style={{ color: 'var(--text-muted)', marginTop: 3 }}>{cn.event_type}</div>
                    </td>
                    <td style={{ fontSize: 12 }}>
                      <span className="badge badge-medium">{cn.channel}</span>
                      <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}>
                        {cn.recipient_email || cn.recipient_mobile || 'In-App Portal'}
                      </div>
                    </td>
                    <td style={{ fontSize: 12 }}>
                      <div style={{ fontWeight: 600 }}>{cn.subject}</div>
                      <div style={{ color: 'var(--text-muted)' }}>{cn.message}</div>
                    </td>
                    <td>
                      <span className={`badge ${cn.is_simulated ? 'badge-high' : 'badge-green'}`}>
                        {cn.delivery_status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Immutable Audit Log */}
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <FileText size={18} color="var(--accent-green)" />
            Audit Log
          </h3>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {chainStatus && (
              <span className={`badge ${chainStatus.valid ? 'badge-green' : 'badge-critical'}`}>
                {chainStatus.valid
                  ? `Integrity Verified (${chainStatus.verified_entries})`
                  : `Integrity Alert (${chainStatus.tampered_audit_ids?.length || 0})`}
              </span>
            )}
            <span className="badge badge-green">
              <Terminal size={12} /> {audits.length} entries
            </span>
          </div>
        </div>
        <div className="table-wrap" style={{ maxHeight: 380, overflowY: 'auto' }}>
          <table>
            <thead>
              <tr>
                <th>Audit ID</th>
                <th>Actor</th>
                <th>Action &amp; Record</th>
                <th>Policy Rule</th>
                <th>Summary</th>
              </tr>
            </thead>
            <tbody>
              {audits.map((a) => (
                <tr key={a.audit_id}>
                  <td className="mono" style={{ fontSize: 12 }}>
                    <div style={{ fontWeight: 700 }}>{a.audit_id}</div>
                    <div style={{ color: 'var(--text-dim)', fontSize: 11 }}>
                      {a.timestamp?.slice(0, 19).replace('T', ' ')}
                    </div>
                  </td>
                  <td style={{ fontSize: 12 }}>
                    <div style={{ fontWeight: 600 }}>{a.actor}</div>
                    <div style={{ color: 'var(--text-muted)' }}>
                      {a.model_or_agent} {a.confidence != null ? `(${Math.round(a.confidence * 100)}%)` : ''}
                    </div>
                  </td>
                  <td style={{ fontSize: 12 }}>
                    <span className="badge badge-medium mono">{a.tool_action}</span>
                    <div className="mono" style={{ marginTop: 4 }}>{a.affected_record}</div>
                  </td>
                  <td style={{ fontSize: 12, color: 'var(--text-muted)', maxWidth: 230 }}>{a.policy_rule}</td>
                  <td style={{ fontSize: 12 }}>{a.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

