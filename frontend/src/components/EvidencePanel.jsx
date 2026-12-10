import React from 'react';
import { ShieldAlert } from 'lucide-react';

export default function EvidencePanel({
  precedents = [],
  compact = false,
}) {
  if (!precedents || precedents.length === 0) {
    return null;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Top-k Retrieved Precedents with Per-Case Explainable Rationale */}
      {precedents.length > 0 && (
        <div>
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Similar Past Cases ({precedents.length})</span>
            <span style={{ color: 'var(--text-dim)', fontWeight: 400, fontSize: 11 }}>
              Reference precedents for officer review
            </span>
          </div>

          {precedents.map((p) => (
            <div
              key={p.grievance_id}
              style={{
                padding: compact ? '8px 10px' : '10px 12px',
                borderRadius: 9,
                background: 'var(--bg-elev)',
                border: '1px solid var(--border)',
                marginBottom: 7,
                fontSize: 12,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
                <span>
                  <strong className="mono">{p.grievance_id}</strong> • {p.category_id} ({p.taluka}) •{' '}
                  <span style={{ color: p.status === 'Resolved' || p.status === 'Closed' ? 'var(--accent-green)' : 'var(--accent-amber)' }}>
                    {p.status}
                  </span>
                  {p.sensitive && (
                    <span className="badge badge-purple" style={{ marginLeft: 6, fontSize: 10 }}>
                      <ShieldAlert size={10} /> Sensitive
                    </span>
                  )}
                </span>
                <div style={{ display: 'flex', gap: 5 }}>
                  <span className="badge badge-cyan mono" title="Pure 192-D Dense Vector Cosine Similarity">
                    Cosine {Math.round((p.semantic_similarity ?? p.similarity_score) * 100)}%
                  </span>
                  <span className="badge badge-medium mono" title="Combined Rank Score (Dense Cosine + Category/Taluka/Resolution)">
                    Rank {Math.round(p.similarity_score * 100)}%
                  </span>
                </div>
              </div>

              <div style={{ color: 'var(--text-muted)', lineHeight: 1.45 }}>{p.complaint_snippet}</div>

              {p.resolution_text && (
                <div style={{ color: 'var(--accent-green)', marginTop: 4, fontSize: 11.5 }}>
                  <strong>Past Action ({p.resolution_actor}):</strong> {p.resolution_text}
                  {p.resolution_days ? ` (${p.resolution_days}d vs ${p.sla_days}d SLA${p.sla_met === false ? ' — Breached' : ' — Met'})` : ''}
                  {p.citizen_feedback && p.citizen_feedback !== 'Not yet provided' ? ` • Feedback: ${p.citizen_feedback}` : ''}
                </div>
              )}

              {p.evidence_rationale && (
                <div
                  style={{
                    marginTop: 6,
                    padding: '6px 8px',
                    borderRadius: 7,
                    background: 'var(--bg)',
                    border: '1px solid var(--border)',
                    fontSize: 11,
                  }}
                >
                  <div style={{ color: 'var(--accent-blue)', marginBottom: 3 }}>
                    <strong>Why Retrieved:</strong> {p.evidence_rationale.why_retrieved}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    <span className="badge badge-low" style={{ fontSize: 10 }}>
                      {p.evidence_rationale.evidence_role}
                    </span>
                    {p.evidence_rationale.matched_semantic_concepts?.map((c) => (
                      <span key={c} className="badge badge-purple" style={{ fontSize: 10 }}>
                        {c}
                      </span>
                    ))}
                    {p.evidence_rationale.alignment_signals?.map((sig) => (
                      <span key={sig} className="badge badge-green" style={{ fontSize: 10 }}>
                        {sig}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
