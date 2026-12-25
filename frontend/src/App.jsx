import { Suspense, lazy, useEffect, useState } from 'react';
import {
  Activity,
  AlarmClock,
  Clock,
  Database,
  Home,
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

const LandingPage = lazy(() => import('./components/LandingPage.jsx'));
const LegalPages = lazy(() => import('./components/LegalPages.jsx'));
const NotFoundPage = lazy(() => import('./components/NotFoundPage.jsx'));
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
  { id: 'home', key: 'navHome', icon: Home },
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

const LEGAL_TAB_IDS = new Set(['privacy', 'terms', 'cookies', 'support']);
const ALL_VALID_TABS = new Set([
  ...MAIN_TABS.map((t) => t.id),
  ...OFFICER_TABS.map((t) => t.id),
  'auth',
  ...LEGAL_TAB_IDS,
]);
const OFFICER_TAB_IDS = new Set(OFFICER_TABS.map((t) => t.id));

const PAGE_TITLES = {
  home: 'JanSetu — Submit and Track Civic Grievances',
  intake: 'Submit a Grievance — JanSetu',
  public: 'Track a Grievance — JanSetu',
  history: 'My Grievances — JanSetu',
  settings: 'Settings — JanSetu',
  auth: 'Sign In — JanSetu',
  officer: 'Officer Dashboard — JanSetu',
  sla: 'SLA Monitor — JanSetu',
  rag: 'Similar Grievances — JanSetu',
  observability: 'Audit Trail — JanSetu',
  privacy: 'Privacy Policy — JanSetu',
  terms: 'Terms & Conditions — JanSetu',
  cookies: 'Cookies & Storage — JanSetu',
  support: 'Support & Help — JanSetu',
  not_found: 'Page Not Found (404) — JanSetu',
};

const THEME_KEY = 'jansetu_theme';
const PREFS_KEY = 'jansetu_prefs';
const DEFAULT_PREFS = {
  voiceLang: 'mr-IN',
  defaultTaluka: '',
  defaultHideDetails: false,
  fontSize: 'standard',
  defaultTriageFilter: 'all',
};

function resolveRouteState() {
  const path = window.location.pathname || '/';
  if (path !== '/' && path !== '/index.html') {
    return { tab: 'not_found', invalidRoute: path };
  }
  const hash = window.location.hash.replace(/^#/, '');
  if (!hash) return { tab: 'home', invalidRoute: '' };
  if (hash === 'citizen_login') return { tab: 'auth', invalidRoute: '' };
  if (ALL_VALID_TABS.has(hash)) return { tab: hash, invalidRoute: '' };
  return { tab: 'not_found', invalidRoute: `#${hash}` };
}

export default function App() {
  const initialRoute = resolveRouteState();
  const [activeTab, setActiveTab] = useState(initialRoute.tab);
  const [invalidRoute, setInvalidRoute] = useState(initialRoute.invalidRoute);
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
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [talukas, setTalukas] = useState({});
  const [departments, setDepartments] = useState([]);
  const [overview, setOverview] = useState(null);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [apiError, setApiError] = useState('');
  const [authUser, setAuthUser] = useState(() => api.getStoredUser());

  const t = getTranslator();

  const navigateTo = (tabId) => {
    setInvalidRoute('');
    setActiveTab(tabId);
    if (window.location.pathname !== '/' && window.location.pathname !== '/index.html') {
      window.history.replaceState(null, '', `/#${tabId}`);
    } else if (window.location.hash !== `#${tabId}`) {
      window.history.replaceState(null, '', `#${tabId}`);
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  useEffect(() => {
    document.title = PAGE_TITLES[activeTab] || 'JanSetu — Civic Grievance Portal';
  }, [activeTab]);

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
    setCategoriesLoading(true);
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
      })
      .finally(() => {
        if (active) setCategoriesLoading(false);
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
    if (activeTab !== 'not_found' && window.location.hash !== `#${activeTab}`) {
      window.history.replaceState(null, '', `#${activeTab}`);
    }
  }, [activeTab]);

  useEffect(() => {
    const onHashChange = () => {
      const next = resolveRouteState();
      setActiveTab(next.tab);
      setInvalidRoute(next.invalidRoute);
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
    navigateTo('intake');
    triggerRefresh();
  };

  const handleOfficerSignedIn = (user) => {
    setAuthUser(user);
    navigateTo('officer');
    triggerRefresh();
  };

  const handleLogout = async () => {
    await api.logout();
    setAuthUser(null);
    if (OFFICER_TAB_IDS.has(activeTab)) {
      navigateTo('home');
    }
    triggerRefresh();
  };

  const handleOpenTrack = (gid) => {
    setSelectedTrackId(gid);
    navigateTo('public');
  };

  const isOfficer = Boolean(authUser?.is_officer);
  const isCitizen = Boolean(authUser?.is_citizen);
  const isSignedIn = isOfficer || isCitizen;
  const inOfficerWorkspace = OFFICER_TAB_IDS.has(activeTab);
  const displayName = isCitizen ? authUser?.name || authUser?.email : authUser?.actor || '';
  const actorInitial = (displayName || 'J').charAt(0).toUpperCase();

  return (
    <div className="portal-layout">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      {/* Left Rail */}
      <aside className={`side-rail ${sidebarExpanded ? 'expanded' : ''}`} aria-label="Portal Navigation">
        <div className="rail-top">
          <div className="rail-header-row">
            <button
              type="button"
              className="brand-mark"
              onClick={() => navigateTo('home')}
              title="Return to JanSetu Home"
              aria-label="Return to JanSetu Home"
            >
              <img src="/jansetu-logo.png" alt="JanSetu Logo" width="36" height="36" />
            </button>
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

          <nav className="rail-nav" aria-label="Primary sections">
            {MAIN_TABS.map((item) => {
              const Icon = item.icon;
              const label = t(item.key);
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`rail-item ${activeTab === item.id ? 'active' : ''}`}
                  onClick={() => navigateTo(item.id)}
                  title={label}
                  aria-current={activeTab === item.id ? 'page' : undefined}
                >
                  <Icon size={18} style={{ flexShrink: 0 }} aria-hidden="true" />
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
                  onClick={() => navigateTo('auth')}
                  title={t('navSignIn')}
                  aria-current={activeTab === 'auth' ? 'page' : undefined}
                >
                  <LogIn size={18} style={{ flexShrink: 0 }} aria-hidden="true" />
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
                      onClick={() => navigateTo(item.id)}
                      title={label}
                      aria-current={activeTab === item.id ? 'page' : undefined}
                    >
                      <Icon size={18} style={{ flexShrink: 0 }} aria-hidden="true" />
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
            aria-label={theme === 'dark' ? t('themeLight') : t('themeDark')}
          >
            {theme === 'dark' ? (
              <Sun size={18} style={{ flexShrink: 0 }} aria-hidden="true" />
            ) : (
              <Moon size={18} style={{ flexShrink: 0 }} aria-hidden="true" />
            )}
            {sidebarExpanded && <span>{theme === 'dark' ? t('themeLight') : t('themeDark')}</span>}
          </button>

          {isSignedIn && (
            <>
              <button
                type="button"
                className="rail-item"
                onClick={() => navigateTo(isOfficer ? 'officer' : 'history')}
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
                <LogOut size={18} style={{ flexShrink: 0 }} aria-hidden="true" />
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
          <button
            type="button"
            className="brand-link-btn"
            onClick={() => navigateTo('home')}
            aria-label="JanSetu Home"
          >
            <img
              className="brand-mobile-logo"
              src="/jansetu-logo.png"
              alt="JanSetu Logo"
              width="34"
              height="34"
            />
            <div className="brand-text-group">
              <div className="brand-title-row">
                <span className="brand-title">{t('brandTitle')}</span>
                <span className="civic-jurisdiction-pill">
                  <Shield size={11} aria-hidden="true" />
                  <span>{inOfficerWorkspace ? 'Officer Workspace' : 'Civic Portal'}</span>
                </span>
              </div>
              <div className="brand-sub">{t('brandSub')}</div>
            </div>
          </button>

          <div className="topbar-actions">
            <button
              type="button"
              className="pill-btn"
              onClick={toggleTheme}
              title={theme === 'dark' ? t('themeLight') : t('themeDark')}
              aria-label={theme === 'dark' ? t('themeLight') : t('themeDark')}
            >
              {theme === 'dark' ? <Sun size={14} aria-hidden="true" /> : <Moon size={14} aria-hidden="true" />}
              <span>{theme === 'dark' ? t('themeShortLight') : t('themeShortDark')}</span>
            </button>

            <button
              type="button"
              className={`pill-btn ${activeTab === 'intake' ? 'active' : ''}`}
              onClick={() => navigateTo('intake')}
            >
              <MessageSquarePlus size={14} aria-hidden="true" />
              <span>{t('navSubmit')}</span>
            </button>

            <button
              type="button"
              className={`pill-btn ${activeTab === 'public' ? 'active' : ''}`}
              onClick={() => navigateTo('public')}
            >
              <Search size={14} aria-hidden="true" />
              <span>{t('navTrack')}</span>
            </button>

            {isCitizen ? (
              <>
                <button
                  type="button"
                  className={`pill-btn ${activeTab === 'history' ? 'active' : ''}`}
                  onClick={() => navigateTo('history')}
                  title={authUser.email}
                >
                  <UserCheck size={14} aria-hidden="true" />
                  <span>{authUser.name}</span>
                </button>
                <button type="button" className="pill-btn" onClick={handleLogout}>
                  <LogOut size={14} aria-hidden="true" />
                  <span>{t('navSignOut')}</span>
                </button>
              </>
            ) : isOfficer ? (
              <>
                <button
                  type="button"
                  className={`pill-btn ${inOfficerWorkspace ? 'active' : ''}`}
                  onClick={() => navigateTo('officer')}
                >
                  <Shield size={14} aria-hidden="true" />
                  <span>{t('navOfficerWorkspace')}</span>
                </button>
                <button type="button" className="pill-btn" onClick={handleLogout}>
                  <LogOut size={14} aria-hidden="true" />
                  <span>{t('navSignOut')}</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className={`pill-btn ${activeTab === 'auth' ? 'active' : ''}`}
                onClick={() => navigateTo('auth')}
              >
                <LogIn size={14} aria-hidden="true" />
                <span>{t('navSignIn')}</span>
              </button>
            )}
          </div>
        </header>

        <main id="main-content" className="main-content" tabIndex={-1}>
          {apiError && (
            <div className="alert-box alert-dup" role="alert" style={{ marginBottom: 16 }}>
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
                      onClick={() => navigateTo(item.id)}
                    >
                      <Icon size={15} aria-hidden="true" />
                      <span>{t(item.key)}</span>
                    </button>
                  );
                })}
              </div>
              <div className="workspace-meta">
                <span>
                  Signed in as <strong style={{ color: 'var(--text)' }}>{authUser.actor}</strong>
                </span>
                <span className="badge badge-cyan">
                  {authUser.role === 'ADMIN' ? 'Supervisor / Admin' : 'Department Officer'}
                </span>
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
            {activeTab === 'not_found' ? (
              <NotFoundPage invalidRoute={invalidRoute} onNavigate={navigateTo} />
            ) : LEGAL_TAB_IDS.has(activeTab) ? (
              <LegalPages page={activeTab} onNavigate={navigateTo} />
            ) : inOfficerWorkspace && !isOfficer ? (
              <AuthPortal
                onCitizenSuccess={handleCitizenSignedIn}
                onOfficerSuccess={handleOfficerSignedIn}
              />
            ) : (
              <>
                {activeTab === 'home' && (
                  <LandingPage
                    authUser={authUser}
                    categories={categories}
                    categoriesLoading={categoriesLoading}
                    categoriesError={apiError}
                    onNavigate={navigateTo}
                  />
                )}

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
                    onOpenAuth={() => navigateTo('auth')}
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
                    onOpenAuth={() => navigateTo('auth')}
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

        <footer className="portal-footer">
          <div className="portal-footer-inner">
            <div>
              <strong>JanSetu</strong> — Civic Grievance Redressal Portal (MVP Evaluation Build)
            </div>
            <nav className="footer-links" aria-label="Footer navigation">
              <button type="button" className="footer-link-btn" onClick={() => navigateTo('intake')}>
                Submit Grievance
              </button>
              <button type="button" className="footer-link-btn" onClick={() => navigateTo('public')}>
                Track Grievance
              </button>
              <button type="button" className="footer-link-btn" onClick={() => navigateTo('privacy')}>
                Privacy Policy
              </button>
              <button type="button" className="footer-link-btn" onClick={() => navigateTo('terms')}>
                Terms &amp; Conditions
              </button>
              <button type="button" className="footer-link-btn" onClick={() => navigateTo('cookies')}>
                Cookies
              </button>
              <button type="button" className="footer-link-btn" onClick={() => navigateTo('support')}>
                Support
              </button>
            </nav>
          </div>
        </footer>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="mobile-bottom-nav" aria-label="Mobile Navigation">
        <button
          type="button"
          className={`mobile-nav-item ${activeTab === 'home' ? 'active' : ''}`}
          onClick={() => navigateTo('home')}
        >
          <Home size={18} aria-hidden="true" />
          <span>Home</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-item ${activeTab === 'intake' ? 'active' : ''}`}
          onClick={() => navigateTo('intake')}
        >
          <MessageSquarePlus size={18} aria-hidden="true" />
          <span>Submit</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-item ${activeTab === 'public' ? 'active' : ''}`}
          onClick={() => navigateTo('public')}
        >
          <Search size={18} aria-hidden="true" />
          <span>Track</span>
        </button>
        <button
          type="button"
          className={`mobile-nav-item ${activeTab === 'history' ? 'active' : ''}`}
          onClick={() => navigateTo('history')}
        >
          <Clock size={18} aria-hidden="true" />
          <span>History</span>
        </button>
        {isOfficer ? (
          <button
            type="button"
            className={`mobile-nav-item ${inOfficerWorkspace ? 'active' : ''}`}
            onClick={() => navigateTo('officer')}
          >
            <Shield size={18} aria-hidden="true" />
            <span>Officer</span>
          </button>
        ) : !isSignedIn ? (
          <button
            type="button"
            className={`mobile-nav-item ${activeTab === 'auth' ? 'active' : ''}`}
            onClick={() => navigateTo('auth')}
          >
            <LogIn size={18} aria-hidden="true" />
            <span>Sign In</span>
          </button>
        ) : (
          <button
            type="button"
            className={`mobile-nav-item ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => navigateTo('settings')}
          >
            <Settings size={18} aria-hidden="true" />
            <span>Settings</span>
          </button>
        )}
      </nav>
    </div>
  );
}
