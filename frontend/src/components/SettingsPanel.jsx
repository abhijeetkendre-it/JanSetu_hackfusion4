import { useEffect, useState } from 'react';
import {
  BellRing,
  CheckCircle2,
  EyeOff,
  Globe,
  KeyRound,
  LogIn,
  LogOut,
  Mail,
  MapPin,
  Mic,
  Moon,
  Settings as SettingsIcon,
  Shield,
  SlidersHorizontal,
  Sun,
  Trash2,
  Type,
  UserCheck,
  Users,
} from 'lucide-react';
import { api } from '../api.js';
import { getTranslator } from '../translations.js';

const LANGUAGE_OPTIONS = [
  { code: 'en', label: 'English', native: 'English' },
  { code: 'mr', label: 'Marathi', native: 'मराठी' },
  { code: 'hi', label: 'Hindi', native: 'हिन्दी' },
];

export default function SettingsPanel({
  lang = 'en',
  translating = false,
  translateNotice = '',
  onChangeLang,
  theme = 'light',
  onChangeTheme,
  prefs = {},
  onUpdatePrefs,
  talukas = {},
  departments = [],
  authUser,
  onUpdateAuthUser,
  onMutated,
  onOpenAuth,
  onLogout,
}) {
  const t = getTranslator();
  const isCitizen = Boolean(authUser?.is_citizen);
  const isOfficer = Boolean(authUser?.is_officer);
  const isAdmin = authUser?.role === 'ADMIN';
  const isSignedIn = isCitizen || isOfficer;

  // Citizen profile edit state
  const [profileName, setProfileName] = useState(authUser?.name || '');
  const [profileMobile, setProfileMobile] = useState(authUser?.mobile || '');
  const [profileNewPass, setProfileNewPass] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);

  // Local token cleanup state
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Admin management state
  const [adminUsers, setAdminUsers] = useState([]);
  const [newUser, setNewUser] = useState({
    username: '',
    password: '',
    role: 'HUMAN_OFFICER',
    department: 'D001',
  });
  const [testEmailTo, setTestEmailTo] = useState('');
  const [testingEmail, setTestingEmail] = useState(false);
  const [sweeping, setSweeping] = useState(false);

  useEffect(() => {
    if (isCitizen) {
      setProfileName(authUser?.name || '');
      setProfileMobile(authUser?.mobile || '');
    }
  }, [isCitizen, authUser]);

  const loadAdminUsers = async () => {
    if (!isAdmin) return;
    try {
      const res = await api.listAdminUsers();
      setAdminUsers(res.users || []);
    } catch {
      // ignore if unauthorized
    }
  };

  useEffect(() => {
    loadAdminUsers();
  }, [isAdmin]);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setStatusMsg('');
    setErrorMsg('');
    setProfileSaving(true);
    try {
      const payload = {
        name: profileName.trim(),
        mobile: profileMobile.trim(),
      };
      if (profileNewPass.trim()) {
        payload.new_password = profileNewPass;
      }
      const res = await api.updateCitizenProfile(payload);
      if (res?.user && onUpdateAuthUser) {
        onUpdateAuthUser(res.user);
      }
      setProfileNewPass('');
      setStatusMsg('Profile updated and saved to your account.');
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setProfileSaving(false);
    }
  };

  const handleClearTrackingTokens = () => {
    setErrorMsg('');
    try {
      sessionStorage.removeItem('jansetu_tracking_tokens');
      setStatusMsg('Cleared locally saved grievance tracking tokens from this browser.');
    } catch {
      setErrorMsg('Could not access browser session storage.');
    }
  };

  const handleCreateUser = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    try {
      const depts = newUser.role === 'ADMIN' ? ['*'] : [newUser.department];
      await api.upsertAdminUser({
        username: newUser.username,
        password: newUser.password,
        role: newUser.role,
        departments: depts,
      });
      setStatusMsg(`Saved user '${newUser.username}' (${newUser.role}).`);
      setNewUser({ username: '', password: '', role: 'HUMAN_OFFICER', department: 'D001' });
      await loadAdminUsers();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleToggleUserActive = async (u) => {
    setErrorMsg('');
    setStatusMsg('');
    try {
      await api.updateAdminUser(u.username, { is_active: !u.is_active });
      setStatusMsg(`Updated '${u.username}' (${!u.is_active ? 'Activated' : 'Deactivated'}).`);
      await loadAdminUsers();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleTestSmtpEmail = async (e) => {
    e.preventDefault();
    if (!testEmailTo.trim()) return;
    setErrorMsg('');
    setStatusMsg('');
    setTestingEmail(true);
    try {
      const res = await api.testAdminEmail(testEmailTo.trim());
      if (res.delivery_status === 'SMTP_FAILED_LOGGED') {
        setErrorMsg(`SMTP test failed (${res.smtp_host}:${res.smtp_port}): ${res.error}`);
      } else {
        setStatusMsg(`Test email to ${res.to_email}: ${res.delivery_status} (${res.smtp_host}).`);
      }
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setTestingEmail(false);
    }
  };

  const handleSlaSweep = async () => {
    setErrorMsg('');
    setStatusMsg('');
    setSweeping(true);
    try {
      const res = await api.runSlaSweep(25);
      setStatusMsg(
        `SLA reminder sweep complete: ${res.dispatched_count} reminder(s) dispatched, ${res.skipped_already_notified} already notified today.`
      );
      if (onMutated) onMutated();
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setSweeping(false);
    }
  };

  const talukaList = Object.keys(talukas || {});

  return (
    <div style={{ maxWidth: 820, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div className="card">
        <div className="card-header">
          <div>
            <h1 className="page-h1" style={{ fontSize: '1.35rem', display: 'flex', alignItems: 'center', gap: 8 }}>
              <SettingsIcon size={19} color="var(--accent-blue)" />
              <span>{t('settingsTitle')}</span>
            </h1>
            <p className="card-subtitle">
              {t('settingsSubtitle')}
            </p>
          </div>
        </div>

        {statusMsg && (
          <div className="alert-box alert-ok" style={{ marginBottom: 14 }}>
            <CheckCircle2 size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            {statusMsg}
          </div>
        )}
        {errorMsg && (
          <div className="alert-box alert-error" style={{ marginBottom: 14 }}>
            {errorMsg}
          </div>
        )}

        {/* 1. Website Language */}
        <div
          style={{
            padding: 14,
            borderRadius: 12,
            background: 'var(--bg-elev)',
            border: '1px solid var(--border)',
            marginBottom: 14,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 14, marginBottom: 4 }}>
            <Globe size={16} color="var(--accent-blue)" />
            {t('languageTitle')}
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 12 }}>
            {t('languageDesc')}
          </div>
          <div className="grid-3">
            {LANGUAGE_OPTIONS.map((opt) => (
              <button
                key={opt.code}
                type="button"
                className={`btn ${lang === opt.code ? 'btn-primary' : ''} notranslate`}
                translate="no"
                style={{ flexDirection: 'column', gap: 2, padding: '10px 12px' }}
                disabled={translating}
                onClick={() => onChangeLang && onChangeLang(opt.code)}
              >
                <span style={{ fontWeight: 600 }}>{opt.native}</span>
                <span style={{ fontSize: 11.5, opacity: 0.85 }}>{opt.label}</span>
              </button>
            ))}
          </div>
          {translating && (
            <div style={{ marginTop: 10, fontSize: 12, color: 'var(--accent-cyan)' }}>
              Applying language...
            </div>
          )}
          {translateNotice && (
            <div className="alert-box alert-dup" style={{ marginTop: 10, marginBottom: 0, fontSize: 12 }}>
              {translateNotice}
            </div>
          )}
        </div>

        {/* 2. Appearance & Text Size */}
        <div className="surface-box" style={{ marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 14, marginBottom: 4 }}>
            {theme === 'dark' ? <Moon size={16} color="var(--accent-blue)" /> : <Sun size={16} color="var(--accent-amber)" />}
            Appearance &amp; Readability
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 12 }}>
            Switch between Light / Dark mode and adjust text size for easier reading.
          </div>
          <div className="segmented-control" style={{ marginBottom: 10 }}>
            <button
              type="button"
              className={`segmented-btn ${theme === 'light' ? 'active' : ''}`}
              onClick={() => onChangeTheme && onChangeTheme('light')}
            >
              <Sun size={15} />
              {t('themeLight')}
            </button>
            <button
              type="button"
              className={`segmented-btn ${theme === 'dark' ? 'active' : ''}`}
              onClick={() => onChangeTheme && onChangeTheme('dark')}
            >
              <Moon size={15} />
              {t('themeDark')}
            </button>
          </div>
          <div className="segmented-control">
            <button
              type="button"
              className={`segmented-btn ${(prefs.fontSize || 'standard') === 'standard' ? 'active' : ''}`}
              onClick={() => onUpdatePrefs && onUpdatePrefs({ fontSize: 'standard' })}
            >
              <Type size={14} />
              Standard Text
            </button>
            <button
              type="button"
              className={`segmented-btn ${prefs.fontSize === 'large' ? 'active' : ''}`}
              onClick={() => onUpdatePrefs && onUpdatePrefs({ fontSize: 'large' })}
            >
              <Type size={16} />
              Large Text
            </button>
          </div>
        </div>

        {/* 3. Intake & Voice Defaults */}
        <div
          style={{
            padding: 14,
            borderRadius: 12,
            background: 'var(--bg-elev)',
            border: '1px solid var(--border)',
            marginBottom: 14,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 14, marginBottom: 4 }}>
            <Mic size={16} color="var(--accent-blue)" />
            Grievance Intake &amp; Voice Defaults
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 12 }}>
            Pre-fill your preferred voice input language and taluka when submitting grievances.
          </div>
          <div className="kv-grid" style={{ padding: 0, border: 'none', background: 'transparent' }}>
            <div>
              <label htmlFor="settings-voice-lang" style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
                Default Voice Language
              </label>
              <select
                id="settings-voice-lang"
                name="voiceLang"
                className="select"
                value={prefs.voiceLang || 'mr-IN'}
                onChange={(e) => onUpdatePrefs && onUpdatePrefs({ voiceLang: e.target.value })}
              >
                <option value="mr-IN">मराठी (mr-IN)</option>
                <option value="hi-IN">हिन्दी (hi-IN)</option>
                <option value="en-IN">English (en-IN)</option>
              </select>
            </div>
            <div>
              <label htmlFor="settings-default-taluka" style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
                <MapPin size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                Default Taluka
              </label>
              <select
                id="settings-default-taluka"
                name="defaultTaluka"
                className="select"
                value={prefs.defaultTaluka || ''}
                onChange={(e) => onUpdatePrefs && onUpdatePrefs({ defaultTaluka: e.target.value })}
              >
                <option value="">Auto-detect from complaint</option>
                {talukaList.map((tal) => (
                  <option key={tal} value={tal}>
                    {tal}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* 4. Privacy & Local Data */}
        <div
          style={{
            padding: 14,
            borderRadius: 12,
            background: 'var(--bg-elev)',
            border: '1px solid var(--border)',
            marginBottom: 14,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 14, marginBottom: 8 }}>
            <EyeOff size={16} color="var(--accent-purple)" />
            Privacy &amp; Safety
          </div>
          <label
            htmlFor="settings-default-hide"
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              fontSize: 12.5,
              color: 'var(--text-muted)',
              cursor: 'pointer',
              marginBottom: 12,
            }}
          >
            <input
              id="settings-default-hide"
              name="defaultHideDetails"
              type="checkbox"
              style={{ marginTop: 2 }}
              checked={Boolean(prefs.defaultHideDetails)}
              onChange={(e) => onUpdatePrefs && onUpdatePrefs({ defaultHideDetails: e.target.checked })}
            />
            <span>
              <strong style={{ color: 'var(--text)' }}>Always hide my personal details by default</strong> when filing a new grievance (sensitive cases always protect identity automatically).
            </span>
          </label>
          <button type="button" className="btn" style={{ fontSize: 12.5 }} onClick={handleClearTrackingTokens}>
            <Trash2 size={14} />
            Clear Saved Tracking Tokens on This Device
          </button>
        </div>

        {/* 5. Account & Profile */}
        <div
          style={{
            padding: 14,
            borderRadius: 12,
            background: 'var(--bg-elev)',
            border: '1px solid var(--border)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 14 }}>
              <UserCheck size={16} color="var(--accent-green)" />
              {t('accountTitle')}
            </div>
            {isSignedIn && (
              <button type="button" className="btn" style={{ padding: '5px 11px', fontSize: 12 }} onClick={onLogout}>
                <LogOut size={13} />
                {t('navSignOut')}
              </button>
            )}
          </div>

          {isCitizen ? (
            <form onSubmit={handleSaveProfile} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                Signed in as <strong className="mono">{authUser.citizen_id}</strong> • {authUser.email}{' '}
                <span className="badge badge-cyan" style={{ marginLeft: 4 }}>{t('roleCitizen')}</span>
              </div>
              <div className="grid-3" style={{ gap: 8 }}>
                <div>
                  <label htmlFor="settings-profile-name" style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
                    Full Name
                  </label>
                  <input
                    id="settings-profile-name"
                    name="name"
                    autoComplete="name"
                    className="input"
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    minLength={2}
                    required
                  />
                </div>
                <div>
                  <label htmlFor="settings-profile-mobile" style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
                    Mobile Number
                  </label>
                  <input
                    id="settings-profile-mobile"
                    name="mobile"
                    autoComplete="tel"
                    className="input"
                    placeholder="e.g., 9876543210"
                    value={profileMobile}
                    onChange={(e) => setProfileMobile(e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="settings-profile-password" style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
                    Set / Change Password
                  </label>
                  <input
                    id="settings-profile-password"
                    name="new_password"
                    autoComplete="new-password"
                    className="input"
                    type="password"
                    placeholder="Leave blank to keep current"
                    value={profileNewPass}
                    onChange={(e) => setProfileNewPass(e.target.value)}
                  />
                </div>
              </div>
              <div>
                <button type="submit" className="btn btn-primary" disabled={profileSaving}>
                  <KeyRound size={14} />
                  {profileSaving ? 'Saving Profile...' : 'Save Profile Changes'}
                </button>
              </div>
            </form>
          ) : isOfficer ? (
            <div style={{ fontSize: 13 }}>
              Signed in as <strong>{authUser.actor}</strong>{' '}
              <span className="badge badge-cyan" style={{ marginLeft: 6 }}>{authUser.role}</span>
            </div>
          ) : (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                Sign in to save profile details and view your full grievance history.
              </span>
              <button type="button" className="btn btn-primary" onClick={onOpenAuth}>
                <LogIn size={14} />
                {t('navSignIn')}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 6. Officer & Admin Operations (only shown to signed-in Officers/Admins) */}
      {isOfficer && (
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <Shield size={18} color="var(--accent-blue)" />
              Officer &amp; Administrator Settings
            </h3>
            <span className="badge badge-purple">{authUser.role}</span>
          </div>

          <div
            style={{
              padding: 14,
              borderRadius: 12,
              background: 'var(--bg-elev)',
              border: '1px solid var(--border)',
              marginBottom: isAdmin ? 14 : 0,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 13.5, marginBottom: 6 }}>
              <SlidersHorizontal size={15} color="var(--accent-blue)" />
              <label htmlFor="settings-default-triage">Default Triage Queue Filter</label>
            </div>
            <select
              id="settings-default-triage"
              name="defaultTriageFilter"
              className="select"
              style={{ maxWidth: 320 }}
              value={prefs.defaultTriageFilter || 'all'}
              onChange={(e) => onUpdatePrefs && onUpdatePrefs({ defaultTriageFilter: e.target.value })}
            >
              <option value="all">All Grievances</option>
              <option value="human_review">Pending Human Review Only</option>
              <option value="sensitive">Sensitive Cases Only</option>
            </select>
          </div>

          {isAdmin && (
            <>
              <div
                style={{
                  padding: 14,
                  borderRadius: 12,
                  background: 'var(--bg-elev)',
                  border: '1px solid var(--border)',
                  marginBottom: 14,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 13.5 }}>
                    <Users size={15} color="var(--accent-blue)" />
                    Officer &amp; Admin Directory ({adminUsers.length})
                  </div>
                  <button type="button" className="btn" style={{ padding: '5px 10px', fontSize: 12 }} onClick={handleSlaSweep} disabled={sweeping}>
                    <BellRing size={13} />
                    {sweeping ? 'Running Sweep...' : 'Run SLA Reminder Sweep'}
                  </button>
                </div>

                <form onSubmit={handleCreateUser} className="grid-5-user" style={{ marginBottom: 10 }}>
                  <input
                    id="admin-new-username"
                    name="username"
                    autoComplete="username"
                    aria-label="New officer or admin username"
                    className="input"
                    placeholder="Username"
                    value={newUser.username}
                    onChange={(e) => setNewUser((p) => ({ ...p, username: e.target.value }))}
                    required
                  />
                  <input
                    id="admin-new-password"
                    name="password"
                    autoComplete="new-password"
                    aria-label="New user password"
                    className="input"
                    type="password"
                    placeholder="Password (8+ chars)"
                    value={newUser.password}
                    onChange={(e) => setNewUser((p) => ({ ...p, password: e.target.value }))}
                    required
                  />
                  <select
                    id="admin-new-role"
                    name="role"
                    aria-label="New user role"
                    className="select"
                    value={newUser.role}
                    onChange={(e) => setNewUser((p) => ({ ...p, role: e.target.value }))}
                  >
                    <option value="HUMAN_OFFICER">HUMAN_OFFICER</option>
                    <option value="ADMIN">ADMIN</option>
                  </select>
                  <select
                    id="admin-new-department"
                    name="department"
                    aria-label="New user department scope"
                    className="select"
                    value={newUser.department}
                    disabled={newUser.role === 'ADMIN'}
                    onChange={(e) => setNewUser((p) => ({ ...p, department: e.target.value }))}
                  >
                    <option value="*">* (All Departments)</option>
                    {departments.map((d) => (
                      <option key={d.department_id} value={d.department_id}>
                        {d.department_id} — {d.department_name}
                      </option>
                    ))}
                  </select>
                  <button type="submit" className="btn btn-primary">Save User</button>
                </form>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {adminUsers.map((u) => (
                    <div
                      key={u.username}
                      style={{
                        padding: '6px 10px',
                        borderRadius: 8,
                        background: 'var(--bg-card)',
                        border: '1px solid var(--border)',
                        fontSize: 12,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <span className="mono" style={{ fontWeight: 700 }}>{u.username}</span>
                      <span className="badge badge-cyan">{u.role}</span>
                      <span className="mono" style={{ color: 'var(--text-muted)' }}>{(u.departments || []).join(',')}</span>
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: '2px 7px', fontSize: 11 }}
                        onClick={() => handleToggleUserActive(u)}
                      >
                        {u.is_active ? 'Deactivate' : 'Activate'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <form
                onSubmit={handleTestSmtpEmail}
                style={{
                  padding: 14,
                  borderRadius: 12,
                  background: 'var(--bg-elev)',
                  border: '1px solid var(--border)',
                  display: 'flex',
                  gap: 8,
                  alignItems: 'center',
                  flexWrap: 'wrap',
                }}
              >
                <span style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Mail size={15} color="var(--accent-blue)" />
                  <label htmlFor="admin-smtp-test-email">SMTP Email Diagnostic:</label>
                </span>
                <input
                  id="admin-smtp-test-email"
                  name="to_email"
                  autoComplete="email"
                  className="input"
                  type="email"
                  style={{ flex: 1, minWidth: 220 }}
                  placeholder="Recipient email to verify live SMTP..."
                  value={testEmailTo}
                  onChange={(e) => setTestEmailTo(e.target.value)}
                  required
                />
                <button type="submit" className="btn btn-primary" disabled={testingEmail}>
                  {testingEmail ? 'Sending...' : 'Send Test Email'}
                </button>
              </form>
            </>
          )}
        </div>
      )}
    </div>
  );
}
