import { ArrowLeft, Cookie, FileText, HelpCircle, Shield } from 'lucide-react';

export default function LegalPages({ page = 'privacy', onNavigate }) {
  const goBack = () => onNavigate && onNavigate('home');

  return (
    <div style={{ maxWidth: 820, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <button type="button" className="btn" onClick={goBack}>
          <ArrowLeft size={15} />
          <span>Back to Home</span>
        </button>
      </div>

      {page === 'privacy' && (
        <article className="card" aria-labelledby="legal-privacy-h1">
          <div className="card-header">
            <div>
              <h1 id="legal-privacy-h1" className="page-h1" style={{ fontSize: '1.35rem', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Shield size={20} color="var(--accent-blue)" />
                <span>Privacy Policy</span>
              </h1>
              <p className="card-subtitle">
                Draft notice for MVP evaluation — marked for final legal and departmental review before public launch.
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13.5, color: 'var(--text-muted)', lineHeight: 1.6 }}>
            <section>
              <h2 style={{ fontSize: 15, color: 'var(--text)', margin: '0 0 6px' }}>1. Information We Collect</h2>
              <p style={{ margin: 0 }}>
                When you submit a grievance, JanSetu collects your grievance description, locality/taluka (if provided), full name, mobile number, optional email address, and any optional GPS coordinates or photos you choose to attach.
              </p>
            </section>

            <section>
              <h2 style={{ fontSize: 15, color: 'var(--text)', margin: '0 0 6px' }}>2. Why Information Is Requested</h2>
              <p style={{ margin: 0 }}>
                Your name and mobile number are requested so the assigned department can verify the report and send status updates. Email is optional and used for verification codes and grievance status notifications. Exact coordinates and photos help field teams locate and resolve physical civic issues.
              </p>
            </section>

            <section>
              <h2 style={{ fontSize: 15, color: 'var(--text)', margin: '0 0 6px' }}>3. Privacy Safeguards in This Portal</h2>
              <p style={{ margin: 0 }}>
                You can choose to hide personal details from general officer views. Sensitive grievance categories mask personal identifiers automatically and restrict full-text access unless approved through an audited review workflow. Uploaded JPEG/PNG photos have EXIF metadata stripped automatically on the server.
              </p>
            </section>

            <section className="surface-box">
              <strong style={{ color: 'var(--text)' }}>Legal Review Placeholder:</strong> Retention periods, data controller contact details, and statutory grievance redressal disclosures must be finalized by the operating authority prior to production deployment.
            </section>
          </div>
        </article>
      )}

      {page === 'terms' && (
        <article className="card" aria-labelledby="legal-terms-h1">
          <div className="card-header">
            <div>
              <h1 id="legal-terms-h1" className="page-h1" style={{ fontSize: '1.35rem', display: 'flex', alignItems: 'center', gap: 8 }}>
                <FileText size={20} color="var(--accent-blue)" />
                <span>Terms &amp; Conditions</span>
              </h1>
              <p className="card-subtitle">
                Draft terms for MVP evaluation — marked for final legal review before public launch.
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13.5, color: 'var(--text-muted)', lineHeight: 1.6 }}>
            <section>
              <h2 style={{ fontSize: 15, color: 'var(--text)', margin: '0 0 6px' }}>1. Appropriate Use</h2>
              <p style={{ margin: 0 }}>
                JanSetu is intended for submitting and tracking civic grievances and for authorized officers to manage assigned complaints. Do not submit abusive, fraudulent, or unrelated content, and do not attempt unauthorized access to officer accounts or restricted records.
              </p>
            </section>

            <section>
              <h2 style={{ fontSize: 15, color: 'var(--text)', margin: '0 0 6px' }}>2. Emergency Services Notice</h2>
              <p style={{ margin: 0 }}>
                This grievance portal is not an emergency dispatch service. For immediate life-safety, medical, fire, or law-enforcement emergencies, contact your local emergency helpline directly.
              </p>
            </section>

            <section>
              <h2 style={{ fontSize: 15, color: 'var(--text)', margin: '0 0 6px' }}>3. Evaluation &amp; Sample Data</h2>
              <p style={{ margin: 0 }}>
                In development or demonstration deployments, preloaded records and simulated notifications are provided for testing only and do not represent live public service metrics.
              </p>
            </section>

            <section className="surface-box">
              <strong style={{ color: 'var(--text)' }}>Legal Review Placeholder:</strong> Governing jurisdiction, SLA service commitments, and formal escalation procedures should be reviewed and inserted by legal counsel prior to production release.
            </section>
          </div>
        </article>
      )}

      {page === 'cookies' && (
        <article className="card" aria-labelledby="legal-cookies-h1">
          <div className="card-header">
            <div>
              <h1 id="legal-cookies-h1" className="page-h1" style={{ fontSize: '1.35rem', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Cookie size={20} color="var(--accent-blue)" />
                <span>Cookies &amp; Browser Storage Notice</span>
              </h1>
              <p className="card-subtitle">
                How JanSetu uses cookies and local browser storage.
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13.5, color: 'var(--text-muted)', lineHeight: 1.6 }}>
            <section>
              <h2 style={{ fontSize: 15, color: 'var(--text)', margin: '0 0 6px' }}>1. Essential Session Storage &amp; Authentication Cookies</h2>
              <p style={{ margin: 0 }}>
                When you sign in, JanSetu uses an HTTP-only refresh cookie (<span className="mono">jansetu_refresh_token</span>) and browser <span className="mono">sessionStorage</span> to keep you signed in and store your temporary grievance tracking receipt tokens on this device.
              </p>
            </section>

            <section>
              <h2 style={{ fontSize: 15, color: 'var(--text)', margin: '0 0 6px' }}>2. Display &amp; Accessibility Preferences</h2>
              <p style={{ margin: 0 }}>
                Your theme choice (light or dark), text size, and intake defaults are saved in <span className="mono">localStorage</span> on your browser. You can clear saved tracking tokens anytime from the Settings page.
              </p>
            </section>

            <section>
              <h2 style={{ fontSize: 15, color: 'var(--text)', margin: '0 0 6px' }}>3. Language Translation</h2>
              <p style={{ margin: 0 }}>
                If you switch the website language to Marathi or Hindi, a <span className="mono">googtrans</span> preference cookie is set and Google Translate&apos;s client widget translates page labels. Returning to English clears that cookie.
              </p>
            </section>
          </div>
        </article>
      )}

      {page === 'support' && (
        <article className="card" aria-labelledby="legal-support-h1">
          <div className="card-header">
            <div>
              <h1 id="legal-support-h1" className="page-h1" style={{ fontSize: '1.35rem', display: 'flex', alignItems: 'center', gap: 8 }}>
                <HelpCircle size={20} color="var(--accent-blue)" />
                <span>Support &amp; Help</span>
              </h1>
              <p className="card-subtitle">
                Guidance for submitting, tracking, and resolving grievances on JanSetu.
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13.5, color: 'var(--text-muted)', lineHeight: 1.6 }}>
            <section>
              <h2 style={{ fontSize: 15, color: 'var(--text)', margin: '0 0 6px' }}>Common Citizen Actions</h2>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                <li>
                  <strong>Submit a new complaint:</strong>{' '}
                  <button type="button" className="footer-link-btn" onClick={() => onNavigate('intake')}>
                    Go to Submit Grievance
                  </button>
                </li>
                <li>
                  <strong>Check status using a Reference ID:</strong>{' '}
                  <button type="button" className="footer-link-btn" onClick={() => onNavigate('public')}>
                    Go to Track Grievance
                  </button>
                </li>
                <li>
                  <strong>View past grievances on your account:</strong>{' '}
                  <button type="button" className="footer-link-btn" onClick={() => onNavigate('auth')}>
                    Sign In
                  </button>
                </li>
              </ul>
            </section>

            <section className="surface-box">
              <strong style={{ color: 'var(--text)' }}>Support Contact (Placeholder for Deployment):</strong> Official helpline phone numbers and support email addresses are not published in this MVP build and should be configured by the deploying civic authority before public launch.
            </section>
          </div>
        </article>
      )}
    </div>
  );
}
