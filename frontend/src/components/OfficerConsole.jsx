import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlarmClock,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Eye,
  Filter,
  KeyRound,
  Layers,
  Lock,
  MapPin,
  RotateCcw,
  Search,
  ShieldAlert,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '../api.js';
import EvidencePanel from './EvidencePanel.jsx';
import LiveIncidentMap from './LiveIncidentMap.jsx';
import { LocationPreviewCard } from './LocationWidget.jsx';
import { EvidenceGallery } from './PhotoAttachmentWidget.jsx';

function getStatusBadgeClass(status) {
  if (status === 'Resolved' || status === 'Closed') return 'badge-green';
  if (status === 'In Progress') return 'badge-cyan';
  return 'badge-medium';
}

function getPriorityBadgeClass(p) {
  if (p === 'CRITICAL') return 'badge-critical';
  if (p === 'HIGH') return 'badge-high';
  if (p === 'MEDIUM') return 'badge-medium';
  return 'badge-low';
}

function getSlaBadgeClass(slaState) {
  if (slaState === 'BREACHED') return 'badge-critical';
  if (slaState === 'APPROACHING_BREACH') return 'badge-high';
  if (slaState === 'HIGH_DELAY_RISK') return 'badge-purple';
  return 'badge-green';
}

function formatSlaLabel(slaState) {
  if (slaState === 'BREACHED') return 'Overdue';
  if (slaState === 'APPROACHING_BREACH') return 'Approaching SLA';
  if (slaState === 'HIGH_DELAY_RISK') return 'Delay Risk';
  return 'On Track';
}

export default function OfficerConsole({
  authUser,
  prefs = {},
  categories,
  departments,
  talukas,
  refreshSignal,
  onMutated,
}) {
  const PAGE_SIZE = 60;
  const [grievances, setGrievances] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(false);
  const [queueError, setQueueError] = useState('');
  const [overview, setOverview] = useState(null);

  const [filters, setFilters] = useState(() => ({
    status: '',
    taluka: '',
    category_id: '',
    department_id: '',
    sla_state: '',
    human_review_only: prefs.defaultTriageFilter === 'human_review',
    sensitive_only: prefs.defaultTriageFilter === 'sensitive',
    location_only: false,
    search: '',
  }));
  const [searchInput, setSearchInput] = useState('');

  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [assignDeptId, setAssignDeptId] = useState('');
  const [assignedOfficerInput, setAssignedOfficerInput] = useState('');
  const [internalReasonInput, setInternalReasonInput] = useState('');
  const [resolutionNote, setResolutionNote] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);

  const [piiReason, setPiiReason] = useState('');
  const [revealedOriginal, setRevealedOriginal] = useState(null);
  const [piiRequests, setPiiRequests] = useState([]);
  const [adminNotes, setAdminNotes] = useState({});
  const [showLiveMap, setShowLiveMap] = useState(false);
  const [mapPins, setMapPins] = useState([]);
  const [mapLoading, setMapLoading] = useState(false);
  const [mapIncludeResolved, setMapIncludeResolved] = useState(false);
  const [mapPriority, setMapPriority] = useState('');

  const cancelCloseBtnRef = useRef(null);
  const isAdmin = authUser?.role === 'ADMIN';

  const loadOverview = async () => {
    try {
      const ov = await api.getOverview();
      setOverview(ov);
    } catch {
      // non-fatal summary failure
    }
  };

  const loadQueue = async () => {
    setLoading(true);
    setQueueError('');
    try {
      const res = await api.getGrievances({
        status: filters.status,
        taluka: filters.taluka,
        category_id: filters.category_id,
        department_id: filters.department_id,
        human_review_only: filters.human_review_only,
        sensitive_only: filters.sensitive_only,
        location_only: filters.location_only,
        search: filters.search,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
        view_mode: 'officer',
      });
      const list = res.grievances || [];
      setGrievances(list);
      setTotal(res.total || 0);
      if (list.length > 0 && (!selectedId || !list.some((item) => item.grievance_id === selectedId))) {
        setSelectedId(list[0].grievance_id);
      } else if (list.length === 0) {
        setSelectedId(null);
        setDetail(null);
      }
    } catch (err) {
      setQueueError(err.message || 'Failed to load grievance queue.');
    } finally {
      setLoading(false);
    }
  };

  const loadPiiRequests = async () => {
    if (!isAdmin) return;
    try {
      const reqRes = await api.listPiiAccessRequests();
      setPiiRequests(reqRes.requests || []);
    } catch {
      // ignore if non-admin
    }
  };

  const loadLiveMap = async () => {
    setMapLoading(true);
    try {
      const res = await api.getLiveIncidentMap({
        include_resolved: mapIncludeResolved,
        priority: mapPriority,
        taluka: filters.taluka,
        department_id: filters.department_id,
      });
      setMapPins(res.pins || []);
    } catch {
      // ignore non-fatal map load errors
    } finally {
      setMapLoading(false);
    }
  };

  useEffect(() => {
    if (searchInput === filters.search) return;
    const timer = setTimeout(() => {
      setPage(0);
      setFilters((f) => ({ ...f, search: searchInput }));
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, filters.search]);

  useEffect(() => {
    loadQueue();
  }, [
    filters.status,
    filters.taluka,
    filters.category_id,
    filters.department_id,
    filters.human_review_only,
    filters.sensitive_only,
    filters.location_only,
    filters.search,
    page,
    refreshSignal,
  ]);

  useEffect(() => {
    loadOverview();
  }, [refreshSignal]);

  useEffect(() => {
    loadPiiRequests();
  }, [isAdmin, refreshSignal]);

  useEffect(() => {
    loadLiveMap();
  }, [mapIncludeResolved, mapPriority, filters.taluka, filters.department_id, refreshSignal]);

  useEffect(() => {
    if (!confirmCloseOpen) return undefined;
    if (cancelCloseBtnRef.current) cancelCloseBtnRef.current.focus();
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setConfirmCloseOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmCloseOpen]);

  const updateFilter = (patch) => {
    setPage(0);
    setFilters((f) => ({ ...f, ...patch }));
  };

  const resetAllFilters = () => {
    setSearchInput('');
    setPage(0);
    setFilters({
      status: '',
      taluka: '',
      category_id: '',
      department_id: '',
      sla_state: '',
      human_review_only: false,
      sensitive_only: false,
      location_only: false,
      search: '',
    });
  };

  const visibleGrievances = useMemo(() => {
    if (!filters.sla_state) return grievances;
    if (filters.sla_state === 'AT_RISK') {
      return grievances.filter((row) =>
        ['APPROACHING_BREACH', 'BREACHED', 'HIGH_DELAY_RISK'].includes(row.sla_info?.sla_state)
      );
    }
    return grievances.filter((row) => row.sla_info?.sla_state === filters.sla_state);
  }, [grievances, filters.sla_state]);

  const loadDetail = async (gid) => {
    if (!gid) return;
    setDetailLoading(true);
    setActionMessage('');
    setActionError('');
    setRevealedOriginal(null);
    setPiiReason('');
    try {
      const d = await api.getGrievanceDetail(gid, 'officer');
      setDetail(d);
      setAssignDeptId(d.grievance.department_id);
      setAssignedOfficerInput(d.grievance.assigned_officer || '');
      setInternalReasonInput('');
      setResolutionNote(d.grievance.resolution_text || '');
    } catch (err) {
      setActionError(err.message);
    } finally {
      setDetailLoading(false);
    }
  };

  useEffect(() => {
    if (selectedId) loadDetail(selectedId);
  }, [selectedId]);

  const handleReassign = async () => {
    if (!detail || actionBusy) return;
    setActionError('');
    setActionMessage('');
    setActionBusy(true);
    try {
      const res = await api.assignGrievance(detail.grievance.grievance_id, {
        department_id: assignDeptId,
        assigned_officer: assignedOfficerInput.trim(),
        reason: internalReasonInput.trim() || 'Reviewed and assigned via Officer Dashboard',
      });
      setActionMessage(
        `Assigned to ${res.grievance.department_name} (${res.grievance.assigned_officer}).`
      );
      await Promise.all([loadDetail(detail.grievance.grievance_id), loadQueue(), loadOverview(), loadLiveMap()]);
      if (onMutated) onMutated();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionBusy(false);
    }
  };

  const handleWorkOrderStatus = async (workOrderId, newStatus) => {
    if (!detail || actionBusy) return;
    setActionError('');
    setActionMessage('');
    setActionBusy(true);
    try {
      const res = await api.updateWorkOrderStatus(workOrderId, newStatus);
      setActionMessage(`Work order ${res.work_order.work_order_id} marked ${res.work_order.status}.`);
      await loadDetail(detail.grievance.grievance_id);
      if (onMutated) onMutated();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionBusy(false);
    }
  };

  const handleStatusUpdate = async (newStatus) => {
    if (!detail || actionBusy) return;
    setActionError('');
    setActionMessage('');
    setActionBusy(true);
    try {
      const res = await api.updateStatus(detail.grievance.grievance_id, {
        status: newStatus,
        resolution_text: resolutionNote,
      });
      setActionMessage(`Status updated to ${res.grievance.status}.`);
      await Promise.all([loadDetail(detail.grievance.grievance_id), loadQueue(), loadOverview(), loadLiveMap()]);
      if (onMutated) onMutated();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionBusy(false);
    }
  };

  const handleCreateWorkOrder = async (escalate = false) => {
    if (!detail || actionBusy) return;
    setActionError('');
    setActionMessage('');
    setActionBusy(true);
    try {
      const summary = escalate
        ? `[ESCALATED] SLA/Supervisor escalation for ${detail.grievance.grievance_id} (${detail.grievance.sla_info?.sla_state || 'ACTIVE'})`
        : '';
      const res = await api.createWorkOrder({
        grievance_id: detail.grievance.grievance_id,
        department_id: assignDeptId || detail.grievance.department_id,
        assignee: assignedOfficerInput.trim(),
        summary,
      });
      setActionMessage(
        escalate
          ? `Escalation work order ${res.work_order.work_order_id} dispatched to ${res.work_order.department_name}.`
          : `Created work order ${res.work_order.work_order_id} for ${res.work_order.department_name}.`
      );
      await loadDetail(detail.grievance.grievance_id);
      if (onMutated) onMutated();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionBusy(false);
    }
  };

  const handleRequestPiiAccess = async () => {
    if (!detail) return;
    if (!piiReason.trim() || piiReason.trim().length < 5) {
      setActionError('Enter a short justification (at least 5 characters) to request original text access.');
      return;
    }
    setActionError('');
    setActionMessage('');
    try {
      const res = await api.requestPiiAccess(detail.grievance.grievance_id, piiReason.trim());
      setActionMessage(
        res.already_pending
          ? `Permission request ${res.request.request_id} is already pending supervisor/admin review.`
          : `Permission request ${res.request.request_id} sent for admin approval.`
      );
      setPiiReason('');
      await loadDetail(detail.grievance.grievance_id);
      if (isAdmin) await loadPiiRequests();
      if (onMutated) onMutated();
    } catch (err) {
      setActionError(err.message);
    }
  };

  const handleRevealOriginal = async () => {
    if (!detail) return;
    setActionError('');
    setActionMessage('');
    try {
      const res = await api.revealOriginalText(detail.grievance.grievance_id);
      setRevealedOriginal({
        original_text: res.original_text,
        citizen_name: res.citizen_name,
        citizen_mobile: res.citizen_mobile,
        citizen_email: res.citizen_email,
      });
      setActionMessage(`Decrypted original text (Audit ID: ${res.audit_id}).`);
    } catch (err) {
      setActionError(err.message);
    }
  };

  const handleReviewPiiRequest = async (reqItem, decision) => {
    setActionError('');
    setActionMessage('');
    try {
      const note = adminNotes[reqItem.request_id] || '';
      const res = await api.reviewPiiAccessRequest(reqItem.request_id, decision, note);
      setActionMessage(`Admin ${decision} request ${res.request.request_id} for ${reqItem.grievance_id}.`);
      await loadPiiRequests();
      if (detail?.grievance?.grievance_id === reqItem.grievance_id) {
        await loadDetail(reqItem.grievance_id);
      }
      if (onMutated) onMutated();
    } catch (err) {
      setActionError(err.message);
    }
  };

  const g = detail?.grievance;
  const isSubmitted = g?.status === 'Submitted';
  const isClosed = g?.status === 'Closed';
  const isFinalized = g?.status === 'Resolved' || isClosed;
  const pendingPiiRequests = piiRequests.filter((r) => r.status === 'PENDING');

  const submittedCount = overview?.by_status?.Submitted ?? 0;
  const inProgressCount = overview?.by_status?.['In Progress'] ?? 0;
  const resolvedCount = (overview?.by_status?.Resolved ?? 0) + (overview?.by_status?.Closed ?? 0);
  const slaRiskCount =
    (overview?.sla_summary?.APPROACHING_BREACH ?? 0) + (overview?.sla_summary?.BREACHED ?? 0);

  const detailTimeline = useMemo(() => {
    if (!g) return [];
    const entries = [
      {
        key: 'sub',
        title: 'Grievance Submitted',
        time: g.submission_date || '—',
        desc: `Logged via ${g.channel || 'Portal'} • Routed to ${g.department_name}`,
        state: 'done',
      },
    ];
    if (g.status === 'In Progress' || g.status === 'Resolved' || g.status === 'Closed') {
      entries.push({
        key: 'prog',
        title: 'Assigned & Under Review',
        time: g.assigned_officer || g.department_name,
        desc: `Department handling in progress (${g.human_review_status || 'ACTIVE'})`,
        state: g.status === 'In Progress' ? 'active' : 'done',
      });
    }
    (detail?.work_orders || []).forEach((wo) => {
      entries.push({
        key: `wo-${wo.work_order_id}`,
        title: `Work Order ${wo.work_order_id}`,
        time: wo.status,
        desc: wo.summary || `${wo.department_name} (${wo.assignee})`,
        state: wo.status === 'COMPLETED' ? 'done' : 'active',
      });
    });
    if (g.status === 'Resolved' || g.status === 'Closed') {
      entries.push({
        key: 'res',
        title: g.status,
        time: g.resolution_date || '—',
        desc: g.resolution_text || `Marked ${g.status} by ${g.resolution_actor}`,
        state: 'done',
      });
    }
    return entries;
  }, [g, detail]);

  const hasActiveFilters = Boolean(
    filters.status ||
      filters.taluka ||
      filters.category_id ||
      filters.department_id ||
      filters.sla_state ||
      filters.human_review_only ||
      filters.sensitive_only ||
      filters.location_only ||
      filters.search
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div>
        <h1 className="page-h1" style={{ fontSize: '1.35rem' }}>
          Officer Grievance Dashboard
        </h1>
        <p className="card-subtitle" style={{ marginTop: 2 }}>
          Review incoming grievances, filter by department or SLA risk, update statuses, and record resolutions.
        </p>
      </div>

      {/* Decision Summary Strip */}
      <div className="kpi-grid" style={{ marginBottom: 0 }}>
        <button
          type="button"
          className="kpi-card clickable"
          style={{ '--kpi-accent': 'var(--primary)' }}
          onClick={() => updateFilter({ status: 'Submitted', sla_state: '' })}
        >
          <div className="kpi-label">Newly Submitted</div>
          <div className="kpi-val mono">{overview ? submittedCount : '—'}</div>
          <div className="kpi-sub">Click to filter Submitted</div>
        </button>

        <button
          type="button"
          className="kpi-card clickable"
          style={{ '--kpi-accent': 'var(--cyan)' }}
          onClick={() => updateFilter({ status: 'In Progress', sla_state: '' })}
        >
          <div className="kpi-label">Pending / In Progress</div>
          <div className="kpi-val mono" style={{ color: 'var(--accent-cyan)' }}>
            {overview ? inProgressCount : '—'}
          </div>
          <div className="kpi-sub">Click to filter In Progress</div>
        </button>

        <button
          type="button"
          className="kpi-card clickable"
          style={{ '--kpi-accent': 'var(--amber)' }}
          onClick={() => updateFilter({ status: '', sla_state: 'AT_RISK' })}
        >
          <div className="kpi-label">Approaching / Overdue SLA</div>
          <div className="kpi-val mono" style={{ color: 'var(--accent-amber)' }}>
            {overview ? slaRiskCount : '—'}
          </div>
          <div className="kpi-sub">Click to filter SLA risk</div>
        </button>

        <button
          type="button"
          className="kpi-card clickable"
          style={{ '--kpi-accent': 'var(--green)' }}
          onClick={() => updateFilter({ status: 'Resolved', sla_state: '' })}
        >
          <div className="kpi-label">Resolved &amp; Closed</div>
          <div className="kpi-val mono" style={{ color: 'var(--accent-green)' }}>
            {overview ? resolvedCount : '—'}
          </div>
          <div className="kpi-sub">Click to filter Resolved</div>
        </button>
      </div>

      {isAdmin && (
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">
              <KeyRound size={17} color="var(--accent-amber)" />
              <span>Admin Approval Queue — Original Text Access ({pendingPiiRequests.length} Pending)</span>
            </h2>
            <span className="badge badge-purple">ADMIN</span>
          </div>
          {piiRequests.length === 0 ? (
            <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
              No officer requests to view unmasked original grievance text yet.
            </div>
          ) : (
            <div className="table-wrap" style={{ maxHeight: 240, overflowY: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th>Request</th>
                    <th>Grievance &amp; Dept</th>
                    <th>Officer &amp; Reason</th>
                    <th>Status</th>
                    <th>Admin Decision</th>
                  </tr>
                </thead>
                <tbody>
                  {piiRequests.map((rq) => (
                    <tr key={rq.request_id}>
                      <td className="mono" style={{ fontSize: 12 }}>{rq.request_id}</td>
                      <td>
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: '3px 8px', fontSize: 11.5 }}
                          onClick={() => setSelectedId(rq.grievance_id)}
                        >
                          {rq.grievance_id}
                        </button>
                        <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 2 }}>{rq.department_id}</div>
                      </td>
                      <td style={{ fontSize: 12 }}>
                        <div style={{ fontWeight: 600 }}>{rq.requester_actor}</div>
                        <div style={{ color: 'var(--text-muted)' }}>{rq.reason}</div>
                      </td>
                      <td>
                        <span
                          className={`badge ${
                            rq.status === 'APPROVED'
                              ? 'badge-green'
                              : rq.status === 'REJECTED'
                              ? 'badge-critical'
                              : 'badge-high'
                          }`}
                        >
                          {rq.status}
                        </span>
                        {rq.reviewed_by && (
                          <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 3 }}>
                            by {rq.reviewed_by}
                          </div>
                        )}
                      </td>
                      <td>
                        {rq.status === 'PENDING' ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <input
                              id={`admin-pii-note-${rq.request_id}`}
                              name="admin_note"
                              aria-label={`Admin note for ${rq.request_id}`}
                              className="input"
                              style={{ padding: '5px 8px', fontSize: 11.5 }}
                              placeholder="Optional admin note..."
                              value={adminNotes[rq.request_id] || ''}
                              onChange={(e) =>
                                setAdminNotes((prev) => ({ ...prev, [reqItemIdOrKey(rq)]: e.target.value }))
                              }
                            />
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button
                                type="button"
                                className="btn btn-success"
                                style={{ padding: '4px 9px', fontSize: 11.5 }}
                                onClick={() => handleReviewPiiRequest(rq, 'APPROVED')}
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                className="btn btn-danger"
                                style={{ padding: '4px 9px', fontSize: 11.5 }}
                                onClick={() => handleReviewPiiRequest(rq, 'REJECTED')}
                              >
                                Reject
                              </button>
                            </div>
                          </div>
                        ) : (
                          <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                            {rq.admin_note || 'Reviewed'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Live Incident Map Toggle Bar */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
          flexWrap: 'wrap',
          padding: '10px 14px',
          borderRadius: 10,
          background: 'var(--bg-card)',
          border: '1px solid var(--border)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <MapPin size={16} color="var(--accent-cyan)" />
            District Incident Map
          </span>
          <span className="badge badge-cyan">{mapPins.length} GPS Pin{mapPins.length === 1 ? '' : 's'}</span>
        </div>
        <button
          type="button"
          className={`btn ${showLiveMap ? 'btn-primary' : ''}`}
          onClick={() => setShowLiveMap((v) => !v)}
        >
          <Layers size={15} />
          <span>{showLiveMap ? 'Hide Live Incident Map' : `Show Live Incident Map (${mapPins.length})`}</span>
        </button>
      </div>

      {showLiveMap && (
        <LiveIncidentMap
          pins={mapPins}
          loading={mapLoading}
          selectedId={selectedId}
          includeResolved={mapIncludeResolved}
          priorityFilter={mapPriority}
          onToggleIncludeResolved={setMapIncludeResolved}
          onPriorityFilterChange={setMapPriority}
          onSelectGrievance={(gid) => setSelectedId(gid)}
          onRefresh={loadLiveMap}
        />
      )}

      <div className="grid-2-wide">
        {/* Left: Queue & Filters */}
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">
              <Filter size={17} color="var(--accent-blue)" />
              <span>Grievance Queue ({filters.sla_state ? `${visibleGrievances.length} matching / ${total}` : total})</span>
            </h2>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <label
                htmlFor="triage-human-review-only"
                className={`filter-chip ${filters.human_review_only ? 'active' : ''}`}
              >
                <input
                  id="triage-human-review-only"
                  name="human_review_only"
                  type="checkbox"
                  checked={filters.human_review_only}
                  onChange={(e) => updateFilter({ human_review_only: e.target.checked })}
                />
                <span>Pending Review</span>
              </label>
              <label
                htmlFor="triage-sensitive-only"
                className={`filter-chip ${filters.sensitive_only ? 'active' : ''}`}
              >
                <input
                  id="triage-sensitive-only"
                  name="sensitive_only"
                  type="checkbox"
                  checked={filters.sensitive_only}
                  onChange={(e) => updateFilter({ sensitive_only: e.target.checked })}
                />
                <span>Sensitive</span>
              </label>
              <label
                htmlFor="triage-location-only"
                className={`filter-chip ${filters.location_only ? 'active' : ''}`}
              >
                <input
                  id="triage-location-only"
                  name="location_only"
                  type="checkbox"
                  checked={filters.location_only}
                  onChange={(e) => updateFilter({ location_only: e.target.checked })}
                />
                <span>GPS Pin</span>
              </label>
              {hasActiveFilters && (
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '4px 10px', minHeight: 30, fontSize: 12 }}
                  onClick={resetAllFilters}
                >
                  <RotateCcw size={12} />
                  <span>Reset</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid-5-filters" style={{ marginBottom: 12 }}>
            <div style={{ position: 'relative' }}>
              <Search size={14} style={{ position: 'absolute', left: 10, top: 11, color: 'var(--text-dim)' }} />
              <input
                id="triage-search"
                name="search"
                aria-label="Search grievances by ID, text, or locality"
                className="input"
                style={{ paddingLeft: 30 }}
                placeholder="Search ID, text, locality..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </div>
            <select
              id="triage-status-filter"
              name="status_filter"
              aria-label="Filter by status"
              className="select"
              value={filters.status}
              onChange={(e) => updateFilter({ status: e.target.value })}
            >
              <option value="">All Statuses</option>
              <option value="Submitted">Submitted</option>
              <option value="In Progress">In Progress</option>
              <option value="Resolved">Resolved</option>
              <option value="Closed">Closed</option>
            </select>
            <select
              id="triage-sla-filter"
              name="sla_filter"
              aria-label="Filter by SLA risk"
              className="select"
              value={filters.sla_state}
              onChange={(e) => updateFilter({ sla_state: e.target.value })}
            >
              <option value="">All SLA States</option>
              <option value="AT_RISK">At Risk (Approaching / Overdue)</option>
              <option value="BREACHED">Overdue / Breached</option>
              <option value="APPROACHING_BREACH">Approaching Deadline</option>
              <option value="HIGH_DELAY_RISK">Delay Risk</option>
              <option value="ON_TRACK">On Track</option>
            </select>
            <select
              id="triage-taluka-filter"
              name="taluka_filter"
              aria-label="Filter by locality or taluka"
              className="select"
              value={filters.taluka}
              onChange={(e) => updateFilter({ taluka: e.target.value })}
            >
              <option value="">All Talukas</option>
              {Object.keys(talukas).map((tal) => (
                <option key={tal} value={tal}>
                  {tal}
                </option>
              ))}
            </select>
            <select
              id="triage-category-filter"
              name="category_filter"
              aria-label="Filter by category"
              className="select"
              value={filters.category_id}
              onChange={(e) => updateFilter({ category_id: e.target.value })}
            >
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c.category_id} value={c.category_id}>
                  {c.category_id} — {c.category}
                </option>
              ))}
            </select>
            <select
              id="triage-department-filter"
              name="department_filter"
              aria-label="Filter by department"
              className="select"
              value={filters.department_id}
              onChange={(e) => updateFilter({ department_id: e.target.value })}
            >
              <option value="">All Departments</option>
              {departments.map((d) => (
                <option key={d.department_id} value={d.department_id}>
                  {d.department_id} — {d.department_name}
                </option>
              ))}
            </select>
          </div>

          {queueError && (
            <div className="alert-box alert-error" role="alert">
              <AlertCircle size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              {queueError}
            </div>
          )}

          {loading && grievances.length === 0 ? (
            <div className="surface-box" role="status" aria-live="polite" style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
              Loading grievances...
            </div>
          ) : visibleGrievances.length === 0 ? (
            <div className="empty-state">
              <div>No grievances match the active filters.</div>
              {hasActiveFilters && (
                <button type="button" className="btn" onClick={resetAllFilters}>
                  <RotateCcw size={14} />
                  <span>Clear All Filters</span>
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="desktop-only-table table-wrap" style={{ maxHeight: 580, overflowY: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      <th>Reference ID</th>
                      <th>Category &amp; Summary</th>
                      <th>Department / Officer</th>
                      <th>Locality</th>
                      <th>Priority &amp; SLA</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleGrievances.map((row) => {
                      const slaState = row.sla_info?.sla_state || 'ON_TRACK';
                      return (
                        <tr
                          key={row.grievance_id}
                          onClick={() => setSelectedId(row.grievance_id)}
                          className={selectedId === row.grievance_id ? 'triage-row-selected' : ''}
                          style={{ cursor: 'pointer' }}
                        >
                          <td>
                            <div className="mono" style={{ fontWeight: 700 }}>{row.grievance_id}</div>
                            <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{row.submission_date}</div>
                            {row.sensitive && (
                              <span className="badge badge-purple" style={{ marginTop: 4 }}>
                                <Lock size={10} /> Sensitive
                              </span>
                            )}
                          </td>
                          <td>
                            <div style={{ fontWeight: 600, fontSize: 12.5 }}>
                              {row.category_id} • {row.subcategory}
                            </div>
                            <div style={{ color: 'var(--text-muted)', fontSize: 12, marginTop: 2 }}>
                              {row.complaint_text.slice(0, 95)}
                              {row.complaint_text.length > 95 ? '...' : ''}
                            </div>
                            {row.attachment_count > 0 && (
                              <span className="badge badge-medium" style={{ marginTop: 4, fontSize: 10 }}>
                                <Camera size={10} /> {row.attachment_count} Photo{row.attachment_count === 1 ? '' : 's'}
                              </span>
                            )}
                          </td>
                          <td style={{ fontSize: 12 }}>
                            <div style={{ fontWeight: 600 }}>{row.department_name}</div>
                            <div style={{ color: 'var(--text-dim)', marginTop: 2 }}>
                              {row.assigned_officer || 'Duty Officer'}
                            </div>
                          </td>
                          <td style={{ fontSize: 12 }}>
                            <div>{row.broad_location_taluka}</div>
                            <div style={{ color: 'var(--text-dim)' }}>{row.broad_location_locality}</div>
                          </td>
                          <td>
                            <span className={`badge ${getPriorityBadgeClass(row.priority)}`}>{row.priority}</span>
                            <div style={{ marginTop: 4 }}>
                              <span className={`badge ${getSlaBadgeClass(slaState)}`} style={{ fontSize: 10.5 }}>
                                {formatSlaLabel(slaState)}
                              </span>
                            </div>
                          </td>
                          <td>
                            <span className={`badge ${getStatusBadgeClass(row.status)}`}>
                              {row.status === 'Resolved' || row.status === 'Closed' ? (
                                <CheckCircle2 size={11} />
                              ) : (
                                <Clock size={11} />
                              )}
                              <span>{row.status}</span>
                            </span>
                            <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }}>
                              {row.resolution_date ? `Updated ${row.resolution_date}` : `Filed ${row.submission_date}`}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Stacked Card List */}
              <div className="mobile-only-list">
                {visibleGrievances.map((row) => {
                  const slaState = row.sla_info?.sla_state || 'ON_TRACK';
                  const isSel = selectedId === row.grievance_id;
                  return (
                    <button
                      key={`mob-${row.grievance_id}`}
                      type="button"
                      className={`mobile-queue-card ${isSel ? 'selected' : ''}`}
                      onClick={() => setSelectedId(row.grievance_id)}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span className="mono" style={{ fontWeight: 700, fontSize: 13 }}>{row.grievance_id}</span>
                        <span className={`badge ${getStatusBadgeClass(row.status)}`}>{row.status}</span>
                      </div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>
                        {row.category_id} • {row.subcategory}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        {row.complaint_text.slice(0, 110)}
                        {row.complaint_text.length > 110 ? '...' : ''}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>
                        {row.department_name} • {row.broad_location_taluka} / {row.broad_location_locality}
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                        <span className={`badge ${getPriorityBadgeClass(row.priority)}`}>{row.priority}</span>
                        <span className={`badge ${getSlaBadgeClass(slaState)}`}>{formatSlaLabel(slaState)}</span>
                        <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                          {row.resolution_date ? `Updated ${row.resolution_date}` : `Filed ${row.submission_date}`}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {total > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, fontSize: 12, color: 'var(--text-muted)', flexWrap: 'wrap', gap: 8 }}>
              <span>
                Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, total)} of {total}
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  disabled={page === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: '4px 10px', fontSize: 12 }}
                  disabled={(page + 1) * PAGE_SIZE >= total}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Right: Grievance Detail, Audit Timeline & Actions */}
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">
              <UserCheck size={18} color="var(--accent-green)" />
              <span>Grievance Detail {g ? `— ${g.grievance_id}` : ''}</span>
            </h2>
            {g && (
              <span className={`badge ${getPriorityBadgeClass(g.priority)}`}>
                {g.priority} • {g.status}
              </span>
            )}
          </div>

          {detailLoading || !g ? (
            <div className="empty-state">
              {detailLoading
                ? 'Loading grievance details...'
                : 'Select a grievance from the queue to review citizen details, timeline, and officer actions.'}
            </div>
          ) : (
            <div>
              {g.sensitive && (
                <div className="alert-box alert-sensitive">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                    <ShieldAlert size={16} />
                    <span>Protected Confidential Case</span>
                  </div>
                  <div style={{ fontSize: 12, marginTop: 3 }}>
                    Mandatory officer review is required before resolution or closure.
                  </div>
                </div>
              )}

              {actionMessage && (
                <div className="alert-box alert-ok" role="status" aria-live="polite">
                  <CheckCircle2 size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                  {actionMessage}
                </div>
              )}
              {actionError && (
                <div className="alert-box alert-error" role="alert" aria-live="polite">
                  <AlertCircle size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                  {actionError}
                </div>
              )}

              {/* Citizen-Submitted Information */}
              <div className="surface-box" style={{ marginBottom: 12, fontSize: 13 }}>
                <div style={{ fontWeight: 700, marginBottom: 6 }}>
                  {g.category} → {g.subcategory}
                </div>
                <div style={{ color: 'var(--text)', lineHeight: 1.55, marginBottom: 10 }}>{g.complaint_text}</div>
                <div className="kv-grid" style={{ background: 'var(--bg-card)' }}>
                  <div className="kv-item">
                    <span className="kv-label">Taluka / Locality</span>
                    <span className="kv-value">{g.broad_location_taluka} / {g.broad_location_locality}</span>
                  </div>
                  <div className="kv-item">
                    <span className="kv-label">Language</span>
                    <span className="kv-value">{g.detected_language}</span>
                  </div>
                  <div className="kv-item">
                    <span className="kv-label">SLA Due Date</span>
                    <span className="kv-value">
                      <span className="mono">{g.sla_info?.due_date}</span> ({formatSlaLabel(g.sla_info?.sla_state)})
                    </span>
                  </div>
                  <div className="kv-item">
                    <span className="kv-label">Assigned Officer</span>
                    <span className="kv-value">{g.assigned_officer || 'Duty Officer'}</span>
                  </div>
                  {(g.citizen_name || g.citizen_mobile || g.citizen_email) && (
                    <>
                      <div className="kv-item">
                        <span className="kv-label">Citizen Name</span>
                        <span className="kv-value">{g.citizen_name || '—'}</span>
                      </div>
                      <div className="kv-item">
                        <span className="kv-label">Citizen Mobile</span>
                        <span className="kv-value">
                          {g.citizen_mobile && !String(g.citizen_mobile).includes('*') ? (
                            <a href={`tel:${g.citizen_mobile}`} className="mono">{g.citizen_mobile}</a>
                          ) : (
                            <span className="mono">{g.citizen_mobile || '—'}</span>
                          )}
                        </span>
                      </div>
                      {g.citizen_email && (
                        <div className="kv-item" style={{ gridColumn: '1 / -1' }}>
                          <span className="kv-label">Citizen Email</span>
                          <span className="kv-value mono">
                            {!String(g.citizen_email).includes('*') ? (
                              <a href={`mailto:${g.citizen_email}`}>{g.citizen_email}</a>
                            ) : (
                              g.citizen_email
                            )}
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              {g.location_lat != null && g.location_lng != null && (
                <div style={{ marginBottom: 12 }}>
                  <LocationPreviewCard
                    lat={g.location_lat}
                    lng={g.location_lng}
                    accuracyM={g.location_accuracy_m}
                    label={g.location_label}
                    capturedAt={g.location_captured_at}
                    source={g.location_source}
                    title="Exact Citizen-Shared Incident Location"
                  />
                </div>
              )}

              {detail.attachments?.length > 0 && (
                <EvidenceGallery
                  grievanceId={g.grievance_id}
                  attachments={detail.attachments}
                  title="Citizen Evidence Photos"
                />
              )}

              {/* Internal Section: PII Vault Access */}
              {detail.has_pii_vault && (
                <div className="surface-box" style={{ marginBottom: 12, borderColor: 'var(--amber)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6, flexWrap: 'wrap', gap: 6 }}>
                    <span style={{ fontWeight: 700, fontSize: 12.5, color: 'var(--accent-amber)', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Lock size={14} />
                      <span>Internal — Protected Original Message</span>
                    </span>
                    {detail.pii_detected?.length > 0 && (
                      <span className="badge badge-high">{detail.pii_detected.join(', ')}</span>
                    )}
                  </div>

                  {revealedOriginal ? (
                    <div className="alert-box alert-ok" style={{ marginBottom: 0 }}>
                      <div style={{ fontWeight: 700, marginBottom: 4 }}>Decrypted Original Text (Audited):</div>
                      <div>{revealedOriginal.original_text}</div>
                      {(revealedOriginal.citizen_name || revealedOriginal.citizen_mobile || revealedOriginal.citizen_email) && (
                        <div style={{ marginTop: 6, fontSize: 11.5 }}>
                          <strong>Contact:</strong> {revealedOriginal.citizen_name || '—'} •{' '}
                          <span className="mono">{revealedOriginal.citizen_mobile || '—'}</span>
                          {revealedOriginal.citizen_email ? ` • ${revealedOriginal.citizen_email}` : ''}
                        </div>
                      )}
                    </div>
                  ) : isAdmin || detail.pii_access_request?.status === 'APPROVED' ? (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 12, color: 'var(--accent-green)' }}>
                        {isAdmin ? 'Admin access authorized.' : `Approved (${detail.pii_access_request.request_id}).`}
                      </span>
                      <button type="button" className="btn btn-success" style={{ padding: '5px 10px', fontSize: 12 }} onClick={handleRevealOriginal}>
                        <Eye size={13} />
                        <span>View Original Text</span>
                      </button>
                    </div>
                  ) : detail.pii_access_request?.status === 'PENDING' ? (
                    <div style={{ fontSize: 12, color: 'var(--accent-amber)' }}>
                      Request <span className="mono">{detail.pii_access_request.request_id}</span> is pending admin approval.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <input
                        id="triage-pii-reason"
                        name="pii_reason"
                        aria-label="Justification for requesting unmasked original text"
                        className="input"
                        style={{ flex: '1 1 180px', padding: '6px 9px', fontSize: 12 }}
                        placeholder="Justification to unlock original text..."
                        value={piiReason}
                        onChange={(e) => setPiiReason(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: '6px 10px', fontSize: 12 }}
                        onClick={handleRequestPiiAccess}
                      >
                        <KeyRound size={13} />
                        <span>Request Admin Access</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Internal Section: Assignment & Escalation */}
              <div className="surface-box" style={{ marginBottom: 12 }}>
                <div className="section-heading">Internal Assignment &amp; Escalation</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div>
                    <label htmlFor="triage-assign-dept" className="field-label" style={{ fontSize: 12 }}>
                      Department
                    </label>
                    <select
                      id="triage-assign-dept"
                      name="department_id"
                      className="select"
                      value={assignDeptId}
                      onChange={(e) => setAssignDeptId(e.target.value)}
                      disabled={isFinalized || actionBusy}
                    >
                      {departments.map((d) => (
                        <option key={d.department_id} value={d.department_id}>
                          {d.department_id} — {d.department_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="kv-grid" style={{ padding: 0, border: 'none', background: 'transparent' }}>
                    <div>
                      <label htmlFor="triage-assign-officer" className="field-label" style={{ fontSize: 12 }}>
                        Assigned Officer
                      </label>
                      <input
                        id="triage-assign-officer"
                        name="assigned_officer"
                        className="input"
                        placeholder="Duty officer name"
                        value={assignedOfficerInput}
                        onChange={(e) => setAssignedOfficerInput(e.target.value)}
                        disabled={isFinalized || actionBusy}
                      />
                    </div>
                    <div>
                      <label htmlFor="triage-internal-reason" className="field-label" style={{ fontSize: 12 }}>
                        Internal Assignment Note (Audit Only)
                      </label>
                      <input
                        id="triage-internal-reason"
                        name="internal_reason"
                        className="input"
                        placeholder="Internal note for audit log..."
                        value={internalReasonInput}
                        onChange={(e) => setInternalReasonInput(e.target.value)}
                        disabled={isFinalized || actionBusy}
                      />
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn"
                      onClick={handleReassign}
                      disabled={isFinalized || actionBusy}
                    >
                      Assign / Reassign
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => handleCreateWorkOrder(false)}
                      disabled={isFinalized || actionBusy}
                    >
                      <Wrench size={14} />
                      <span>Create Work Order</span>
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => handleCreateWorkOrder(true)}
                      disabled={isFinalized || actionBusy}
                    >
                      <AlarmClock size={14} color="var(--accent-amber)" />
                      <span>Escalate (SLA)</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Citizen-Visible Status Update & Resolution */}
              <div className="surface-box" style={{ marginBottom: 14 }}>
                <div className="section-heading">Citizen-Visible Status Update &amp; Resolution</div>
                <label htmlFor="triage-resolution-note" className="field-label" style={{ fontSize: 12 }}>
                  Resolution / Update Summary (shared with citizen on Resolve / Close)
                </label>
                <textarea
                  id="triage-resolution-note"
                  name="resolution_text"
                  className="textarea"
                  style={{ minHeight: 72 }}
                  placeholder="Enter clear verification or resolution summary..."
                  value={resolutionNote}
                  onChange={(e) => setResolutionNote(e.target.value)}
                  disabled={isClosed}
                />
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => handleStatusUpdate('In Progress')}
                    disabled={!isSubmitted || actionBusy}
                  >
                    Mark In Progress
                  </button>
                  <button
                    type="button"
                    className="btn btn-success"
                    onClick={() => handleStatusUpdate('Resolved')}
                    disabled={isFinalized || actionBusy}
                  >
                    <ClipboardCheck size={15} />
                    <span>Mark Resolved</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => setConfirmCloseOpen(true)}
                    disabled={isClosed || actionBusy}
                  >
                    Close Case
                  </button>
                </div>
              </div>

              {/* Audit Trail & Status Timeline */}
              <div style={{ marginBottom: 14 }}>
                <h3 className="section-heading">Status &amp; Audit Timeline</h3>
                <ol className="timeline">
                  {detailTimeline.map((item, idx) => (
                    <li key={item.key} className={`timeline-item ${item.state}`}>
                      <div className="timeline-marker">
                        {item.state === 'done' ? <Check size={12} /> : idx + 1}
                      </div>
                      <div className="timeline-content">
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: 12.5 }}>{item.title}</strong>
                          <span className="mono" style={{ fontSize: 11, color: 'var(--text-dim)' }}>{item.time}</span>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{item.desc}</div>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>

              {/* Work Orders */}
              {detail.work_orders?.length > 0 && (
                <div style={{ marginBottom: 12 }}>
                  <div className="section-heading">Work Orders ({detail.work_orders.length})</div>
                  {detail.work_orders.map((wo) => (
                    <div
                      key={wo.work_order_id}
                      style={{
                        padding: 8,
                        borderRadius: 8,
                        background: 'var(--bg-elev)',
                        border: '1px solid var(--border)',
                        fontSize: 12,
                        marginBottom: 5,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span>
                          <strong className="mono">{wo.work_order_id}</strong> • {wo.department_name} •{' '}
                          <span className="badge badge-cyan">{wo.status}</span>
                        </span>
                        {wo.status !== 'COMPLETED' && wo.status !== 'CANCELLED' && (
                          <div style={{ display: 'flex', gap: 5 }}>
                            {wo.status !== 'IN_PROGRESS' && (
                              <button
                                type="button"
                                className="btn"
                                style={{ padding: '2px 8px', fontSize: 11, minHeight: 28 }}
                                onClick={() => handleWorkOrderStatus(wo.work_order_id, 'IN_PROGRESS')}
                              >
                                Start
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-success"
                              style={{ padding: '2px 8px', fontSize: 11, minHeight: 28 }}
                              onClick={() => handleWorkOrderStatus(wo.work_order_id, 'COMPLETED')}
                            >
                              Complete
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Citizen Notifications Sent */}
              {detail.citizen_notifications?.length > 0 && (
                <div style={{ marginBottom: 12 }}>
                  <div className="section-heading">Citizen Updates Sent ({detail.citizen_notifications.length})</div>
                  {detail.citizen_notifications.map((cn) => (
                    <div
                      key={cn.notification_id}
                      style={{
                        padding: 7,
                        borderRadius: 8,
                        background: 'var(--bg-elev)',
                        border: '1px solid var(--border)',
                        fontSize: 11.5,
                        marginBottom: 4,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                        <span>
                          <strong className="mono">{cn.notification_id}</strong> • {cn.event_type}
                        </span>
                        <span className={`badge ${cn.is_simulated ? 'badge-high' : 'badge-green'}`}>
                          {cn.delivery_status}
                        </span>
                      </div>
                      <div style={{ color: 'var(--text-muted)', marginTop: 2 }}>{cn.subject}</div>
                    </div>
                  ))}
                </div>
              )}

              <EvidencePanel precedents={detail.rag_precedents} compact />
            </div>
          )}
        </div>
      </div>

      {/* Confirmation Modal for Irreversible Close Case */}
      {confirmCloseOpen && g && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmCloseOpen(false);
          }}
        >
          <div
            className="modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-close-title"
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <h3 id="confirm-close-title" style={{ margin: 0, fontSize: 16 }}>
                Confirm Close Grievance
              </h3>
              <button
                type="button"
                className="rail-toggle-btn"
                aria-label="Close confirmation dialog"
                onClick={() => setConfirmCloseOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <p style={{ margin: '0 0 14px', fontSize: 13.5, color: 'var(--text-muted)', lineHeight: 1.5 }}>
              Closing <strong className="mono">{g.grievance_id}</strong> is final. Closed grievances cannot be reopened or reassigned in this workflow.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
              <button
                ref={cancelCloseBtnRef}
                type="button"
                className="btn"
                onClick={() => setConfirmCloseOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={async () => {
                  setConfirmCloseOpen(false);
                  await handleStatusUpdate('Closed');
                }}
              >
                Confirm &amp; Close Case
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function reqItemIdOrKey(rq) {
  return rq.request_id;
}
