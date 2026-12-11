import { useEffect, useRef, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Cpu,
  FileCheck2,
  GitBranch,
  Languages,
  Mic,
  MicOff,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { api } from '../api.js';
import { getTranslator } from '../translations.js';

export default function CitizenIntake({ authUser, prefs = {}, categories, talukas, onSubmitted }) {
  const t = getTranslator();
  const [complaintText, setComplaintText] = useState('');
  const [voiceLang, setVoiceLang] = useState(() => prefs.voiceLang || 'mr-IN');
  const [taluka, setTaluka] = useState(() => prefs.defaultTaluka || '');
  const [locality, setLocality] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [citizenName, setCitizenName] = useState('');
  const [citizenMobile, setCitizenMobile] = useState('');
  const [citizenEmail, setCitizenEmail] = useState('');
  const [hidePersonalDetails, setHidePersonalDetails] = useState(() => Boolean(prefs.defaultHideDetails));
  const [confirmAutoAck, setConfirmAutoAck] = useState(false);

  const [listening, setListening] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState('');
  const [voiceIsError, setVoiceIsError] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const [analysis, setAnalysis] = useState(null);
  const [submissionResult, setSubmissionResult] = useState(null);
  const recognitionRef = useRef(null);
  const baseTextRef = useRef('');
  const gotTranscriptRef = useRef(false);
  const voiceErrorRef = useRef('');
  const manualStopRef = useRef(false);

  useEffect(() => {
    if (authUser?.is_citizen) {
      setCitizenName((prev) => prev || authUser.name || '');
      setCitizenMobile((prev) => prev || authUser.mobile || '');
      setCitizenEmail((prev) => prev || authUser.email || '');
    }
  }, [authUser]);

  useEffect(() => {
    if (prefs.voiceLang) setVoiceLang(prefs.voiceLang);
    if (prefs.defaultTaluka !== undefined) {
      setTaluka((prev) => prev || prefs.defaultTaluka || '');
    }
    if (prefs.defaultHideDetails !== undefined) {
      setHidePersonalDetails(Boolean(prefs.defaultHideDetails));
    }
  }, [prefs.voiceLang, prefs.defaultTaluka, prefs.defaultHideDetails]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // ignore cleanup error
        }
        recognitionRef.current = null;
      }
    };
  }, []);

  const availableLocalities = taluka ? talukas[taluka] || [] : [];

  const formatVoiceError = (errCode, lang) => {
    switch (errCode) {
      case 'not-allowed':
      case 'service-not-allowed':
        return 'Microphone permission denied. Allow microphone access in your browser site settings and Windows Privacy Settings.';
      case 'audio-capture':
        return 'No working microphone found. Check your Windows default input device and mute switch.';
      case 'network':
        return 'Browser speech service unreachable (network error). Chrome/Edge requires internet access and does not work if blocked by Brave Shields, VPN, or firewall.';
      case 'no-speech':
        return 'No speech detected. Check that your microphone is unmuted and selected as the default input, then try again.';
      case 'language-not-supported':
        return `Voice language (${lang}) is not supported by this browser. Try Hindi (hi-IN) or English (en-IN).`;
      case 'aborted':
        return 'Voice capture was interrupted. Click Voice Input to try again.';
      default:
        return `Voice capture stopped (${errCode || 'unknown error'}). You can edit the text or try again.`;
    }
  };

  const startVoiceCapture = () => {
    setError('');
    setVoiceIsError(false);
    if (listening && recognitionRef.current) {
      manualStopRef.current = true;
      setVoiceStatus('Stopping voice capture...');
      try {
        recognitionRef.current.stop();
      } catch {
        setListening(false);
        recognitionRef.current = null;
      }
      return;
    }
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      setVoiceIsError(true);
      setVoiceStatus('Microphone access requires HTTPS or localhost (http://localhost:5173).');
      return;
    }
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setVoiceIsError(true);
      setVoiceStatus(
        'Browser Web Speech API unavailable in this browser — please use Chrome/Edge or type your grievance in Marathi, Hindi, Hinglish, or English.'
      );
      return;
    }
    try {
      if (recognitionRef.current) {
        const old = recognitionRef.current;
        recognitionRef.current = null;
        try {
          old.abort();
        } catch {
          // ignore
        }
      }
      const recognition = new SpeechRecognition();
      recognitionRef.current = recognition;
      baseTextRef.current = complaintText.trimEnd();
      gotTranscriptRef.current = false;
      voiceErrorRef.current = '';
      manualStopRef.current = false;

      const activeLang = voiceLang;
      recognition.lang = activeLang;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      setListening(true);
      setVoiceStatus(`Starting microphone (${activeLang})...`);

      recognition.onstart = () => {
        if (recognitionRef.current !== recognition) return;
        setVoiceStatus(`Listening (${activeLang})... speak naturally in Marathi, Hindi, or English.`);
      };
      recognition.onaudiostart = () => {
        if (recognitionRef.current !== recognition) return;
        setVoiceStatus(`Microphone active (${activeLang}) — speak now...`);
      };
      recognition.onspeechstart = () => {
        if (recognitionRef.current !== recognition) return;
        setVoiceStatus(`Speech detected (${activeLang}) — transcribing...`);
      };
      recognition.onresult = (event) => {
        if (recognitionRef.current !== recognition) return;
        const sessionTranscript = Array.from(event.results)
          .map((r) => (r[0]?.transcript || '').trim())
          .filter(Boolean)
          .join(' ');
        if (sessionTranscript) {
          gotTranscriptRef.current = true;
          const combined = baseTextRef.current
            ? `${baseTextRef.current} ${sessionTranscript}`
            : sessionTranscript;
          setComplaintText(combined);
        }
      };
      recognition.onnomatch = () => {
        if (recognitionRef.current !== recognition) return;
        setVoiceStatus(`Could not recognize speech in ${activeLang}. Speak clearly or try switching language.`);
      };
      recognition.onerror = (ev) => {
        if (recognitionRef.current !== recognition) return;
        if (ev.error === 'aborted' && manualStopRef.current) {
          return;
        }
        const msg = formatVoiceError(ev.error, activeLang);
        voiceErrorRef.current = msg;
        setListening(false);
        setVoiceIsError(true);
        setVoiceStatus(msg);
      };
      recognition.onend = () => {
        if (recognitionRef.current !== recognition) return;
        setListening(false);
        recognitionRef.current = null;
        if (voiceErrorRef.current) {
          return;
        }
        if (gotTranscriptRef.current) {
          setVoiceIsError(false);
          setVoiceStatus('Voice transcript captured. Click "Review & Classify" to preview routing.');
        } else if (manualStopRef.current) {
          setVoiceIsError(true);
          setVoiceStatus('Stopped before any speech was transcribed. Check your microphone input and try again.');
        } else {
          setVoiceIsError(true);
          setVoiceStatus(
            `No speech was transcribed (${activeLang}). Check your microphone input, ensure internet access for browser speech recognition, or try Chrome/Edge.`
          );
        }
      };
      recognition.start();
    } catch (err) {
      setListening(false);
      recognitionRef.current = null;
      setVoiceIsError(true);
      setVoiceStatus(`Could not start microphone: ${err.message}`);
    }
  };

  const runAnalyze = async (overrideParams = null) => {
    const textToUse = overrideParams?.text ?? complaintText;
    const talukaToUse = overrideParams?.taluka ?? taluka;
    const localityToUse = overrideParams?.locality ?? locality;
    const catToUse = overrideParams?.categoryId ?? categoryId;
    const langCode = overrideParams?.langCode ?? voiceLang;
    const nameToUse = overrideParams?.citizenName ?? citizenName;
    const mobileToUse = overrideParams?.citizenMobile ?? citizenMobile;
    const emailToUse = overrideParams?.citizenEmail ?? citizenEmail;
    const hideToUse = overrideParams?.hidePersonalDetails ?? hidePersonalDetails;

    if (!textToUse.trim() || textToUse.trim().length < 3) {
      setError('Please enter or speak a grievance description first.');
      return;
    }
    setError('');
    setSubmissionResult(null);
    setAnalyzing(true);
    try {
      const data = await api.analyzeIntake({
        complaint_text: textToUse,
        taluka: talukaToUse,
        locality: localityToUse,
        category_id: catToUse,
        channel: listening ? `Voice (${langCode})` : 'Conversational Text/Voice',
        view_mode: authUser?.is_officer ? 'officer' : 'public',
        citizen_name: nameToUse,
        citizen_mobile: mobileToUse,
        citizen_email: emailToUse,
        hide_personal_details: hideToUse,
      });
      setAnalysis(data);
      if (!talukaToUse && data.draft?.broad_location_taluka) {
        setTaluka(data.draft.broad_location_taluka);
      }
      if (!localityToUse && data.draft?.broad_location_locality && data.draft.broad_location_locality !== 'Unspecified Locality') {
        setLocality(data.draft.broad_location_locality);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleConfirmSubmit = async () => {
    if (!complaintText.trim() || analyzing || submitting) return;
    setError('');
    setSubmitting(true);
    try {
      const result = await api.submitGrievance({
        complaint_text: complaintText,
        taluka: taluka || '',
        locality: locality || '',
        category_id: categoryId || '',
        channel: `Multilingual Intake (${voiceLang})`,
        confirm_routine_auto_ack: confirmAutoAck,
        citizen_name: citizenName,
        citizen_mobile: citizenMobile,
        citizen_email: citizenEmail,
        hide_personal_details: hidePersonalDetails,
      });
      if (result?.grievance?.grievance_id && result?.tracking_token) {
        try {
          const prev = JSON.parse(sessionStorage.getItem('jansetu_tracking_tokens') || '{}');
          prev[result.grievance.grievance_id] = result.tracking_token;
          sessionStorage.setItem('jansetu_tracking_tokens', JSON.stringify(prev));
        } catch {
          // ignore storage error
        }
      }
      setSubmissionResult(result);
      setAnalysis(result.analysis);
      if (onSubmitted) onSubmitted(result);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const draft = analysis?.draft;
  const policy = analysis?.policy;
  const dup = analysis?.duplicate_check;
  const sla = analysis?.sla_forecast;

  return (
    <div>
      <div className="grid-2">
        {/* Left: Conversational & Voice Intake Box */}
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <Languages size={18} color="var(--accent-blue)" />
              {t('submitTitle')}
            </h3>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <select
                className="select"
                style={{ width: 'auto', padding: '5px 10px', fontSize: 12 }}
                value={voiceLang}
                onChange={(e) => {
                  const nextLang = e.target.value;
                  setVoiceLang(nextLang);
                  if (listening && recognitionRef.current) {
                    const activeRecognition = recognitionRef.current;
                    recognitionRef.current = null;
                    manualStopRef.current = true;
                    try {
                      activeRecognition.stop();
                    } catch {
                      // ignore stop errors
                    }
                    setListening(false);
                    setVoiceIsError(false);
                    setVoiceStatus(`Voice language changed to ${nextLang}. Click "Voice Input" to speak.`);
                  }
                }}
                aria-label="Voice recognition language"
              >
                <option value="mr-IN">मराठी (mr-IN)</option>
                <option value="hi-IN">हिन्दी (hi-IN)</option>
                <option value="en-IN">English (en-IN)</option>
              </select>
              <button
                type="button"
                className={`btn ${listening ? 'btn-mic-active' : ''}`}
                onClick={startVoiceCapture}
                title="Capture voice complaint via browser SpeechRecognition"
              >
                {listening ? (
                  <span key="mic-on" style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                    <MicOff size={15} />
                    <span>{t('listening')}</span>
                  </span>
                ) : (
                  <span key="mic-off" style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                    <Mic size={15} />
                    <span>{t('voiceInput')}</span>
                  </span>
                )}
              </button>
            </div>
          </div>

          {voiceStatus && (
            <div
              style={{
                fontSize: 12,
                color: voiceIsError ? 'var(--accent-red)' : 'var(--accent-cyan)',
                marginBottom: 10,
              }}
            >
              {voiceStatus}
            </div>
          )}

          <label style={{ display: 'block', fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 6 }}>
            {t('submitPrompt')}
          </label>
          <textarea
            className="textarea"
            rows={4}
            placeholder="e.g., Water pipe leaking near main road / आमच्या भागात पाणी येत नाही / सड़क पर गड्ढा है..."
            value={complaintText}
            onChange={(e) => {
              setComplaintText(e.target.value);
              setAnalysis(null);
              setSubmissionResult(null);
            }}
          />

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, marginTop: 12 }}>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
                {t('talukaLabel')}
              </label>
              <select
                className="select"
                value={taluka}
                onChange={(e) => {
                  setTaluka(e.target.value);
                  setLocality('');
                  setAnalysis(null);
                  setSubmissionResult(null);
                }}
              >
                <option value="">Auto-detect from text</option>
                {Object.keys(talukas).map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
                {t('localityLabel')}
              </label>
              <select
                className="select"
                value={locality}
                onChange={(e) => {
                  setLocality(e.target.value);
                  setAnalysis(null);
                  setSubmissionResult(null);
                }}
                disabled={!taluka}
              >
                <option value="">Auto-detect / Town</option>
                {availableLocalities.map((loc) => (
                  <option key={loc} value={loc}>
                    {loc}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
                {t('categoryLabel')}
              </label>
              <select
                className="select"
                value={categoryId}
                onChange={(e) => {
                  setCategoryId(e.target.value);
                  setAnalysis(null);
                  setSubmissionResult(null);
                }}
              >
                <option value="">AI Auto-Classify</option>
                {categories.map((c) => (
                  <option key={c.category_id} value={c.category_id}>
                    {c.category_id} — {c.subcategory} {c.sensitive ? '🔒' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, marginTop: 12 }}>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
                {t('nameLabel')}
              </label>
              <input
                className="input"
                placeholder="e.g., Rahul Sharma"
                value={citizenName}
                onChange={(e) => {
                  setCitizenName(e.target.value);
                  setAnalysis(null);
                  setSubmissionResult(null);
                }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
                {t('mobileLabel')}
              </label>
              <input
                className="input"
                placeholder="e.g., 9912345678"
                value={citizenMobile}
                onChange={(e) => {
                  setCitizenMobile(e.target.value);
                  setAnalysis(null);
                  setSubmissionResult(null);
                }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
                {t('emailLabel')}
              </label>
              <input
                className="input"
                type="email"
                placeholder="e.g., citizen@example.com"
                value={citizenEmail}
                onChange={(e) => {
                  setCitizenEmail(e.target.value);
                  setAnalysis(null);
                  setSubmissionResult(null);
                }}
              />
            </div>
          </div>

          <label
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              marginTop: 10,
              padding: '8px 10px',
              borderRadius: 8,
              background: 'var(--primary-soft)',
              border: '1px solid var(--border)',
              fontSize: 12,
              color: 'var(--text-muted)',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              style={{ marginTop: 2 }}
              checked={hidePersonalDetails}
              onChange={(e) => {
                setHidePersonalDetails(e.target.checked);
                setAnalysis(null);
                setSubmissionResult(null);
              }}
            />
            <span>
              <strong style={{ color: 'var(--text)' }}>{t('hideDetailsLabel')}</strong> {t('hideDetailsDesc')}
            </span>
          </label>

          {error && (
            <div className="alert-box alert-dup" style={{ marginTop: 12 }}>
              <strong>Error:</strong> {error}
            </div>
          )}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 14, alignItems: 'center' }}>
            <button type="button" className="btn btn-primary" onClick={() => runAnalyze()} disabled={analyzing || submitting}>
              <Bot size={16} />
              <span>{analyzing ? t('btnReviewing') : t('btnReview')}</span>
            </button>

            {analysis && (
              <button
                type="button"
                className="btn btn-success"
                onClick={handleConfirmSubmit}
                disabled={submitting || analyzing}
              >
                <Send size={15} />
                <span>{submitting ? t('btnSubmitting') : t('btnSubmit')}</span>
              </button>
            )}
          </div>

          {analysis && policy && !policy.sensitive && policy.auto_resolution_allowed && (
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                marginTop: 12,
                fontSize: 12.5,
                color: 'var(--text-muted)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={confirmAutoAck}
                onChange={(e) => setConfirmAutoAck(e.target.checked)}
              />
              Allow policy-compliant routine auto-acknowledgement & resolution confirmation (only if non-sensitive & high confidence)
            </label>
          )}

          {submissionResult && (
            <div className="alert-box alert-ok" style={{ marginTop: 16 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, marginBottom: 6 }}>
                <CheckCircle2 size={18} />
                Grievance Registered: <span className="mono">{submissionResult.grievance.grievance_id}</span>
              </div>
              <div style={{ fontSize: 12.5, lineHeight: 1.6 }}>
                <div>
                  <strong>Status:</strong> {submissionResult.grievance.status} |{' '}
                  <strong>Department:</strong> {submissionResult.grievance.department_name} |{' '}
                  <strong>Priority:</strong> {submissionResult.grievance.priority}
                </div>
                {submissionResult.work_order?.work_order_id && (
                  <div>
                    <strong>Reference Ticket:</strong>{' '}
                    <span className="mono">{submissionResult.work_order.work_order_id}</span>
                  </div>
                )}
                {submissionResult.tracking_token && (
                  <div style={{ marginTop: 4 }}>
                    <strong>Feedback Token:</strong>{' '}
                    <span className="mono" style={{ color: 'var(--accent-amber)', fontWeight: 700 }}>
                      {submissionResult.tracking_token}
                    </span>{' '}
                    <span style={{ color: 'var(--text-muted)' }}>(save this to submit feedback after resolution)</span>
                  </div>
                )}
                {submissionResult.citizen_notification && (
                  <div style={{ marginTop: 4, color: 'var(--accent-green)' }}>
                    <strong>Notification:</strong> {submissionResult.citizen_notification.channel} (
                    {submissionResult.citizen_notification.delivery_status})
                    {submissionResult.citizen_notification.recipient_email
                      ? ` → ${submissionResult.citizen_notification.recipient_email}`
                      : ''}
                    {submissionResult.citizen_notification.recipient_mobile
                      ? ` • ${submissionResult.citizen_notification.recipient_mobile}`
                      : ''}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right: Structured AI Officer Reasoning, Policy Gates, RAG & Trace */}
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">
              <Cpu size={18} color="var(--accent-blue)" />
              {t('assessmentTitle')}
            </h3>
            {analysis && (
              <span className="badge badge-cyan">Ready to Submit</span>
            )}
          </div>

          {!analysis ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 13.5, padding: '24px 6px', lineHeight: 1.6 }}>
              Enter your grievance on the left and click <strong>Review &amp; Classify</strong> to preview:
              <ul>
                <li>Detected language &amp; automatic privacy masking</li>
                <li>Recommended department &amp; category assignment</li>
                <li>Confidential handling protection for sensitive complaints</li>
                <li>Expected resolution timeline (SLA due date)</li>
              </ul>
            </div>
          ) : (
            <div>
              {policy.sensitive ? (
                <div className="alert-box alert-sensitive">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, marginBottom: 4 }}>
                    <ShieldAlert size={17} />
                    Confidential Officer Review
                  </div>
                  <div style={{ fontSize: 12.5 }}>
                    This grievance involves a sensitive category. Identity protection is active and it will be routed directly to an authorized officer in{' '}
                    <strong>{policy.responsible_department}</strong>.
                  </div>
                </div>
              ) : (
                <div className="alert-box alert-ok">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, marginBottom: 4 }}>
                    <FileCheck2 size={17} />
                    Department Routing Ready
                  </div>
                  <div style={{ fontSize: 12.5 }}>
                    Assigned to <strong>{policy.responsible_department}</strong> under standard redressal guidelines.
                  </div>
                </div>
              )}

              {dup.duplicate_detected && (
                <div className="alert-box alert-dup">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, marginBottom: 4 }}>
                    <GitBranch size={16} />
                    Related Active Grievances Nearby ({dup.cluster_size})
                  </div>
                  <div style={{ fontSize: 12, marginBottom: 6 }}>
                    Similar grievances were recently reported in this area. Your submission will still be registered with its own unique tracking ID.
                  </div>
                  {dup.related_cases.map((rc) => (
                    <div key={rc.grievance_id} style={{ fontSize: 12, marginTop: 4 }}>
                      <span className="mono" style={{ fontWeight: 700 }}>{rc.grievance_id}</span> ({rc.status},{' '}
                      {rc.locality}): {rc.complaint_snippet}
                    </div>
                  ))}
                </div>
              )}

              {/* Structured Draft Grid */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '1fr 1fr',
                  gap: 10,
                  padding: 12,
                  borderRadius: 10,
                  background: 'var(--bg-elev)',
                  border: '1px solid var(--border)',
                  marginBottom: 12,
                  fontSize: 12.5,
                }}
              >
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Detected Language:</span>{' '}
                  <strong>{draft.detected_language}</strong>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Confidence:</span>{' '}
                  <strong className="mono">{Math.round(draft.confidence * 100)}%</strong>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Category:</span>{' '}
                  <strong>
                    {draft.category_id} — {draft.category}
                  </strong>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Subcategory:</span>{' '}
                  <strong>{draft.subcategory}</strong>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Target Department:</span>{' '}
                  <strong>{policy.responsible_department}</strong>
                </div>
                <div>
                  <span style={{ color: 'var(--text-muted)' }}>Expected Resolution:</span>{' '}
                  <strong>
                    {policy.sla_days} days (Due {sla.due_date})
                  </strong>
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Summary:</span>{' '}
                  <span>{draft.structured_summary}</span>
                </div>
                {draft.pii_detected.length > 0 && (
                  <div style={{ gridColumn: '1 / -1', color: 'var(--accent-amber)' }}>
                    <strong>Protected Details Masked:</strong> {draft.pii_detected.join(', ')}
                  </div>
                )}
                {draft.clarification_prompt && (
                  <div style={{ gridColumn: '1 / -1', color: 'var(--accent-cyan)' }}>
                    <strong>Additional Details Requested:</strong> {draft.clarification_prompt}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

