import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
  Phone,
  Shield,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { api } from '../api.js';
import { getTranslator } from '../translations.js';

const RESEND_COOLDOWN_SEC = 60;

function formatReadablePhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) {
    return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  }
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  return raw.trim();
}

export default function AuthPortal({ onCitizenSuccess, onOfficerSuccess }) {
  const t = getTranslator();

  const [role, setRole] = useState('citizen'); // 'citizen' | 'officer'
  const [citizenMode, setCitizenMode] = useState('signin'); // 'signin' | 'signup'
  const [loginMethod, setLoginMethod] = useState('otp'); // 'otp' | 'password'
  const [otpStep, setOtpStep] = useState('request'); // 'request' | 'verify'
  const [signupStep, setSignupStep] = useState('form'); // 'form' | 'verify'

  // Citizen fields
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [devModeNotice, setDevModeNotice] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(0);

  // Officer fields
  const [officerUser, setOfficerUser] = useState('');
  const [officerPass, setOfficerPass] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  useEffect(() => {
    if (resendSeconds <= 0) return undefined;
    const timer = setInterval(() => {
      setResendSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendSeconds]);

  const resetMessages = () => {
    setError('');
    setFieldErrors({});
    setInfoMsg('');
    setDevModeNotice(false);
  };

  const validateMobileOptional = (raw) => {
    if (!raw.trim()) return '';
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 13) {
      return 'Enter a valid 10-digit mobile number.';
    }
    return '';
  };

  const validateEmail = (raw) => {
    const clean = raw.trim();
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      return 'Enter a valid email address.';
    }
    return '';
  };

  const handleCitizenPasswordLogin = async (e) => {
    e.preventDefault();
    resetMessages();
    const errs = {};
    const emailErr = validateEmail(email);
    if (emailErr) errs.email = emailErr;
    if (!password) errs.password = 'Enter your password.';
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }

    setBusy(true);
    try {
      const res = await api.citizenPasswordLogin({
        email: email.trim(),
        password,
      });
      if (onCitizenSuccess) onCitizenSuccess(res.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleCitizenSignup = async (e) => {
    if (e) e.preventDefault();
    resetMessages();
    const errs = {};
    if (name.trim().length < 2) errs.name = 'Enter your full name (at least 2 characters).';
    const mobErr = validateMobileOptional(mobile);
    if (mobErr) errs.mobile = mobErr;
    const emailErr = validateEmail(email);
    if (emailErr) errs.email = emailErr;
    if (password.length < 6) errs.password = 'Password must be at least 6 characters.';
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }

    setBusy(true);
    try {
      const res = await api.citizenSignup({
        name: name.trim(),
        mobile: mobile.trim(),
        email: email.trim(),
        password,
      });
      setSignupStep('verify');
      setOtp('');
      setResendSeconds(RESEND_COOLDOWN_SEC);
      if (res.delivery_status === 'SENT_SMTP') {
        setInfoMsg(`A 4-digit verification code was sent to ${res.email}. It expires in 5 minutes.`);
        setDevModeNotice(false);
      } else {
        setInfoMsg(`Verification code requested for ${res.email}. It expires in 5 minutes.`);
        setDevModeNotice(true);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRequestOtp = async (e) => {
    if (e) e.preventDefault();
    resetMessages();
    const errs = {};
    const mobErr = validateMobileOptional(mobile);
    if (mobErr) errs.mobile = mobErr;
    const emailErr = validateEmail(email);
    if (emailErr) errs.email = emailErr;
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }

    setBusy(true);
    try {
      const res = await api.requestCitizenOtp({
        name: name.trim(),
        mobile: mobile.trim(),
        email: email.trim(),
      });
      setOtpStep('verify');
      setOtp('');
      setResendSeconds(RESEND_COOLDOWN_SEC);
      if (res.delivery_status === 'SENT_SMTP') {
        setInfoMsg(`A 4-digit verification code was sent to ${res.email}. It expires in 5 minutes.`);
        setDevModeNotice(false);
      } else {
        setInfoMsg(`Verification code requested for ${res.email}. It expires in 5 minutes.`);
        setDevModeNotice(true);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setError('');
    setFieldErrors({});
    if (!/^\d{4}$/.test(otp.trim())) {
      setFieldErrors({ otp: 'Enter the 4-digit verification code.' });
      return;
    }

    setBusy(true);
    try {
      const res = await api.verifyCitizenOtp({
        email: email.trim(),
        otp: otp.trim(),
        name: name.trim(),
        mobile: mobile.trim(),
      });
      if (onCitizenSuccess) onCitizenSuccess(res.user);
    } catch (err) {
      const msg = err.message || 'Verification failed.';
      if (/expired/i.test(msg)) {
        setError('This OTP has expired. Please request a new 4-digit code.');
      } else if (/invalid/i.test(msg)) {
        setError('Invalid 4-digit OTP. Check the code and try again.');
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleOfficerLogin = async (e) => {
    e.preventDefault();
    resetMessages();
    const errs = {};
    if (!officerUser.trim()) errs.officerUser = 'Enter your officer username.';
    if (!officerPass) errs.officerPass = 'Enter your password.';
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }

    setBusy(true);
    try {
      const res = await api.login(officerUser.trim(), officerPass);
      setOfficerPass('');
      if (onOfficerSuccess) onOfficerSuccess(res.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const readablePhone = formatReadablePhone(mobile);

  return (
    <div className="card" style={{ maxWidth: 480, margin: '12px auto' }}>
      <div className="card-header">
        <div>
          <h1 className="page-h1" style={{ fontSize: '1.3rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            {role === 'officer' ? (
              <Shield size={19} color="var(--accent-blue)" />
            ) : citizenMode === 'signup' ? (
              <UserPlus size={19} color="var(--accent-blue)" />
            ) : (
              <UserCheck size={19} color="var(--accent-blue)" />
            )}
            <span>{role === 'citizen' && citizenMode === 'signup' ? t('signUpHeading') : t('signInHeading')}</span>
          </h1>
          <p className="card-subtitle">
            {role === 'officer'
              ? 'Authorized department officers and supervisors only.'
              : 'Access your submitted grievances, live status updates, and profile.'}
          </p>
        </div>
      </div>

      {/* Role Selector */}
      <div style={{ marginBottom: 14 }}>
        <label htmlFor="auth-role-select" className="field-label">
          {t('roleLabel')}
        </label>
        <select
          id="auth-role-select"
          name="role"
          className="select"
          value={role}
          onChange={(e) => {
            setRole(e.target.value);
            setResendSeconds(0);
            resetMessages();
          }}
        >
          <option value="citizen">{t('roleCitizen')}</option>
          <option value="officer">{t('roleOfficer')}</option>
        </select>
      </div>

      {error && (
        <div className="alert-box alert-error" role="alert" aria-live="polite" style={{ marginBottom: 12 }}>
          <AlertCircle size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          {error}
        </div>
      )}

      {infoMsg && (
        <div className="alert-box alert-ok" role="status" aria-live="polite" style={{ marginBottom: 12 }}>
          <CheckCircle2 size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          {infoMsg}
          {devModeNotice && (
            <div style={{ marginTop: 4, fontSize: 12 }}>
              Development environment notice: SMTP email is not configured, so the verification code was written to the backend server log instead of being sent over email.
            </div>
          )}
        </div>
      )}

      {role === 'citizen' ? (
        <>
          <div className="segmented-control" style={{ marginBottom: 14 }}>
            <button
              type="button"
              className={`segmented-btn ${citizenMode === 'signin' ? 'active' : ''}`}
              onClick={() => {
                setCitizenMode('signin');
                setOtpStep('request');
                setSignupStep('form');
                setResendSeconds(0);
                resetMessages();
              }}
            >
              {t('tabSignIn')}
            </button>
            <button
              type="button"
              className={`segmented-btn ${citizenMode === 'signup' ? 'active' : ''}`}
              onClick={() => {
                setCitizenMode('signup');
                setSignupStep('form');
                setResendSeconds(0);
                resetMessages();
              }}
            >
              {t('tabSignUp')}
            </button>
          </div>

          {citizenMode === 'signin' ? (
            <>
              <div className="segmented-control" style={{ marginBottom: 14 }}>
                <button
                  type="button"
                  className={`segmented-btn ${loginMethod === 'otp' ? 'active' : ''}`}
                  onClick={() => {
                    setLoginMethod('otp');
                    setOtpStep('request');
                    setResendSeconds(0);
                    resetMessages();
                  }}
                >
                  <KeyRound size={13} />
                  {t('methodOtp')}
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${loginMethod === 'password' ? 'active' : ''}`}
                  onClick={() => {
                    setLoginMethod('password');
                    setOtpStep('request');
                    setResendSeconds(0);
                    resetMessages();
                  }}
                >
                  <Lock size={13} />
                  {t('methodPassword')}
                </button>
              </div>

              {loginMethod === 'otp' ? (
                otpStep === 'request' ? (
                  <form onSubmit={handleRequestOtp} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div>
                      <label htmlFor="auth-otp-mobile" className="field-label">
                        {t('mobileNumber')} <span style={{ color: 'var(--text-dim)', fontWeight: 400 }}>({t('optional')})</span>
                      </label>
                      <div style={{ position: 'relative' }}>
                        <Phone size={14} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--text-dim)' }} />
                        <input
                          id="auth-otp-mobile"
                          name="mobile"
                          type="tel"
                          autoComplete="tel"
                          className={`input ${fieldErrors.mobile ? 'input-error' : ''}`}
                          style={{ paddingLeft: 32 }}
                          placeholder="e.g., 9876543210"
                          value={mobile}
                          onChange={(e) => setMobile(e.target.value)}
                          aria-invalid={Boolean(fieldErrors.mobile)}
                          aria-describedby={fieldErrors.mobile ? 'err-otp-mobile' : 'hint-otp-mobile'}
                        />
                      </div>
                      <div id="hint-otp-mobile" className="field-hint">
                        Used to link your phone number to your profile and grievance updates.
                      </div>
                      {fieldErrors.mobile && (
                        <div id="err-otp-mobile" className="field-error-text">{fieldErrors.mobile}</div>
                      )}
                    </div>

                    <div>
                      <label htmlFor="auth-otp-email" className="field-label">
                        {t('emailAddress')} <span style={{ color: 'var(--accent-red)' }}>*</span>
                      </label>
                      <div style={{ position: 'relative' }}>
                        <Mail size={14} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--text-dim)' }} />
                        <input
                          id="auth-otp-email"
                          name="email"
                          autoComplete="email"
                          className={`input ${fieldErrors.email ? 'input-error' : ''}`}
                          type="email"
                          style={{ paddingLeft: 32 }}
                          placeholder="e.g., citizen@example.com"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          aria-invalid={Boolean(fieldErrors.email)}
                          aria-describedby={fieldErrors.email ? 'err-otp-email' : 'hint-otp-email'}
                          required
                        />
                      </div>
                      <div id="hint-otp-email" className="field-hint">
                        Your 4-digit OTP is delivered to this email address.
                      </div>
                      {fieldErrors.email && (
                        <div id="err-otp-email" className="field-error-text">{fieldErrors.email}</div>
                      )}
                    </div>

                    <button type="submit" className="btn btn-primary" disabled={busy}>
                      <KeyRound size={15} />
                      <span>{busy ? 'Sending OTP...' : t('btnSendOtp')}</span>
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleVerifyOtp} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="surface-box" style={{ fontSize: 12.5 }}>
                      <div>
                        <strong>Email:</strong> <span className="mono">{email.trim()}</span>
                      </div>
                      {readablePhone && (
                        <div style={{ marginTop: 3 }}>
                          <strong>Mobile:</strong> <span className="mono">{readablePhone}</span>
                        </div>
                      )}
                    </div>

                    <div>
                      <label htmlFor="auth-signin-otp" className="field-label">
                        4-Digit Verification Code (OTP) <span style={{ color: 'var(--accent-red)' }}>*</span>
                      </label>
                      <input
                        id="auth-signin-otp"
                        name="otp"
                        autoComplete="one-time-code"
                        className={`input otp-input ${fieldErrors.otp ? 'input-error' : ''}`}
                        inputMode="numeric"
                        pattern="\d{4}"
                        maxLength={4}
                        placeholder="••••"
                        value={otp}
                        onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 4))}
                        aria-invalid={Boolean(fieldErrors.otp)}
                        aria-describedby={fieldErrors.otp ? 'err-signin-otp' : undefined}
                        autoFocus
                        required
                      />
                      {fieldErrors.otp && (
                        <div id="err-signin-otp" className="field-error-text">{fieldErrors.otp}</div>
                      )}
                    </div>

                    <button type="submit" className="btn btn-primary" disabled={busy || otp.length !== 4}>
                      <KeyRound size={15} />
                      <span>{busy ? 'Verifying...' : t('btnVerifyOtp')}</span>
                    </button>

                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn"
                        style={{ flex: 1, fontSize: 12.5 }}
                        onClick={() => {
                          setOtpStep('request');
                          setOtp('');
                          setResendSeconds(0);
                          resetMessages();
                        }}
                        disabled={busy}
                      >
                        <ArrowLeft size={14} />
                        <span>Edit Email / Number</span>
                      </button>
                      <button
                        type="button"
                        className="btn"
                        style={{ flex: 1, fontSize: 12.5 }}
                        onClick={() => handleRequestOtp()}
                        disabled={busy || resendSeconds > 0}
                      >
                        {resendSeconds > 0 ? `Resend OTP in ${resendSeconds}s` : 'Resend OTP'}
                      </button>
                    </div>
                  </form>
                )
              ) : (
                <form onSubmit={handleCitizenPasswordLogin} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div>
                    <label htmlFor="auth-login-email" className="field-label">
                      {t('emailAddress')} <span style={{ color: 'var(--accent-red)' }}>*</span>
                    </label>
                    <div style={{ position: 'relative' }}>
                      <Mail size={14} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--text-dim)' }} />
                      <input
                        id="auth-login-email"
                        name="email"
                        autoComplete="email"
                        className={`input ${fieldErrors.email ? 'input-error' : ''}`}
                        type="email"
                        style={{ paddingLeft: 32 }}
                        placeholder="e.g., citizen@example.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        aria-invalid={Boolean(fieldErrors.email)}
                        aria-describedby={fieldErrors.email ? 'err-login-email' : undefined}
                        required
                      />
                    </div>
                    {fieldErrors.email && (
                      <div id="err-login-email" className="field-error-text">{fieldErrors.email}</div>
                    )}
                  </div>

                  <div>
                    <label htmlFor="auth-login-password" className="field-label">
                      {t('passwordLabel')} <span style={{ color: 'var(--accent-red)' }}>*</span>
                    </label>
                    <div style={{ position: 'relative' }}>
                      <Lock size={14} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--text-dim)' }} />
                      <input
                        id="auth-login-password"
                        name="password"
                        autoComplete="current-password"
                        className={`input ${fieldErrors.password ? 'input-error' : ''}`}
                        type="password"
                        style={{ paddingLeft: 32 }}
                        placeholder="Enter your password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        aria-invalid={Boolean(fieldErrors.password)}
                        aria-describedby={fieldErrors.password ? 'err-login-password' : undefined}
                        required
                      />
                    </div>
                    {fieldErrors.password && (
                      <div id="err-login-password" className="field-error-text">{fieldErrors.password}</div>
                    )}
                  </div>

                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? 'Signing in...' : t('tabSignIn')}
                  </button>
                </form>
              )}
            </>
          ) : signupStep === 'form' ? (
            <form onSubmit={handleCitizenSignup} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label htmlFor="auth-signup-name" className="field-label">
                  {t('fullName')} <span style={{ color: 'var(--accent-red)' }}>*</span>
                </label>
                <input
                  id="auth-signup-name"
                  name="name"
                  autoComplete="name"
                  className={`input ${fieldErrors.name ? 'input-error' : ''}`}
                  placeholder="Enter your full name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  aria-invalid={Boolean(fieldErrors.name)}
                  aria-describedby={fieldErrors.name ? 'err-signup-name' : undefined}
                  minLength={2}
                  required
                />
                {fieldErrors.name && (
                  <div id="err-signup-name" className="field-error-text">{fieldErrors.name}</div>
                )}
              </div>

              <div>
                <label htmlFor="auth-signup-mobile" className="field-label">
                  {t('mobileNumber')} <span style={{ color: 'var(--text-dim)', fontWeight: 400 }}>({t('optional')})</span>
                </label>
                <div style={{ position: 'relative' }}>
                  <Phone size={14} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--text-dim)' }} />
                  <input
                    id="auth-signup-mobile"
                    name="mobile"
                    type="tel"
                    autoComplete="tel"
                    className={`input ${fieldErrors.mobile ? 'input-error' : ''}`}
                    style={{ paddingLeft: 32 }}
                    placeholder="e.g., 9876543210"
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value)}
                    aria-invalid={Boolean(fieldErrors.mobile)}
                    aria-describedby={fieldErrors.mobile ? 'err-signup-mobile' : undefined}
                  />
                </div>
                {fieldErrors.mobile && (
                  <div id="err-signup-mobile" className="field-error-text">{fieldErrors.mobile}</div>
                )}
              </div>

              <div>
                <label htmlFor="auth-signup-email" className="field-label">
                  {t('emailAddress')} <span style={{ color: 'var(--accent-red)' }}>*</span>
                </label>
                <div style={{ position: 'relative' }}>
                  <Mail size={14} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--text-dim)' }} />
                  <input
                    id="auth-signup-email"
                    name="email"
                    autoComplete="email"
                    className={`input ${fieldErrors.email ? 'input-error' : ''}`}
                    type="email"
                    style={{ paddingLeft: 32 }}
                    placeholder="e.g., citizen@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    aria-invalid={Boolean(fieldErrors.email)}
                    aria-describedby={fieldErrors.email ? 'err-signup-email' : undefined}
                    required
                  />
                </div>
                {fieldErrors.email && (
                  <div id="err-signup-email" className="field-error-text">{fieldErrors.email}</div>
                )}
              </div>

              <div>
                <label htmlFor="auth-signup-password" className="field-label">
                  {t('setPasswordLabel')} <span style={{ color: 'var(--accent-red)' }}>*</span>
                </label>
                <div style={{ position: 'relative' }}>
                  <Lock size={14} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--text-dim)' }} />
                  <input
                    id="auth-signup-password"
                    name="password"
                    autoComplete="new-password"
                    className={`input ${fieldErrors.password ? 'input-error' : ''}`}
                    type="password"
                    style={{ paddingLeft: 32 }}
                    placeholder="Minimum 6 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    aria-invalid={Boolean(fieldErrors.password)}
                    aria-describedby={fieldErrors.password ? 'err-signup-password' : undefined}
                    minLength={6}
                    required
                  />
                </div>
                {fieldErrors.password && (
                  <div id="err-signup-password" className="field-error-text">{fieldErrors.password}</div>
                )}
              </div>

              <button type="submit" className="btn btn-primary" disabled={busy}>
                <KeyRound size={15} />
                <span>{busy ? 'Sending Verification OTP...' : t('btnSendOtp')}</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="surface-box" style={{ fontSize: 12.5 }}>
                <div>
                  <strong>Email:</strong> <span className="mono">{email.trim()}</span>
                </div>
                {readablePhone && (
                  <div style={{ marginTop: 3 }}>
                    <strong>Mobile:</strong> <span className="mono">{readablePhone}</span>
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="auth-signup-otp" className="field-label">
                  4-Digit Verification Code (OTP) <span style={{ color: 'var(--accent-red)' }}>*</span>
                </label>
                <input
                  id="auth-signup-otp"
                  name="otp"
                  autoComplete="one-time-code"
                  className={`input otp-input ${fieldErrors.otp ? 'input-error' : ''}`}
                  inputMode="numeric"
                  pattern="\d{4}"
                  maxLength={4}
                  placeholder="••••"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  aria-invalid={Boolean(fieldErrors.otp)}
                  aria-describedby={fieldErrors.otp ? 'err-signup-otp' : undefined}
                  autoFocus
                  required
                />
                {fieldErrors.otp && (
                  <div id="err-signup-otp" className="field-error-text">{fieldErrors.otp}</div>
                )}
              </div>

              <button type="submit" className="btn btn-primary" disabled={busy || otp.length !== 4}>
                <UserPlus size={15} />
                <span>{busy ? 'Verifying & Creating Account...' : t('btnCreateAccount')}</span>
              </button>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn"
                  style={{ flex: 1, fontSize: 12.5 }}
                  onClick={() => {
                    setSignupStep('form');
                    setOtp('');
                    setResendSeconds(0);
                    resetMessages();
                  }}
                  disabled={busy}
                >
                  <ArrowLeft size={14} />
                  <span>Edit Details</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ flex: 1, fontSize: 12.5 }}
                  onClick={() => handleCitizenSignup()}
                  disabled={busy || resendSeconds > 0}
                >
                  {resendSeconds > 0 ? `Resend OTP in ${resendSeconds}s` : 'Resend OTP'}
                </button>
              </div>
            </form>
          )}
        </>
      ) : (
        <form onSubmit={handleOfficerLogin} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label htmlFor="auth-officer-username" className="field-label">
              {t('usernameLabel')} <span style={{ color: 'var(--accent-red)' }}>*</span>
            </label>
            <input
              id="auth-officer-username"
              name="username"
              autoComplete="username"
              className={`input ${fieldErrors.officerUser ? 'input-error' : ''}`}
              placeholder="Officer username"
              value={officerUser}
              onChange={(e) => setOfficerUser(e.target.value)}
              aria-invalid={Boolean(fieldErrors.officerUser)}
              aria-describedby={fieldErrors.officerUser ? 'err-officer-user' : undefined}
              required
            />
            {fieldErrors.officerUser && (
              <div id="err-officer-user" className="field-error-text">{fieldErrors.officerUser}</div>
            )}
          </div>
          <div>
            <label htmlFor="auth-officer-password" className="field-label">
              {t('passwordLabel')} <span style={{ color: 'var(--accent-red)' }}>*</span>
            </label>
            <input
              id="auth-officer-password"
              name="password"
              autoComplete="current-password"
              className={`input ${fieldErrors.officerPass ? 'input-error' : ''}`}
              type="password"
              placeholder="Password"
              value={officerPass}
              onChange={(e) => setOfficerPass(e.target.value)}
              aria-invalid={Boolean(fieldErrors.officerPass)}
              aria-describedby={fieldErrors.officerPass ? 'err-officer-pass' : undefined}
              required
            />
            {fieldErrors.officerPass && (
              <div id="err-officer-pass" className="field-error-text">{fieldErrors.officerPass}</div>
            )}
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            <Shield size={15} />
            <span>{busy ? 'Signing in...' : t('tabSignIn')}</span>
          </button>
        </form>
      )}
    </div>
  );
}
