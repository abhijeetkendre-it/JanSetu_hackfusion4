import { ArrowRight, CheckCircle2, FileText, Lock, LogIn, Search, ShieldCheck, UserCog } from 'lucide-react';

export default function LandingPage({
  authUser,
  categories = [],
  categoriesLoading = false,
  categoriesError = '',
  onNavigate,
}) {
  const isOfficer = Boolean(authUser?.is_officer);
  const isCitizen = Boolean(authUser?.is_citizen);

  const groupedCategories = categories.reduce((acc, cat) => {
    const key = cat.category || 'Other Services';
    if (!acc[key]) acc[key] = [];
    acc[key].push(cat);
    return acc;
  }, {});
  const categoryGroups = Object.entries(groupedCategories);

  return (
    <div className="landing-stack">
      {/* Primary Value Proposition & Immediate Actions */}
      <section className="landing-banner" aria-labelledby="landing-h1">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 240 }}>
            <h1 id="landing-h1" className="page-h1">
              Submit and track civic grievances in one place.
            </h1>
            <p className="page-lead">
              JanSetu connects citizens with the responsible municipal or district department. File a complaint in English, Hindi, or Marathi, get a Reference ID right away, and follow every update through resolution.
            </p>
          </div>
        </div>

        <div className="landing-cta-row">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onNavigate('intake')}
          >
            <FileText size={16} />
            <span>Submit a Grievance</span>
            <ArrowRight size={15} />
          </button>

          <button
            type="button"
            className="btn"
            onClick={() => onNavigate('public')}
          >
            <Search size={16} />
            <span>Track a Grievance</span>
          </button>

          {isOfficer ? (
            <button
              type="button"
              className="btn"
              onClick={() => onNavigate('officer')}
            >
              <UserCog size={16} />
              <span>Open Officer Dashboard</span>
            </button>
          ) : isCitizen ? (
            <button
              type="button"
              className="btn"
              onClick={() => onNavigate('history')}
            >
              <CheckCircle2 size={16} />
              <span>My Grievances</span>
            </button>
          ) : (
            <button
              type="button"
              className="btn"
              onClick={() => onNavigate('auth')}
            >
              <LogIn size={16} />
              <span>Sign In</span>
            </button>
          )}
        </div>

        <div className="landing-facts-grid" aria-label="Who JanSetu serves">
          <div className="landing-fact">
            <div className="landing-fact-title">For Citizens</div>
            <div className="landing-fact-desc">
              Report local civic issues, attach photos or location if helpful, and check status anytime using your Reference ID.
            </div>
          </div>
          <div className="landing-fact">
            <div className="landing-fact-title">For Department Officers</div>
            <div className="landing-fact-desc">
              Review assigned grievances, filter by status or SLA deadline, add notes, reassign departments, and record resolutions.
            </div>
          </div>
          <div className="landing-fact">
            <div className="landing-fact-title">What To Do Next</div>
            <div className="landing-fact-desc">
              Start a new complaint without creating an account, look up an existing Reference ID, or sign in to view your full history.
            </div>
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section className="card" aria-labelledby="how-it-works-heading">
        <div className="card-header">
          <div>
            <h2 id="how-it-works-heading" className="card-title">
              How JanSetu Works
            </h2>
            <p className="card-subtitle">
              A clear, four-step process from submission to resolution.
            </p>
          </div>
        </div>

        <div className="steps-grid">
          <div className="step-card">
            <span className="step-num-badge">1</span>
            <h3 style={{ margin: '0 0 4px', fontSize: 14, fontWeight: 700 }}>Describe the issue</h3>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-muted)' }}>
              Enter what happened, select your locality if known, and add your contact details for updates.
            </p>
          </div>

          <div className="step-card">
            <span className="step-num-badge">2</span>
            <h3 style={{ margin: '0 0 4px', fontSize: 14, fontWeight: 700 }}>Receive a Reference ID</h3>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-muted)' }}>
              Your grievance is logged with a unique Reference ID (such as <span className="mono">GRV-00001</span>) and routed to the matching department.
            </p>
          </div>

          <div className="step-card">
            <span className="step-num-badge">3</span>
            <h3 style={{ margin: '0 0 4px', fontSize: 14, fontWeight: 700 }}>Officer review &amp; action</h3>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-muted)' }}>
              An authorized officer reviews the complaint, updates the status, and coordinates field action within the target SLA window.
            </p>
          </div>

          <div className="step-card">
            <span className="step-num-badge">4</span>
            <h3 style={{ margin: '0 0 4px', fontSize: 14, fontWeight: 700 }}>Track &amp; confirm</h3>
            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--text-muted)' }}>
              Follow the status timeline on the tracking page and share whether the resolution addressed your issue.
            </p>
          </div>
        </div>
      </section>

      {/* Trust & Transparency */}
      <section className="card" aria-labelledby="trust-heading">
        <div className="card-header">
          <div>
            <h2 id="trust-heading" className="card-title">
              <ShieldCheck size={18} color="var(--accent-cyan)" />
              Privacy, Accountability &amp; Transparency
            </h2>
            <p className="card-subtitle">
              Built to protect citizen privacy while keeping officer actions auditable.
            </p>
          </div>
        </div>

        <div className="grid-2" style={{ gap: 14 }}>
          <div className="surface-box">
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, fontSize: 13.5, marginBottom: 6 }}>
              <Lock size={15} color="var(--accent-blue)" />
              <span>Personal Detail Protection</span>
            </div>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.55 }}>
              Personal identifiers in grievance text and optional contact fields can be masked from general views. Sensitive categories automatically restrict public visibility and require authorized officer handling. Uploaded photos strip EXIF metadata before storage.
            </p>
          </div>

          <div className="surface-box">
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, fontSize: 13.5, marginBottom: 6 }}>
              <CheckCircle2 size={15} color="var(--accent-green)" />
              <span>Recorded Audit Trail &amp; Demo Notice</span>
            </div>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.55 }}>
              Department assignments, status updates, and resolution notes are logged with timestamps.{' '}
              <strong>Sample dataset notice:</strong> Preloaded Nanded District records and department dispatch endpoints in this environment are sample/demo data for evaluation.
            </p>
          </div>
        </div>
      </section>

      {/* Supported Grievance Categories */}
      <section className="card" aria-labelledby="categories-heading">
        <div className="card-header">
          <div>
            <h2 id="categories-heading" className="card-title">
              Supported Grievance Categories
            </h2>
            <p className="card-subtitle">
              Categories currently configured in this portal and routed to their respective departments.
            </p>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => onNavigate('intake')}>
            <span>Start Submission</span>
            <ArrowRight size={14} />
          </button>
        </div>

        {categoriesLoading ? (
          <div className="surface-box" role="status" aria-live="polite" style={{ color: 'var(--text-muted)', fontSize: 13 }}>
            Loading supported grievance categories...
          </div>
        ) : categoriesError ? (
          <div className="alert-box alert-error" role="alert">
            {categoriesError}
          </div>
        ) : categoryGroups.length === 0 ? (
          <div className="empty-state">
            No grievance categories are currently available from the server.
          </div>
        ) : (
          <div className="category-grid">
            {categoryGroups.map(([groupName, items]) => (
              <div key={groupName} className="category-item">
                <div style={{ fontWeight: 700, color: 'var(--text)', marginBottom: 4 }}>
                  {groupName}
                </div>
                <div style={{ color: 'var(--text-muted)', fontSize: 12, lineHeight: 1.45 }}>
                  {items
                    .slice(0, 4)
                    .map((c) => c.subcategory)
                    .join(' • ')}
                  {items.length > 4 ? ` (+${items.length - 4} more)` : ''}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
