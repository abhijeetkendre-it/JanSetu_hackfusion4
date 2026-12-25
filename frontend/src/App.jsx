import { Suspense, lazy, useEffect, useState } from 'react';
import {
  Activity,
  AlarmClock,
  Clock,
  Database,
  LogIn,
  LogOut,
  Menu,
  MessageSquarePlus,
  Moon,
  PanelLeftClose,
  Search,
  Settings,
  Shield,
  Sun,
  UserCheck,
  UserCog,
} from 'lucide-react';
import { api } from './api.js';
import {
  getCurrentGoogleLanguage,
  getTranslator,
  initGoogleTranslate,
  setGoogleLanguage,
} from './translations.js';

const CitizenIntake = lazy(() => import('./components/CitizenIntake.jsx'));
const AuthPortal = lazy(() => import('./components/AuthPortal.jsx'));
const HistoryPanel = lazy(() => import('./components/HistoryPanel.jsx'));
const SettingsPanel = lazy(() => import('./components/SettingsPanel.jsx'));
const OfficerConsole = lazy(() => import('./components/OfficerConsole.jsx'));
const CaseMemoryRag = lazy(() => import('./components/CaseMemoryRag.jsx'));
const SlaRadar = lazy(() => import('./components/SlaRadar.jsx'));
const ObservabilityPanel = lazy(() => import('./components/ObservabilityPanel.jsx'));
const PublicPortal = lazy(() => import('./components/PublicPortal.jsx'));

const MAIN_TABS = [
  { id: 'intake', key: 'navSubmit', icon: MessageSquarePlus },
  { id: 'public', key: 'navTrack', icon: Search },
  { id: 'history', key: 'navHistory', icon: Clock },
  { id: 'settings', key: 'navSettings', icon: Settings },
];

const OFFICER_TABS = [
  { id: 'officer', key: 'navTriage', icon: UserCog },
  { id: 'sla', key: 'navSla', icon: AlarmClock },
  { id: 'rag', key: 'navSimilar', icon: Database },
  { id: 'observability', key: 'navAudit', icon: Activity },
];

const ALL_VALID_TABS = new Set([...MAIN_TABS, ...OFFICER_TABS, { id: 'auth' }].map((t) => t.id));
const OFFICER_TAB_IDS = new Set(OFFICER_TABS.map((t) => t.id));

const THEME_KEY = 'jansetu_theme';
const PREFS_KEY = 'jansetu_prefs';
const DEFAULT_PREFS = {
  voiceLang: 'mr-IN',
  defaultTaluka: '',
  defaultHideDetails: false,
  fontSize: 'standard',
  defaultTriageFilter: 'all',
};

export default function App() {
  const getInitialTab = () => {
    const hash = window.location.hash.replace(/^#/, '');
    if (hash === 'citizen_login') return 'auth';
    return ALL_VALID_TABS.has(hash) ? hash : 'intake';
  };
  const [activeTab, setActiveTab] = useState(getInitialTab);
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const [selectedTrackId, setSelectedTrackId] = useState('');
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [prefs, setPrefs] = useState(() => {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      return raw ? { ...DEFAULT_PREFS, ...JSON.parse(raw) } : DEFAULT_PREFS;
    } catch {
      return DEFAULT_PREFS;
    }
  });
  const [lang, setLang] = useState(() => getCurrentGoogleLanguage());
  const [translateNotice, setTranslateNotice] = useState('');
  const [translating, setTranslating] = useState(false);
  const [categories, setCategories] = useState([]);
  const [talukas, setTalukas] = useState({});
  const [departments, setDepartments] = useState([]);
  const [overview, setOverview] = useState(null);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [apiError, setApiError] = useState('');
  const [authUser, setAuthUser] = useState(() => api.getStoredUser());

  const t = getTranslator();

  useEffect(() => {
    document.documentElement.setAttribute('data-font', prefs.fontSize === 'large' ? 'large' : 'standard');
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // ignore storage errors
    }
  }, [prefs]);

  const updatePrefs = (patch) => setPrefs((prev) => ({ ...prev, ...patch }));

  useEffect(() => {
    initGoogleTranslate();
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const handleSelectLanguage = async (nextLang) => {
    setLang(nextLang);
    setTranslateNotice('');
    setTranslating(true);
    const res = await setGoogleLanguage(nextLang);
    setTranslating(false);
    if (res && res.ok === false && res.message) {
      setTranslateNotice(res.message);
    }
  };

  const toggleTheme = () => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));

  useEffect(() => {
    let active = true;
    Promise.all([api.getCategories(), api.getDepartments()])
      .then(([catRes, deptRes]) => {
        if (!active) return;
        setCategories(catRes.categories || []);
        setTalukas(catRes.talukas || {});
        setDepartments(deptRes.departments || []);
        setApiError('');
      })
      .catch(() => {
        if (active) {
          setApiError('Service temporarily unavailable. Please ensure the portal backend is running.');
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const isOfficerRole = Boolean(authUser?.is_officer);
  useEffect(() => {
    if (!isOfficerRole || activeTab !== 'sla') return;
    let active = true;
    api
      .getOverview()
      .then((ovRes) => {
        if (active) setOverview(ovRes);
      })
      .catch(() => {
        // ignore transient overview errors; SlaRadar displays alert status directly
      });
    return () => {
      active = false;
    };
  }, [isOfficerRole, activeTab, refreshSignal]);

  useEffect(() => {
    if (window.location.hash !== `#${activeTab}`) {
      window.history.replaceState(null, '', `#${activeTab}`);
    }
  }, [activeTab]);

  useEffect(() => {
    const onHashChange = () => {
      const h = window.location.hash.replace(/^#/, '');
      if (h === 'citizen_login') {
        setActiveTab('auth');
      } else if (ALL_VALID_TABS.has(h)) {
        setActiveTab(h);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    const onUnauthorized = () => setAuthUser(null);
    window.addEventListener('jansetu:unauthorized', onUnauthorized);
    if (api.isAuthenticated()) {
      api.getMe().then((u) => setAuthUser(u)).catch(() => setAuthUser(null));
    }
    return () => window.removeEventListener('jansetu:unauthorized', onUnauthorized);
  }, []);

  const triggerRefresh = () => setRefreshSignal((n) => n + 1);

  const handleCitizenSignedIn = (user) => {
    setAuthUser(user);
    setActiveTab('intake');
    triggerRefresh();
  };

  const handleOfficerSignedIn = (user) => {
    setAuthUser(user);
    setActiveTab('officer');
    triggerRefresh();
  };

  const handleLogout = async () => {
    await api.logout();
    setAuthUser(null);
    if (OFFICER_TAB_IDS.has(activeTab)) {
      setActiveTab('intake');
    }
    triggerRefresh();
  };

  const handleOpenTrack = (gid) => {
    setSelectedTrackId(gid);
    setActiveTab('public');
  };

  const isOfficer = Boolean(authUser?.is_officer);
  const isCitizen = Boolean(authUser?.is_citizen);
  const isSignedIn = isOfficer || isCitizen;
  const inOfficerWorkspace = OFFICER_TAB_IDS.has(activeTab);
  const displayName = isCitizen ? authUser?.name || authUser?.email : authUser?.actor || '';
  const actorInitial = (displayName || 'J').charAt(0).toUpperCase();

  return (
    <div className="portal-layout">
      {/* Slim Collapsible Left Rail */}
      <aside className={`side-rail ${sidebarExpanded ? 'expanded' : ''}`} aria-label="Portal Navigation">
        <div className="rail-top">
          <div className="rail-header-row">
            <div
              className="brand-mark"
              onClick={() => setActiveTab('intake')}
              title={t('brandTitle')}
            >
              <img src="/jansetu-logo.png" alt="JanSetu Logo" />
            </div>
            <button
              type="button"
              className="rail-toggle-btn"
              onClick={() => setSidebarExpanded((v) => !v)}
              title={sidebarExpanded ? 'Collapse navigation' : 'Expand navigation'}
              aria-label={sidebarExpanded ? 'Collapse navigation' : 'Expand navigation'}
            >
              {sidebarExpanded ? <PanelLeftClose size={18} /> : <Menu size={18} />}
            </button>
          </div>

          <nav className="rail-nav">
            {MAIN_TABS.map((item) => {
              const Icon = item.icon;
              const label = t(item.key);
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`rail-item ${activeTab === item.id ? 'active' : ''}`}
                  onClick={() => setActiveTab(item.id)}
                  title={label}
                >
                  <Icon size={18} style={{ flexShrink: 0 }} />
                  {sidebarExpanded && <span>{label}</span>}
                </button>
              );
            })}

            {!isSignedIn && (
              <>
                <div className="rail-divider" />
                <button
                  type="button"
                  className={`rail-item ${activeTab === 'auth' ? 'active' : ''}`}
                  onClick={() => setActiveTab('auth')}
                  title={t('navSignIn')}
                >
                  <LogIn size={18} style={{ flexShrink: 0 }} />
                  {sidebarExpanded && <span>{t('navSignIn')}</span>}
                </button>
              </>
            )}

            {isOfficer && (
              <>
                <div className="rail-divider" />
                {sidebarExpanded && <div className="rail-section-label">{t('navOfficerWorkspace')}</div>}
                {OFFICER_TABS.map((item) => {
                  const Icon = item.icon;
                  const label = t(item.key);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`rail-item ${activeTab === item.id ? 'active' : ''}`}
                      onClick={() => setActiveTab(item.id)}
                      title={label}
                    >
                      <Icon size={18} style={{ flexShrink: 0 }} />
                      {sidebarExpanded && <span>{label}</span>}
                    </button>
                  );
                })}
              </>
            )}
          </nav>
        </div>

        <div className="rail-bottom">
          <button
            type="button"
            className="rail-item"
            onClick={toggleTheme}
            title={theme === 'dark' ? t('themeLight') : t('themeDark')}
          >
            {theme === 'dark' ? <Sun size={18} style={{ flexShrink: 0 }} /> : <Moon size={18} style={{ flexShrink: 0 }} />}
            {sidebarExpanded && <span>{theme === 'dark' ? t('themeLight') : t('themeDark')}</span>}
          </button>

          {/* Show profile ONLY after user logs in */}
          {isSignedIn && (
            <>
              <button
                type="button"
                className="rail-item"
                onClick={() => setActiveTab(isOfficer ? 'officer' : 'history')}
                title={`Signed in as ${displayName}`}
              >
                <span className="avatar-circle">{actorInitial}</span>
                {sidebarExpanded && <span>{displayName}</span>}
              </button>
              <button
                type="button"
                className="rail-item"
                onClick={handleLogout}
                title={t('navSignOut')}
              >
                <LogOut size={18} style={{ flexShrink: 0 }} />
                {sidebarExpanded && <span>{t('navSignOut')}</span>}
              </button>
            </>
          )}
        </div>
      </aside>

      {/* Main Content Stage */}
      <div className="portal-stage">
        <div className="civic-accent-bar" aria-hidden="true" />
        <header className="topbar">
          <div className="brand-text-group" onClick={() => setActiveTab('intake')}>
            <div className="brand-title-row">
              <div className="brand-title">{t('brandTitle')}</div>
              <span className="civic-jurisdiction-pill">
                <Shield size={11} />
                {inOfficerWorkspace ? 'District Operations' : 'Nanded District Portal'}
              </span>
            </div>
            <div className="brand-sub">{t('brandSub')}</div>
          </div>

          <div className="topbar-actions">
            <button
              type="button"
              className="pill-btn"
              onClick={toggleTheme}
              title={theme === 'dark' ? t('themeLight') : t('themeDark')}
              aria-label={theme === 'dark' ? t('themeLight') : t('themeDark')}
            >
              {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
              {theme === 'dark' ? t('themeShortLight') : t('themeShortDark')}
            </button>

            <button
              type="button"
              className={`pill-btn ${activeTab === 'public' ? 'active' : ''}`}
              onClick={() => setActiveTab('public')}
            >
              <Search size={14} />
              {t('navTrack')}
            </button>

            {isCitizen ? (
              <>
                <button
                  type="button"
                  className="pill-btn active"
                  onClick={() => setActiveTab('history')}
                  title={authUser.email}
                >
                  <UserCheck size={14} />
                  {authUser.name}
                </button>
                <button type="button" className="pill-btn" onClick={handleLogout}>
                  <LogOut size={14} />
                  {t('navSignOut')}
                </button>
              </>
            ) : isOfficer ? (
              <>
                <button
                  type="button"
                  className={`pill-btn ${inOfficerWorkspace ? 'active' : ''}`}
                  onClick={() => setActiveTab('officer')}
                >
                  <Shield size={14} />
                  {t('navOfficerWorkspace')}
                </button>
                <button type="button" className="pill-btn" onClick={handleLogout}>
                  <LogOut size={14} />
                  {t('navSignOut')}
                </button>
              </>
            ) : (
              <button
                type="button"
                className={`pill-btn ${activeTab === 'auth' ? 'active' : ''}`}
                onClick={() => setActiveTab('auth')}
              >
                <LogIn size={14} />
                {t('navSignIn')}
              </button>
            )}
          </div>
        </header>

        <main className="main-content">
          {apiError && (
            <div className="alert-box alert-dup" style={{ marginBottom: 16 }}>
              {apiError}
            </div>
          )}

          {isOfficer && inOfficerWorkspace && (
            <div className="workspace-bar">
              <div className="workspace-tabs" role="tablist" aria-label="Officer Workspace Sections">
                {OFFICER_TABS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={activeTab === item.id}
                      className={`nav-tab ${activeTab === item.id ? 'active' : ''}`}
                      onClick={() => setActiveTab(item.id)}
                    >
                      <Icon size={15} />
                      {t(item.key)}
                    </button>
                  );
                })}
              </div>
              <div className="workspace-meta">
                <span>
                  Signed in as <strong style={{ color: 'var(--text)' }}>{authUser.actor}</strong>
                </span>
                <span className="badge badge-cyan">{authUser.role === 'ADMIN' ? 'Administrator' : 'Department Officer'}</span>
              </div>
            </div>
          )}

          <Suspense
            fallback={
              <div className="card" role="status" aria-live="polite" style={{ color: 'var(--text-muted)' }}>
                Loading...
              </div>
            }
          >
            {inOfficerWorkspace && !isOfficer ? (
              <AuthPortal
                onCitizenSuccess={handleCitizenSignedIn}
                onOfficerSuccess={handleOfficerSignedIn}
              />
            ) : (
              <>
                {activeTab === 'intake' && (
                  <CitizenIntake
                    authUser={authUser}
                    prefs={prefs}
                    categories={categories}
                    talukas={talukas}
                    onSubmitted={triggerRefresh}
                    onOpenTrack={handleOpenTrack}
                  />
                )}

                {activeTab === 'auth' && (
                  <AuthPortal
                    onCitizenSuccess={handleCitizenSignedIn}
                    onOfficerSuccess={handleOfficerSignedIn}
                  />
                )}

                {activeTab === 'history' && (
                  <HistoryPanel
                    authUser={authUser}
                    refreshSignal={refreshSignal}
                    onOpenTrack={handleOpenTrack}
                    onOpenAuth={() => setActiveTab('auth')}
                  />
                )}

                {activeTab === 'settings' && (
                  <SettingsPanel
                    lang={lang}
                    translating={translating}
                    translateNotice={translateNotice}
                    onChangeLang={handleSelectLanguage}
                    theme={theme}
                    onChangeTheme={setTheme}
                    prefs={prefs}
                    onUpdatePrefs={updatePrefs}
                    talukas={talukas}
                    departments={departments}
                    authUser={authUser}
                    onUpdateAuthUser={setAuthUser}
                    onMutated={triggerRefresh}
                    onOpenAuth={() => setActiveTab('auth')}
                    onLogout={handleLogout}
                  />
                )}

                {activeTab === 'officer' && (
                  <OfficerConsole
                    authUser={authUser}
                    prefs={prefs}
                    categories={categories}
                    departments={departments}
                    talukas={talukas}
                    refreshSignal={refreshSignal}
                    onMutated={triggerRefresh}
                  />
                )}

                {activeTab === 'rag' && (
                  <CaseMemoryRag
                    categories={categories}
                    talukas={talukas}
                    refreshSignal={refreshSignal}
                  />
                )}

                {activeTab === 'sla' && (
                  <SlaRadar
                    authUser={authUser}
                    overview={overview}
                    refreshSignal={refreshSignal}
                    onMutated={triggerRefresh}
                  />
                )}

                {activeTab === 'observability' && (
                  <ObservabilityPanel authUser={authUser} refreshSignal={refreshSignal} />
                )}

                {activeTab === 'public' && (
                  <PublicPortal
                    authUser={authUser}
                    initialTrackId={selectedTrackId}
                    refreshSignal={refreshSignal}
                  />
                )}
              </>
            )}
          </Suspense>
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="mobile-bottom-nav" aria-label="Mobile Navigation">
        {MAIN_TABS.map((item) => {
          const Icon = item.icon;
          const shortLabel =
            item.id === 'intake'
              ? 'Submit'
              : item.id === 'public'
              ? 'Track'
              : item.id === 'history'
              ? 'History'
              : 'Settings';
          return (
            <button
              key={`mob-${item.id}`}
              type="button"
              className={`mobile-nav-item ${activeTab === item.id ? 'active' : ''}`}
              onClick={() => setActiveTab(item.id)}
            >
              <Icon size={18} />
              <span>{shortLabel}</span>
            </button>
          );
        })}
        {isOfficer ? (
          <button
            type="button"
            className={`mobile-nav-item ${inOfficerWorkspace ? 'active' : ''}`}
            onClick={() => setActiveTab('officer')}
          >
            <Shield size={18} />
            <span>Officer</span>
          </button>
        ) : !isSignedIn ? (
          <button
            type="button"
            className={`mobile-nav-item ${activeTab === 'auth' ? 'active' : ''}`}
            onClick={() => setActiveTab('auth')}
          >
            <LogIn size={18} />
            <span>Sign In</span>
          </button>
        ) : null}
      </nav>
    </div>
  );
}
