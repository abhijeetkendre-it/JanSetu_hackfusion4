export const EN_STRINGS = {
  brandTitle: 'JanSetu - Grievance Portal',
  brandSub: 'An Intelligent Redressal Ecosystem',
  navSubmit: 'Submit Grievance',
  navTrack: 'Track Grievance',
  navHistory: 'History',
  navSettings: 'Settings',
  navSignIn: 'Sign In',
  navSignOut: 'Sign Out',
  navOfficerWorkspace: 'Officer Workspace',
  navTriage: 'Case Triage',
  navSla: 'SLA Monitor',
  navSimilar: 'Similar Cases',
  navAudit: 'Audit & Logs',
  themeLight: 'Light Mode',
  themeDark: 'Dark Mode',
  themeShortLight: 'Light',
  themeShortDark: 'Dark',
  submitTitle: 'Submit a Grievance',
  submitPrompt: 'Describe your grievance in Marathi, Hindi, Hinglish, or English',
  voiceInput: 'Voice Input',
  listening: 'Listening...',
  talukaLabel: 'Taluka (Optional — AI auto-detects)',
  localityLabel: 'Locality / Village (Optional)',
  categoryLabel: 'Override Category (Optional)',
  nameLabel: 'Your Name (Optional)',
  mobileLabel: 'Mobile No. (Optional — SMS updates)',
  emailLabel: 'Email ID (Optional — status emails)',
  hideDetailsLabel: 'Hide my personal details',
  hideDetailsDesc: '(masks your name, mobile, and email from general officer views; sensitive cases always protect identity automatically).',
  btnReview: 'Review & Classify',
  btnReviewing: 'Reviewing Grievance...',
  btnSubmit: 'Submit Grievance',
  btnSubmitting: 'Submitting...',
  assessmentTitle: 'Grievance Assessment & Routing',
  trackTitle: 'Track Your Grievance & Submit Resolution Feedback',
  trackSubtitle: 'Enter your Grievance ID (e.g., GRV-00001) to check live status, expected resolution date, and submit feedback once resolved.',
  trackPlaceholder: 'Enter Grievance ID (e.g. GRV-00001)',
  trackBtn: 'Track Status',
  checking: 'Checking...',
  myGrievances: 'My Submitted Grievances',
  historyTitle: 'Grievance History',
  historySubtitle: 'Review your submitted grievances and jump directly to live status tracking.',
  settingsTitle: 'Portal Settings',
  settingsSubtitle: 'Customize website language, display theme, and account preferences.',
  languageTitle: 'Website Language',
  languageDesc: 'Translate the entire portal instantly into English, Marathi, or Hindi.',
  appearanceTitle: 'Appearance',
  appearanceDesc: 'Switch between Light and Dark mode.',
  accountTitle: 'Account',
  signInHeading: 'Portal Sign In',
  signUpHeading: 'Create Citizen Account',
  roleLabel: 'Account Type',
  roleCitizen: 'Citizen',
  roleOfficer: 'Officer / Administrator',
  tabSignIn: 'Sign In',
  tabSignUp: 'Sign Up',
  methodPassword: 'Email & Password',
  methodOtp: '4-Digit Email OTP',
  fullName: 'Full Name',
  mobileNumber: 'Mobile Number',
  optional: 'Optional',
  emailAddress: 'Email ID',
  passwordLabel: 'Password',
  setPasswordLabel: 'Set Password',
  btnSendOtp: 'Send 4-Digit OTP',
  btnVerifyOtp: 'Verify & Sign In',
  btnCreateAccount: 'Create Account',
  usernameLabel: 'Username',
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
