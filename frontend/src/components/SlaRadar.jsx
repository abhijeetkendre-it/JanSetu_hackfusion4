import { useEffect, useState } from 'react';
import { AlarmClock, AlertCircle, BarChart3, BellRing, CheckCircle2, Flame } from 'lucide-react';
import { api } from '../api.js';

export default function SlaRadar({ authUser, overview, refreshSignal, onMutated }) {
  const [alertsData, setAlertsData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [escalatingId, setEscalatingId] = useState('');
  const [dispatchMsg, setDispatchMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const canSweep = Boolean(
    authUser?.role === 'ADMIN' || (authUser?.departments || []).includes('*')
  );

  const loadAlerts = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await api.getSlaAlerts(45);
      setAlertsData(res);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to load SLA alerts.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAlerts();
  }, [refreshSignal]);

  const triggerPreBreachWorkOrder = async (alert) => {
    if (escalatingId) return;
    setEscalatingId(alert.grievance_id);
    setDispatchMsg('');
    setErrorMsg('');
    try {
      const res = await api.createWorkOrder({
        grievance_id: alert.grievance_id,
        department_id: alert.department_id,
        priority: alert.priority,
        summary: `[PROACTIVE SLA ESCALATION] ${alert.sla_state} — Risk ${Math.round(alert.delay_risk_score * 100)}%: ${alert.recommended_action}`,
      });
      setDispatchMsg(`Proactive escalation work order ${res.work_order.work_order_id} dispatched for ${alert.grievance_id}.`);
      if (onMutated) onMutated();
    } catch (err) {
      setErrorMsg(err.message || `Failed to escalate ${alert.grievance_id}.`);
    } finally {
      setEscalatingId('');
    }
  };

  const triggerSlaSweep = async () => {
    setDispatchMsg('');
    setErrorMsg('');
    try {
      const res = await api.runSlaSweep(25);
      setDispatchMsg(
        `Proactive SLA sweep complete: ${res.dispatched_count} reminder(s) sent, ${res.skipped_already_notified} already notified today.`
      );
      if (onMutated) onMutated();
    } catch (err) {
      setErrorMsg(err.message || 'SLA sweep failed.');
    }
  };

  const stateBadge = (st) => {
    if (st === 'BREACHED') return 'badge-critical';
    if (st === 'APPROACHING_BREACH') return 'badge-high';
    if (st === 'HIGH_DELAY_RISK') return 'badge-purple';
    return 'badge-green';
  };

  const summary = alertsData?.summary_counts || {};
  const depts = overview?.top_departments || [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div>
        <h1 className="page-h1" style={{ fontSize: '1.35rem' }}>SLA Monitor</h1>
        <p className="card-subtitle" style={{ marginTop: 2 }}>
          Track grievances approaching or past target resolution deadlines and escalate when needed.
        </p>
      </div>
      <div className="kpi-grid">
        <div className="kpi-card" style={{ '--kpi-accent': 'var(--amber)' }}>
          <div className="kpi-label">Approaching SLA</div>
          <div className="kpi-val" style={{ color: 'var(--accent-amber)' }}>{summary.APPROACHING_BREACH ?? 0}</div>
          <div className="kpi-sub">≤ 24h left or ≥ 75% elapsed</div>
        </div>
        <div className="kpi-card" style={{ '--kpi-accent': 'var(--purple)' }}>
          <div className="kpi-label">Elevated Delay Risk</div>
          <div className="kpi-val" style={{ color: 'var(--accent-purple)' }}>{summary.HIGH_DELAY_RISK ?? 0}</div>
          <div className="kpi-sub">Based on department backlog &amp; trends</div>
        </div>
        <div className="kpi-card" style={{ '--kpi-accent': 'var(--red)' }}>
          <div className="kpi-label">Overdue Cases</div>
          <div className="kpi-val" style={{ color: 'var(--accent-red)' }}>{summary.BREACHED ?? 0}</div>
          <div className="kpi-sub">Past target SLA resolution date</div>
        </div>
        <div className="kpi-card" style={{ '--kpi-accent': 'var(--green)' }}>
          <div className="kpi-label">On Track</div>
          <div className="kpi-val" style={{ color: 'var(--accent-green)' }}>{summary.ON_TRACK ?? 0}</div>
          <div className="kpi-sub">Within target SLA window</div>
        </div>
      </div>

      {dispatchMsg && (
        <div className="alert-box alert-ok">
          <CheckCircle2 size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          {dispatchMsg}
        </div>
      )}
      {errorMsg && (
        <div className="alert-box alert-error">
          <AlertCircle size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          {errorMsg}
        </div>
      )}

      <div className="grid-2-sla">
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <AlarmClock size={18} color="var(--accent-amber)" />
              SLA Monitor &amp; Escalation Queue
            </h3>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              {canSweep && (
                <button type="button" className="btn" style={{ padding: '5px 10px', fontSize: 12 }} onClick={triggerSlaSweep}>
                  <BellRing size={13} /> Run SLA Sweep
                </button>
              )}
              <span className="badge badge-cyan mono">Ref: {alertsData?.reference_date || '...'}</span>
            </div>
          </div>

          <div className="table-wrap" style={{ maxHeight: 540, overflowY: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Grievance</th>
                  <th>Department & Taluka</th>
                  <th>SLA Window</th>
                  <th>Delay Risk</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {loading && !alertsData ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                      Calculating SLA forecasts...
                    </td>
                  </tr>
                ) : (
                  (alertsData?.alerts || []).map((a) => (
                    <tr key={a.grievance_id}>
                      <td>
                        <div className="mono" style={{ fontWeight: 700 }}>{a.grievance_id}</div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{a.subcategory}</div>
                        <span className={`badge ${stateBadge(a.sla_state)}`} style={{ marginTop: 4 }}>
                          <Flame size={11} /> {a.sla_state}
                        </span>
                      </td>
                      <td style={{ fontSize: 12 }}>
                        <div style={{ fontWeight: 600 }}>{a.department_name}</div>
                        <div style={{ color: 'var(--text-dim)' }}>{a.taluka} • {a.priority}</div>
                      </td>
                      <td style={{ fontSize: 12 }}>
                        <div>Due: <span className="mono">{a.due_date}</span></div>
                        <div style={{ color: 'var(--text-muted)' }}>
                          SLA: {a.sla_days}d | Pred: {a.predicted_resolution_days}d
                        </div>
                      </td>
                      <td style={{ minWidth: 110 }}>
                        <div className="mono" style={{ fontWeight: 700, marginBottom: 4 }}>
                          {Math.round(a.delay_risk_score * 100)}%
                        </div>
                        <div className="bar-track">
                          <div
                            className="bar-fill"
                            style={{
                              width: `${Math.round(a.delay_risk_score * 100)}%`,
                              background:
                                a.delay_risk_score >= 0.85
                                  ? '#ef4444'
                                  : a.delay_risk_score >= 0.65
                                  ? '#f59e0b'
                                  : '#6366f1',
                            }}
                          />
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 3 }}>
                          Hist. breach: {Math.round(a.historical_breach_rate * 100)}%
                        </div>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: '6px 10px', fontSize: 12 }}
                          disabled={escalatingId === a.grievance_id}
                          onClick={() => triggerPreBreachWorkOrder(a)}
                        >
                          <BellRing size={13} /> {escalatingId === a.grievance_id ? 'Escalating...' : 'Escalate'}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <BarChart3 size={18} color="var(--accent-blue)" />
              Department Workload & Breach History
            </h3>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {depts.map((d) => {
              const breachPct = Math.round((d.historical_breach_rate || 0) * 100);
              return (
                <div
                  key={d.department_id}
                  style={{
                    padding: 10,
                    borderRadius: 10,
                    background: 'var(--bg-elev)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, fontWeight: 600 }}>
                    <span>{d.department_name}</span>
                    <span className="mono">{d.open_cases} open / {d.total_cases} total</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--text-muted)', margin: '4px 0 6px' }}>
                    <span>Avg resolution: {d.avg_resolution_days}d</span>
                    <span>Historical SLA breach: {breachPct}%</span>
                  </div>
                  <div className="bar-track">
                    <div
                      className="bar-fill"
                      style={{
                        width: `${breachPct}%`,
                        background: breachPct >= 65 ? '#ef4444' : breachPct >= 45 ? '#f59e0b' : '#10b981',
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

