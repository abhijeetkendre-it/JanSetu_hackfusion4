import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  Filter,
  KeyRound,
  Layers,
  Lock,
  MapPin,
  Search,
  ShieldAlert,
  UserCheck,
  Wrench,
} from 'lucide-react';
import { api } from '../api.js';
import EvidencePanel from './EvidencePanel.jsx';
import LiveIncidentMap from './LiveIncidentMap.jsx';
import { LocationPreviewCard } from './LocationWidget.jsx';
import { EvidenceGallery } from './PhotoAttachmentWidget.jsx';

export default function OfficerConsole({ authUser, prefs = {}, categories, departments, talukas, refreshSignal, onMutated }) {
  const PAGE_SIZE = 60;
  const [grievances, setGrievances] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(false);

  const [filters, setFilters] = useState(() => ({
    status: '',
    taluka: '',
    category_id: '',
    department_id: '',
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
  const [resolutionNote, setResolutionNote] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState('');
  const [actionError, setActionError] = useState('');

  const [piiReason, setPiiReason] = useState('');
  const [revealedOriginal, setRevealedOriginal] = useState(null);
  const [piiRequests, setPiiRequests] = useState([]);
  const [adminNotes, setAdminNotes] = useState({});
  const [showLiveMap, setShowLiveMap] = useState(false);
  const [mapPins, setMapPins] = useState([]);
  const [mapLoading, setMapLoading] = useState(false);
  const [mapIncludeResolved, setMapIncludeResolved] = useState(false);
  const [mapPriority, setMapPriority] = useState('');
  const isAdmin = authUser?.role === 'ADMIN';

  const loadQueue = async () => {
    setLoading(true);
    try {
      const res = await api.getGrievances({
        ...filters,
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
      setActionError(err.message);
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
  }, [filters, page]);

  useEffect(() => {
    loadPiiRequests();
  }, [isAdmin]);

  useEffect(() => {
    loadLiveMap();
  }, [mapIncludeResolved, mapPriority, filters.taluka, filters.department_id]);

  const updateFilter = (patch) => {
    setPage(0);
    setFilters((f) => ({ ...f, ...patch }));
  };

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
        reason: 'Reviewed and routed by Grievance Officer Console',
      });
      setActionMessage(`Reassigned to ${res.grievance.department_name} & notified department (${res.notification.notification_id}).`);
      await Promise.all([
        loadDetail(detail.grievance.grievance_id),
        loadQueue(),
        loadLiveMap(),
      ]);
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
      await Promise.all([
        loadDetail(detail.grievance.grievance_id),
        loadQueue(),
        loadLiveMap(),
      ]);
      if (onMutated) onMutated();
    } catch (err) {
      setActionError(err.message);
    } finally {
      setActionBusy(false);
    }
  };

  const handleCreateWorkOrder = async () => {
    if (!detail || actionBusy) return;
    setActionError('');
    setActionMessage('');
    setActionBusy(true);
    try {
      const res = await api.createWorkOrder({
        grievance_id: detail.grievance.grievance_id,
        department_id: assignDeptId || detail.grievance.department_id,
      });
      setActionMessage(`Created work order ${res.work_order.work_order_id} for ${res.work_order.department_name}.`);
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
      setActionError('Please enter a short justification (at least 5 characters) for viewing the original text.');
      return;
    }
    setActionError('');
    setActionMessage('');
    try {
      const res = await api.requestPiiAccess(detail.grievance.grievance_id, piiReason.trim());
      setActionMessage(
        res.already_pending
          ? `Permission request ${res.request.request_id} is already pending Admin review.`
          : `Permission request ${res.request.request_id} sent to Admin for approval.`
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
      setActionMessage(`Decrypted full original text (Audit: ${res.audit_id}).`);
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

  const priorityBadge = (p) => {
    if (p === 'CRITICAL') return 'badge-critical';
    if (p === 'HIGH') return 'badge-high';
    if (p === 'MEDIUM') return 'badge-medium';
    return 'badge-low';
  };

  const g = detail?.grievance;
  const isSubmitted = g?.status === 'Submitted';
  const isClosed = g?.status === 'Closed';
  const isFinalized = g?.status === 'Resolved' || isClosed;
  const pendingPiiRequests = piiRequests.filter((r) => r.status === 'PENDING');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {isAdmin && (
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <KeyRound size={17} color="var(--accent-amber)" />
              Admin Approval Queue — Full Original Text Access Requests ({pendingPiiRequests.length} Pending)
            </h3>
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
                    <th>Grievance & Dept</th>
                    <th>Officer & Reason</th>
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
                                setAdminNotes((prev) => ({ ...prev, [rq.request_id]: e.target.value }))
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
          borderRadius: 12,
          background: 'var(--bg-card)',
          border: '1px solid var(--border)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 13, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <MapPin size={16} color="var(--accent-cyan)" />
            District Live Location Radar
          </span>
          <span className="badge badge-cyan">{mapPins.length} GPS Pin{mapPins.length === 1 ? '' : 's'}</span>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            Plot all active citizen-shared GPS pins together or inspect per-case Google Maps &amp; directions below.
          </span>
        </div>
        <button
          type="button"
          className={`btn ${showLiveMap ? 'btn-primary' : ''}`}
          onClick={() => setShowLiveMap((v) => !v)}
        >
          <Layers size={15} />
          <span>{showLiveMap ? 'Hide Live Incident Map' : `Live Incident Map (${mapPins.length})`}</span>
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
          <h3 className="card-title">
            <Filter size={17} color="var(--accent-blue)" />
            Grievance Triage &amp; Human-Review Queue ({total})
          </h3>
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
              Pending Human Review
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
              Sensitive Only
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
              Exact GPS Only
            </label>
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
            id="triage-taluka-filter"
            name="taluka_filter"
            aria-label="Filter by taluka"
            className="select"
            value={filters.taluka}
            onChange={(e) => updateFilter({ taluka: e.target.value })}
          >
            <option value="">All 16 Talukas</option>
            {Object.keys(talukas).map((t) => (
              <option key={t} value={t}>
                {t}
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

        <div className="table-wrap" style={{ maxHeight: 580, overflowY: 'auto' }}>
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Category & Complaint</th>
                <th>Location</th>
                <th>Priority / SLA</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {loading && grievances.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                    Loading grievances...
                  </td>
                </tr>
              ) : grievances.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', padding: 24, color: 'var(--text-muted)' }}>
                    No grievances found for the active filters.
                  </td>
                </tr>
              ) : (
                grievances.map((row) => (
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
                        {row.complaint_text.slice(0, 105)}
                        {row.complaint_text.length > 105 ? '...' : ''}
                      </div>
                      {row.related_grievance_ids?.length > 0 && (
                        <div style={{ fontSize: 11, color: 'var(--accent-amber)', marginTop: 3 }}>
                          Linked cluster: {row.related_grievance_ids.join(', ')}
                        </div>
                      )}
                      {row.attachment_count > 0 && (
                        <span className="badge badge-medium" style={{ marginTop: 4, fontSize: 10 }}>
                          <Camera size={10} /> {row.attachment_count} Photo{row.attachment_count === 1 ? '' : 's'}
                        </span>
                      )}
                    </td>
                    <td style={{ fontSize: 12 }}>
                      <div>{row.broad_location_taluka}</div>
                      <div style={{ color: 'var(--text-dim)' }}>{row.broad_location_locality}</div>
                      {(row.has_exact_location || (row.location_lat != null && row.location_lng != null)) && (
                        <span className="badge badge-cyan" style={{ marginTop: 3, fontSize: 10 }}>
                          <MapPin size={10} /> Exact Pin
                        </span>
                      )}
                    </td>
                    <td>
                      <span className={`badge ${priorityBadge(row.priority)}`}>{row.priority}</span>
                      <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 4 }}>
                        {row.sla_days}d SLA • {row.sla_info?.sla_state}
                      </div>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600, fontSize: 12.5 }}>{row.status}</div>
                      {row.human_review_required && (
                        <div style={{ fontSize: 11, color: 'var(--accent-purple)' }}>Human Review Req.</div>
                      )}
                      {row.ai_auto_closed && (
                        <div style={{ fontSize: 11, color: 'var(--accent-green)' }}>AI Auto-Closed</div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {total > 0 && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 10, fontSize: 12, color: 'var(--text-muted)' }}>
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

      {/* Right: Officer Inspector & Human-in-the-Loop Controls */}
      <div className="card">
        <div className="card-header">
          <h3 className="card-title">
            <UserCheck size={18} color="var(--accent-green)" />
            Officer Decision & Policy Control {g ? `— ${g.grievance_id}` : ''}
          </h3>
          {g && (
            <span className={`badge ${priorityBadge(g.priority)}`}>
              {g.priority} • {g.status}
            </span>
          )}
        </div>

        {detailLoading || !g ? (
          <div className="empty-state">
            Select a grievance from the queue to inspect policy gates, similar precedents, and dispatch actions.
          </div>
        ) : (
          <div>
            {g.sensitive && (
              <div className="alert-box alert-sensitive">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                  <ShieldAlert size={16} />
                  Protected Confidential Case
                </div>
                <div style={{ fontSize: 12, marginTop: 3 }}>
                  Automated closure is disabled for sensitive categories. Only an authorized officer can review and resolve this case.
                </div>
              </div>
            )}

            {actionMessage && (
              <div className="alert-box alert-ok">
                <CheckCircle2 size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                {actionMessage}
              </div>
            )}
            {actionError && (
              <div className="alert-box alert-error">
                <AlertCircle size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                {actionError}
              </div>
            )}

            <div className="surface-box" style={{ marginBottom: 12, fontSize: 13 }}>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>
                {g.category} → {g.subcategory}
              </div>
              <div style={{ color: 'var(--text-muted)', lineHeight: 1.55, marginBottom: 10 }}>{g.complaint_text}</div>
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
                    <span className="mono">{g.sla_info?.due_date}</span> ({g.sla_info?.sla_state})
                  </span>
                </div>
                <div className="kv-item">
                  <span className="kv-label">Delay Risk</span>
                  <span className="kv-value mono">{Math.round((g.sla_info?.delay_risk_score || 0) * 100)}%</span>
                </div>
                <div className="kv-item">
                  <span className="kv-label">Resolution Actor</span>
                  <span className="kv-value">{g.resolution_actor}</span>
                </div>
                <div className="kv-item">
                  <span className="kv-label">Origin</span>
                  <span className="kv-value">{g.data_origin}</span>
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
                        <span className="mono">{g.citizen_mobile || '—'}</span>{' '}
                        {g.hide_personal_details && (
                          <span className="badge badge-purple" style={{ fontSize: 10 }}>Hidden</span>
                        )}
                      </span>
                    </div>
                    {g.citizen_email && (
                      <div className="kv-item" style={{ gridColumn: '1 / -1' }}>
                        <span className="kv-label">Citizen Email</span>
                        <span className="kv-value mono">{g.citizen_email}</span>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            {g.location_lat != null && g.location_lng != null ? (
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
            ) : (
              g.has_exact_location && (
                <div
                  style={{
                    background: 'var(--bg-elev)',
                    border: '1px solid var(--border)',
                    borderRadius: 10,
                    padding: '9px 12px',
                    marginBottom: 12,
                    fontSize: 12,
                    color: 'var(--text-muted)',
                  }}
                >
                  <MapPin size={13} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                  Exact incident GPS coordinates are restricted to the assigned department officer or Admin.
                </div>
              )
            )}

            {detail.attachments?.length > 0 && (
              <EvidenceGallery
                grievanceId={g.grievance_id}
                attachments={detail.attachments}
                title="Citizen Evidence Photos"
              />
            )}

            {/* Protected PII Vault & Admin Permission Flow */}
            {detail.has_pii_vault && (
              <div
                style={{
                  background: 'var(--amber-soft)',
                  border: '1px solid var(--amber)',
                  borderRadius: 10,
                  padding: 11,
                  marginBottom: 12,
                  fontSize: 12,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontWeight: 700, color: 'var(--accent-amber)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Lock size={14} />
                    Protected Original Message (PII Masked by Default)
                  </span>
                  {detail.pii_detected?.length > 0 && (
                    <span className="badge badge-high">{detail.pii_detected.join(', ')}</span>
                  )}
                </div>

                {revealedOriginal ? (
                  <div
                    style={{
                      padding: 9,
                      borderRadius: 8,
                      background: 'var(--green-soft)',
                      border: '1px solid var(--green)',
                      color: 'var(--text)',
                      lineHeight: 1.5,
                    }}
                  >
                    <div style={{ fontWeight: 700, marginBottom: 4 }}>Decrypted Full Original Text (Audited):</div>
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
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ color: 'var(--accent-green)' }}>
                      {isAdmin
                        ? 'Admin privileges allow audited decryption.'
                        : `Admin approved (${detail.pii_access_request.request_id}).`}
                    </span>
                    <button type="button" className="btn btn-success" style={{ padding: '5px 10px', fontSize: 12 }} onClick={handleRevealOriginal}>
                      <Eye size={13} /> View Full Original Text
                    </button>
                  </div>
                ) : detail.pii_access_request?.status === 'PENDING' ? (
                  <div style={{ color: 'var(--accent-amber)' }}>
                    Request <span className="mono">{detail.pii_access_request.request_id}</span> is{' '}
                    <strong>PENDING</strong> Admin approval. (Reason: {detail.pii_access_request.reason})
                  </div>
                ) : (
                  <div>
                    {detail.pii_access_request?.status === 'REJECTED' && (
                      <div style={{ color: 'var(--accent-red)', marginBottom: 6 }}>
                        Previous request ({detail.pii_access_request.request_id}) was REJECTED by Admin:{' '}
                        {detail.pii_access_request.admin_note || 'No reason provided.'}
                      </div>
                    )}
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input
                        id="triage-pii-reason"
                        name="pii_reason"
                        aria-label="Justification for Admin to unlock full original message"
                        className="input"
                        style={{ padding: '6px 9px', fontSize: 12 }}
                        placeholder="Justification for Admin to unlock full original message..."
                        value={piiReason}
                        onChange={(e) => setPiiReason(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: '6px 10px', fontSize: 12, whiteSpace: 'nowrap' }}
                        onClick={handleRequestPiiAccess}
                      >
                        <KeyRound size={13} /> Request Admin Access
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Department Reassignment & Work Order */}
            <div style={{ marginBottom: 14 }}>
              <label htmlFor="triage-assign-dept" style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 5 }}>
                Assigned Department ({g.department_name})
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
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
                <button
                  type="button"
                  className="btn"
                  onClick={handleReassign}
                  disabled={isFinalized || actionBusy}
                  title={isFinalized ? `Cannot reassign a ${g.status} grievance` : 'Reassign to selected department'}
                >
                  Reassign
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={handleCreateWorkOrder}
                  disabled={isFinalized || actionBusy}
                  title={isFinalized ? `Cannot create work order for a ${g.status} grievance` : 'Create new field work order'}
                >
                  <Wrench size={14} /> Work Order
                </button>
              </div>
            </div>

            {/* Officer Resolution Controls */}
            <div style={{ marginBottom: 14 }}>
              <label htmlFor="triage-resolution-note" style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 5 }}>
                Officer Review / Resolution Notes
              </label>
              <textarea
                id="triage-resolution-note"
                name="resolution_text"
                className="textarea"
                style={{ minHeight: 68 }}
                placeholder="Enter verification notes or resolution summary..."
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
                  title={!isSubmitted ? `Only Submitted cases can move to In Progress (current: ${g.status})` : 'Mark grievance In Progress'}
                >
                  Mark In Progress
                </button>
                <button
                  type="button"
                  className="btn btn-success"
                  onClick={() => handleStatusUpdate('Resolved')}
                  disabled={isFinalized || actionBusy}
                  title={isFinalized ? `Grievance is already ${g.status}` : 'Mark grievance Resolved'}
                >
                  <ClipboardCheck size={15} /> Mark Resolved
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => handleStatusUpdate('Closed')}
                  disabled={isClosed || actionBusy}
                  title={isClosed ? 'Grievance is already Closed' : 'Close grievance case'}
                >
                  Close Case
                </button>
              </div>
            </div>

            {/* Work Orders & Precedents */}
            {detail.work_orders?.length > 0 && (
              <div style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 5 }}>
                  Work Orders ({detail.work_orders.length})
                </div>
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
                              style={{ padding: '2px 8px', fontSize: 11 }}
                              onClick={() => handleWorkOrderStatus(wo.work_order_id, 'IN_PROGRESS')}
                            >
                              Start
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-success"
                            style={{ padding: '2px 8px', fontSize: 11 }}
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

            {detail.citizen_notifications?.length > 0 && (
              <div style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 5 }}>
                  Citizen Update Notifications ({detail.citizen_notifications.length})
                </div>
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
                        <strong className="mono">{cn.notification_id}</strong> • {cn.event_type} ({cn.channel})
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
    </div>
  );
}

