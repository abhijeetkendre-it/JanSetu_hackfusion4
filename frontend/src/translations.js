export const EN_STRINGS = {
  brandTitle: 'JanSetu',
  brandSub: 'Civic Grievance Redressal Portal',
  navHome: 'Home',
  navSubmit: 'Submit Grievance',
  navTrack: 'Track Grievance',
  navHistory: 'My Grievances',
  navSettings: 'Settings',
  navSignIn: 'Sign In',
  navSignOut: 'Sign Out',
  navOfficerWorkspace: 'Officer Dashboard',
  navTriage: 'Grievance Queue',
  navSla: 'SLA Monitor',
  navSimilar: 'Similar Grievances',
  navAudit: 'Audit Trail',
  themeLight: 'Light Mode',
  themeDark: 'Dark Mode',
  themeShortLight: 'Light',
  themeShortDark: 'Dark',
  submitTitle: 'Submit a Grievance',
  submitPrompt: 'Describe your grievance *',
  voiceInput: 'Voice Input',
  listening: 'Listening...',
  talukaLabel: 'Taluka (Optional — auto-detected if mentioned)',
  localityLabel: 'Locality / Village (Optional)',
  liveLocationTitle: 'Exact Incident Location (Optional)',
  shareLiveLocation: 'Share Live Location',
  categoryLabel: 'Category (Optional — auto-selected if blank)',
  nameLabel: 'Full Name *',
  mobileLabel: 'Mobile Number (for status updates) *',
  emailLabel: 'Email Address (Optional — for status emails)',
  hideDetailsLabel: 'Keep my personal details confidential from general views',
  hideDetailsDesc: '(masks your name, mobile, and email in standard views; sensitive categories always protect identity automatically).',
  btnReview: 'Review & Continue',
  btnReviewing: 'Preparing summary...',
  btnSubmit: 'Submit Grievance',
  btnSubmitting: 'Submitting...',
  assessmentTitle: 'Review Grievance Details & Routing',
  trackTitle: 'Track a Grievance',
  trackSubtitle: 'Enter your Reference ID (for example, GRV-00001) to view current status, department assignment, timeline, and next steps.',
  trackPlaceholder: 'Enter Reference ID (e.g. GRV-00001)',
  trackBtn: 'Track Grievance',
  checking: 'Checking...',
  myGrievances: 'My Submitted Grievances',
  historyTitle: 'My Grievance History',
  historySubtitle: 'Review grievances linked to your account or browser session and view live status updates.',
  settingsTitle: 'Portal Settings',
  settingsSubtitle: 'Manage language, display readability, intake preferences, and account details.',
  languageTitle: 'Website Language',
  languageDesc: 'Switch the portal display language between English, Marathi, and Hindi.',
  accountTitle: 'Account & Profile',
  signInHeading: 'Sign In to JanSetu',
  signUpHeading: 'Create Citizen Account',
  roleLabel: 'Account Type',
  roleCitizen: 'Citizen',
  roleOfficer: 'Authorized Officer / Supervisor',
  tabSignIn: 'Sign In',
  tabSignUp: 'Create Account',
  methodPassword: 'Email & Password',
  methodOtp: 'OTP Verification',
  fullName: 'Full Name',
  mobileNumber: 'Mobile Number',
  optional: 'Optional',
  emailAddress: 'Email Address',
  passwordLabel: 'Password',
  setPasswordLabel: 'Set Password',
  btnSendOtp: 'Send OTP',
  btnVerifyOtp: 'Verify & Sign In',
  btnCreateAccount: 'Verify & Create Account',
  usernameLabel: 'Officer Username',
};

export function getTranslator() {
  return (key) => EN_STRINGS[key] || key;
}

const SUPPORTED_LANGS = new Set(['en', 'mr', 'hi']);

function getCookie(name) {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : '';
}

function setGoogTransCookie(targetLang) {
  const host = window.location.hostname;
  if (targetLang === 'en') {
    document.cookie = 'googtrans=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
    if (host && host !== 'localhost') {
      document.cookie = `googtrans=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; domain=.${host}`;
    }
    return;
  }
  const val = `/en/${targetLang}`;
  document.cookie = `googtrans=${val}; path=/`;
  if (host && host !== 'localhost') {
    document.cookie = `googtrans=${val}; path=/; domain=.${host}`;
  }
}

export function getCurrentGoogleLanguage() {
  const cookieVal = getCookie('googtrans');
  const parts = cookieVal.split('/').filter(Boolean);
  const target = parts[1];
  if (SUPPORTED_LANGS.has(target)) return target;
  try {
    const saved = localStorage.getItem('jansetu_lang');
    if (SUPPORTED_LANGS.has(saved)) return saved;
  } catch {
    // ignore storage errors
  }
  return 'en';
}

let _gtInitStarted = false;

export function initGoogleTranslate() {
  if (typeof window === 'undefined') return;
  const saved = getCurrentGoogleLanguage();
  if (saved !== 'en') {
    setGoogTransCookie(saved);
  }
  if (_gtInitStarted) return;
  _gtInitStarted = true;

  window.googleTranslateElementInit = () => {
    if (!window.google?.translate?.TranslateElement) return;
    const hostEl = document.getElementById('google_translate_element');
    if (!hostEl || hostEl.childElementCount > 0) return;
    new window.google.translate.TranslateElement(
      {
        pageLanguage: 'en',
        includedLanguages: 'en,mr,hi',
        autoDisplay: false,
      },
      'google_translate_element'
    );
  };

  if (!document.getElementById('google-translate-script')) {
    const script = document.createElement('script');
    script.id = 'google-translate-script';
    script.src = 'https://translate.google.com/translate_a/element.js?cb=googleTranslateElementInit';
    script.async = true;
    document.head.appendChild(script);
  }
}

export function setGoogleLanguage(targetLang) {
  const lang = SUPPORTED_LANGS.has(targetLang) ? targetLang : 'en';
  try {
    localStorage.setItem('jansetu_lang', lang);
  } catch {
    // ignore storage errors
  }
  setGoogTransCookie(lang);

  if (lang === 'en') {
    // Restore clean original English DOM without leftover Google Translate <font> tags
    const select = document.querySelector('.goog-te-combo');
    if (select && select.value && select.value !== 'en') {
      window.location.reload();
      return { ok: true, reloaded: true };
    }
    return { ok: true, reloaded: false };
  }

  const triggerCombo = () => {
    const select = document.querySelector('.goog-te-combo');
    if (!select) return false;
    select.value = lang;
    select.dispatchEvent(new Event('change'));
    return true;
  };

  if (triggerCombo()) {
    return { ok: true, method: 'combo' };
  }

  // Wait briefly if script is still initializing, otherwise notify user
  initGoogleTranslate();
  return new Promise((resolve) => {
    let attempts = 0;
    const timer = setInterval(() => {
      attempts += 1;
      if (triggerCombo()) {
        clearInterval(timer);
        resolve({ ok: true, method: 'combo' });
      } else if (attempts >= 20) {
        clearInterval(timer);
        resolve({
          ok: false,
          message: 'Google Translate could not load (check internet connection or browser blocker).',
        });
      }
    }, 150);
  });
}
