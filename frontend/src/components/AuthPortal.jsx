import { useState } from 'react';
import { ArrowLeft, CheckCircle2, KeyRound, Lock, Mail, Phone, Shield, UserCheck, UserPlus } from 'lucide-react';
import { api } from '../api.js';
import { getTranslator } from '../translations.js';

export default function AuthPortal({ onCitizenSuccess, onOfficerSuccess }) {
  const t = getTranslator();

  const [role, setRole] = useState('citizen'); // 'citizen' (default) | 'officer'
  const [citizenMode, setCitizenMode] = useState('signin'); // 'signin' | 'signup'
  const [loginMethod, setLoginMethod] = useState('password'); // 'password' | 'otp'
  const [otpStep, setOtpStep] = useState('request'); // 'request' | 'verify'
  const [signupStep, setSignupStep] = useState('form'); // 'form' | 'verify'

  // Citizen fields
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [devOtp, setDevOtp] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  // Officer fields
  const [officerUser, setOfficerUser] = useState('');
  const [officerPass, setOfficerPass] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const resetMessages = () => {
    setError('');
    setInfoMsg('');
    setDevOtp('');
  };

  const handleCitizenPasswordLogin = async (e) => {
    e.preventDefault();
    resetMessages();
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
    e.preventDefault();
    resetMessages();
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
      setInfoMsg(
        res.delivery_status === 'SENT_SMTP'
          ? `A 4-digit verification code has been sent to ${res.email}.`
          : `Verification code generated for ${res.email}.`
      );
      if (res.dev_otp_preview) {
        setDevOtp(res.dev_otp_preview);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRequestOtp = async (e) => {
    e.preventDefault();
    resetMessages();
    setBusy(true);
    try {
      const res = await api.requestCitizenOtp({
        name: name.trim(),
        mobile: mobile.trim(),
        email: email.trim(),
      });
      setOtpStep('verify');
      setOtp('');
      setInfoMsg(
        res.delivery_status === 'SENT_SMTP'
          ? `A 4-digit verification code has been sent to ${res.email}.`
          : `Verification code generated for ${res.email}.`
      );
      if (res.dev_otp_preview) {
        setDevOtp(res.dev_otp_preview);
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
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleOfficerLogin = async (e) => {
    e.preventDefault();
    resetMessages();
    setBusy(true);
    try {
      const res = await api.login(officerUser, officerPass);
      setOfficerPass('');
      if (onOfficerSuccess) onOfficerSuccess(res.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card" style={{ maxWidth: 460, margin: '28px auto' }}>
      <div className="card-header">
        <div>
          <h3 className="card-title">
            {role === 'officer' ? (
              <Shield size={18} color="var(--accent-blue)" />
            ) : citizenMode === 'signup' ? (
              <UserPlus size={18} color="var(--accent-blue)" />
            ) : (
              <UserCheck size={18} color="var(--accent-blue)" />
            )}
            {role === 'citizen' && citizenMode === 'signup' ? t('signUpHeading') : t('signInHeading')}
          </h3>
          <div className="card-subtitle">
            {role === 'officer'
              ? 'Authorized Nanded District department officers & administrators.'
              : 'Access your submitted grievances, live status updates, and profile.'}
          </div>
        </div>
      </div>

      {/* Role Selector (Citizen default | Officer) */}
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
            resetMessages();
          }}
        >
          <option value="citizen">{t('roleCitizen')}</option>
          <option value="officer">{t('roleOfficer')}</option>
        </select>
      </div>

      {error && (
        <div className="alert-box alert-error" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}

      {infoMsg && (
        <div className="alert-box alert-ok" style={{ marginBottom: 12 }}>
          <CheckCircle2 size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          {infoMsg}
          {devOtp && (
            <div style={{ marginTop: 4, fontSize: 12 }}>
              OTP (Dev Preview): <strong className="mono">{devOtp}</strong>
            </div>
          )}
        </div>
      )}

      {role === 'citizen' ? (
        <>
          {/* Sign In / Sign Up Switcher */}
          <div className="segmented-control" style={{ marginBottom: 14 }}>
            <button
              type="button"
              className={`segmented-btn ${citizenMode === 'signin' ? 'active' : ''}`}
              onClick={() => {
                setCitizenMode('signin');
                setOtpStep('request');
                setSignupStep('form');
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
                resetMessages();
              }}
            >
              {t('tabSignUp')}
            </button>
          </div>

          {citizenMode === 'signin' ? (
            <>
              {/* Password vs 4-Digit OTP Toggle */}
              <div className="segmented-control" style={{ marginBottom: 14 }}>
                <button
                  type="button"
                  className={`segmented-btn ${loginMethod === 'password' ? 'active' : ''}`}
                  onClick={() => {
                    setLoginMethod('password');
                    setOtpStep('request');
                    resetMessages();
                  }}
                >
                  <Lock size={13} />
                  {t('methodPassword')}
                </button>
                <button
                  type="button"
                  className={`segmented-btn ${loginMethod === 'otp' ? 'active' : ''}`}
                  onClick={() => {
                    setLoginMethod('otp');
                    setOtpStep('request');
                    resetMessages();
                  }}
                >
                  <KeyRound size={13} />
                  {t('methodOtp')}
                </button>
              </div>

              {loginMethod === 'password' ? (
                <form onSubmit={handleCitizenPasswordLogin} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div>
                    <label htmlFor="auth-login-email" style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 5 }}>
                      {t('emailAddress')} <span style={{ color: 'var(--accent-red)' }}>*</span>
                    </label>
                    <div style={{ position: 'relative' }}>
                      <Mail size={14} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--text-dim)' }} />
                      <input
                        id="auth-login-email"
                        name="email"
                        autoComplete="email"
                        className="input"
                        type="email"
                        style={{ paddingLeft: 32 }}
                        placeholder="e.g., citizen@example.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        required
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="auth-login-password" style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 5 }}>
                      {t('passwordLabel')} <span style={{ color: 'var(--accent-red)' }}>*</span>
                    </label>
                    <div style={{ position: 'relative' }}>
                      <Lock size={14} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--text-dim)' }} />
                      <input
                        id="auth-login-password"
                        name="password"
                        autoComplete="current-password"
                        className="input"
                        type="password"
                        style={{ paddingLeft: 32 }}
                        placeholder="Enter your password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                      />
                    </div>
                  </div>

                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy ? 'Signing in...' : t('tabSignIn')}
                  </button>
                </form>
              ) : otpStep === 'request' ? (
                <form onSubmit={handleRequestOtp} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div>
                    <label htmlFor="auth-otp-email" style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 5 }}>
                      {t('emailAddress')} <span style={{ color: 'var(--accent-red)' }}>*</span>
                    </label>
                    <div style={{ position: 'relative' }}>
                      <Mail size={14} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--text-dim)' }} />
                      <input
                        id="auth-otp-email"
                        name="email"
                        autoComplete="email"
                        className="input"
                        type="email"
                        style={{ paddingLeft: 32 }}
                        placeholder="e.g., citizen@example.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        required
                      />
                    </div>
                  </div>

                  <button type="submit" className="btn btn-primary" disabled={busy}>
                    <Mail size={15} />
                    {busy ? 'Sending OTP...' : t('btnSendOtp')}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyOtp} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div>
                    <label htmlFor="auth-signin-otp" style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 5 }}>
                      4-Digit OTP <span style={{ color: 'var(--accent-red)' }}>*</span>
                    </label>
                    <input
                      id="auth-signin-otp"
                      name="otp"
                      autoComplete="one-time-code"
                      className="input otp-input"
                      inputMode="numeric"
                      pattern="\d{4}"
                      maxLength={4}
                      placeholder="••••"
                      value={otp}
                      onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      autoFocus
                      required
                    />
                  </div>

                  <button type="submit" className="btn btn-primary" disabled={busy || otp.length !== 4}>
                    <KeyRound size={15} />
                    {busy ? 'Verifying...' : t('btnVerifyOtp')}
                  </button>

                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn"
                      style={{ flex: 1, fontSize: 12.5 }}
                      onClick={() => {
                        setOtpStep('request');
                        setOtp('');
                        resetMessages();
                      }}
                      disabled={busy}
                    >
                      <ArrowLeft size={14} /> Change Email
                    </button>
                    <button
                      type="button"
                      className="btn"
                      style={{ flex: 1, fontSize: 12.5 }}
                      onClick={handleRequestOtp}
                      disabled={busy}
                    >
                      Resend OTP
                    </button>
                  </div>
                </form>
              )}
            </>
          ) : signupStep === 'form' ? (
            /* Citizen Sign Up Step 1 (Name*, Mobile No., Email ID*, Set Password*) */
            <form onSubmit={handleCitizenSignup} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label htmlFor="auth-signup-name" style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 5 }}>
                  {t('fullName')} <span style={{ color: 'var(--accent-red)' }}>*</span>
                </label>
                <input
                  id="auth-signup-name"
                  name="name"
                  autoComplete="name"
                  className="input"
                  placeholder="e.g., Rahul Sharma"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  minLength={2}
                  required
                />
              </div>

              <div>
                <label htmlFor="auth-signup-mobile" style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 5 }}>
                  {t('mobileNumber')} <span style={{ color: 'var(--text-dim)' }}>({t('optional')})</span>
                </label>
                <div style={{ position: 'relative' }}>
                  <Phone size={14} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--text-dim)' }} />
                  <input
                    id="auth-signup-mobile"
                    name="mobile"
                    autoComplete="tel"
                    className="input"
                    style={{ paddingLeft: 32 }}
                    placeholder="e.g., 9876543210"
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="auth-signup-email" style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 5 }}>
                  {t('emailAddress')} <span style={{ color: 'var(--accent-red)' }}>*</span>
                </label>
                <div style={{ position: 'relative' }}>
                  <Mail size={14} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--text-dim)' }} />
                  <input
                    id="auth-signup-email"
                    name="email"
                    autoComplete="email"
                    className="input"
                    type="email"
                    style={{ paddingLeft: 32 }}
                    placeholder="e.g., citizen@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div>
                <label htmlFor="auth-signup-password" style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 5 }}>
                  {t('setPasswordLabel')} <span style={{ color: 'var(--accent-red)' }}>*</span>
                </label>
                <div style={{ position: 'relative' }}>
                  <Lock size={14} style={{ position: 'absolute', left: 11, top: 12, color: 'var(--text-dim)' }} />
                  <input
                    id="auth-signup-password"
                    name="password"
                    autoComplete="new-password"
                    className="input"
                    type="password"
                    style={{ paddingLeft: 32 }}
                    placeholder="Minimum 6 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    minLength={6}
                    required
                  />
                </div>
              </div>

              <button type="submit" className="btn btn-primary" disabled={busy}>
                <Mail size={15} />
                {busy ? 'Sending Verification OTP...' : t('btnSendOtp')}
              </button>
            </form>
          ) : (
            /* Citizen Sign Up Step 2: Verify 4-Digit Email OTP */
            <form onSubmit={handleVerifyOtp} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label htmlFor="auth-signup-otp" style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 5 }}>
                  4-Digit OTP <span style={{ color: 'var(--accent-red)' }}>*</span>
                </label>
                <input
                  id="auth-signup-otp"
                  name="otp"
                  autoComplete="one-time-code"
                  className="input otp-input"
                  inputMode="numeric"
                  pattern="\d{4}"
                  maxLength={4}
                  placeholder="••••"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  autoFocus
                  required
                />
              </div>

              <button type="submit" className="btn btn-primary" disabled={busy || otp.length !== 4}>
                <UserPlus size={15} />
                {busy ? 'Verifying & Creating Account...' : t('btnCreateAccount')}
              </button>

              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn"
                  style={{ flex: 1, fontSize: 12.5 }}
                  onClick={() => {
                    setSignupStep('form');
                    setOtp('');
                    resetMessages();
                  }}
                  disabled={busy}
                >
                  <ArrowLeft size={14} /> Edit Details
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ flex: 1, fontSize: 12.5 }}
                  onClick={handleCitizenSignup}
                  disabled={busy}
                >
                  Resend OTP
                </button>
              </div>
            </form>
          )}
        </>
      ) : (
        /* Officer / Administrator Sign-In */
        <form onSubmit={handleOfficerLogin} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <label htmlFor="auth-officer-username" style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 5 }}>
              {t('usernameLabel')} <span style={{ color: 'var(--accent-red)' }}>*</span>
            </label>
            <input
              id="auth-officer-username"
              name="username"
              autoComplete="username"
              className="input"
              placeholder="Officer username"
              value={officerUser}
              onChange={(e) => setOfficerUser(e.target.value)}
              required
            />
          </div>
          <div>
            <label htmlFor="auth-officer-password" style={{ display: 'block', fontSize: 12, color: 'var(--text-muted)', marginBottom: 5 }}>
              {t('passwordLabel')} <span style={{ color: 'var(--accent-red)' }}>*</span>
            </label>
            <input
              id="auth-officer-password"
              name="password"
              autoComplete="current-password"
              className="input"
              type="password"
              placeholder="Password"
              value={officerPass}
              onChange={(e) => setOfficerPass(e.target.value)}
              required
            />
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            <Shield size={15} />
            {busy ? 'Signing in...' : t('tabSignIn')}
          </button>
        </form>
      )}
    </div>
  );
}
