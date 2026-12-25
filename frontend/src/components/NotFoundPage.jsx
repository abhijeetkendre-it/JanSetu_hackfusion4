import { ArrowLeft, FileText, Search } from 'lucide-react';

export default function NotFoundPage({ invalidRoute = '', onNavigate }) {
  return (
    <div className="card" style={{ maxWidth: 620, margin: '24px auto' }} role="region" aria-labelledby="not-found-h1">
      <div className="card-header">
        <div>
          <span className="badge badge-medium" style={{ marginBottom: 8 }}>404 — Page Not Found</span>
          <h1 id="not-found-h1" className="page-h1" style={{ fontSize: '1.4rem' }}>
            We couldn&apos;t find that page.
          </h1>
          <p className="card-subtitle">
            {invalidRoute
              ? `The requested route (${invalidRoute}) does not exist in JanSetu.`
              : 'The link you followed may be outdated or mistyped.'}
          </p>
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        <button type="button" className="btn btn-primary" onClick={() => onNavigate('home')}>
          <ArrowLeft size={15} />
          <span>Return to Home</span>
        </button>
        <button type="button" className="btn" onClick={() => onNavigate('intake')}>
          <FileText size={15} />
          <span>Submit a Grievance</span>
        </button>
        <button type="button" className="btn" onClick={() => onNavigate('public')}>
          <Search size={15} />
          <span>Track a Grievance</span>
        </button>
      </div>
    </div>
  );
}
