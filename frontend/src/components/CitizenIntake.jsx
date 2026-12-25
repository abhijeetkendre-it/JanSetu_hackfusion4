import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  FileCheck2,
  GitBranch,
  Languages,
  Mic,
  MicOff,
  Pencil,
  PlusCircle,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { api } from '../api.js';
import { getTranslator } from '../translations.js';
import { LiveLocationPicker, formatCoords } from './LocationWidget.jsx';
import { PhotoAttachmentWidget } from './PhotoAttachmentWidget.jsx';

const DEVANAGARI_TALUKA_NAMES = [
  'अर्धापूर', 'हिमायतनगर', 'धर्माबाद', 'देगलूर', 'मुदखेड', 'बिलोली', 'हदगांव', 'हदगाव',
  'नायगांव', 'नायगाव', 'किनवट', 'कंधार', 'मुखेड', 'नांदेड', 'भोकर', 'माहूर', 'उमरी', 'लोहा',
];

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function textMentionsKnownLocation(text, talukasObj) {
  if (!text || !text.trim()) return false;
  const lower = text.toLowerCase();
  for (const [tal, locs] of Object.entries(talukasObj || {})) {
    if (new RegExp(`\\b${escapeRegex(tal.toLowerCase())}\\b`).test(lower)) return true;
    for (const loc of locs || []) {
      if (new RegExp(`\\b${escapeRegex(loc.toLowerCase())}\\b`).test(lower)) return true;
    }
  }
  return DEVANAGARI_TALUKA_NAMES.some((dev) => text.includes(dev));
}

export default function CitizenIntake({ authUser, prefs = {}, categories, talukas, onSubmitted, onOpenTrack }) {
  const t = getTranslator();
  const [complaintText, setComplaintText] = useState('');
  const [voiceLang, setVoiceLang] = useState(() => prefs.voiceLang || 'mr-IN');
  const [taluka, setTaluka] = useState(() => prefs.defaultTaluka || '');
  const [talukaManual, setTalukaManual] = useState(false);
  const [locality, setLocality] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [citizenName, setCitizenName] = useState('');
  const [citizenMobile, setCitizenMobile] = useState('');
  const [citizenEmail, setCitizenEmail] = useState('');
  const [hidePersonalDetails, setHidePersonalDetails] = useState(() => Boolean(prefs.defaultHideDetails));
  const [liveLocation, setLiveLocation] = useState(null);
  const [photoItems, setPhotoItems] = useState([]);
  const [uploadedPhotosCount, setUploadedPhotosCount] = useState(0);
  const [confirmAutoAck, setConfirmAutoAck] = useState(false);
  const [consentAccepted, setConsentAccepted] = useState(true);

  const [listening, setListening] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState('');
  const [voiceIsError, setVoiceIsError] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  const [analysis, setAnalysis] = useState(null);
  const [submissionResult, setSubmissionResult] = useState(null);
  const [currentStep, setCurrentStep] = useState(1);
  const [copiedKey, setCopiedKey] = useState('');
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
    if (!talukaManual) {
      setTaluka(prefs.defaultTaluka || '');
      setLocality('');
    }
    if (prefs.defaultHideDetails !== undefined) {
      setHidePersonalDetails(Boolean(prefs.defaultHideDetails));
    }
  }, [prefs.voiceLang, prefs.defaultTaluka, prefs.defaultHideDetails, talukaManual]);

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
        return 'Microphone permission denied. Allow microphone access in browser settings or type your grievance.';
      case 'audio-capture':
        return 'No working microphone found. Check your input device or type your grievance.';
      case 'network':
        return 'Browser speech service unreachable. Check your internet connection or type your grievance.';
      case 'no-speech':
        return 'No speech detected. Check that your microphone is unmuted and try again.';
      case 'language-not-supported':
        return `Voice language (${lang}) is not supported by this browser. Try Hindi (hi-IN) or English (en-IN).`;
      case 'aborted':
        return 'Voice capture was interrupted. Click Voice Input to try again.';
      default:
        return `Voice capture stopped (${errCode || 'unknown error'}). You can type or try again.`;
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
      setVoiceStatus('Microphone access requires HTTPS or localhost.');
      return;
    }
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setVoiceIsError(true);
      setVoiceStatus(
        'Voice input is unavailable in this browser. Please type your grievance in Marathi, Hindi, Hinglish, or English.'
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
        setVoiceStatus(`Listening (${activeLang})... speak clearly.`);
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
        setVoiceStatus(`Could not recognize speech in ${activeLang}. Try again or type your grievance.`);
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
        if (voiceErrorRef.current) return;
        if (gotTranscriptRef.current) {
          setVoiceIsError(false);
          setVoiceStatus('Voice transcript captured. Review your text below and continue.');
        } else if (manualStopRef.current) {
          setVoiceIsError(true);
          setVoiceStatus('Stopped before speech was transcribed. Try again or type below.');
        } else {
          setVoiceIsError(true);
          setVoiceStatus(`No speech transcribed (${activeLang}). Check your microphone or type below.`);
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

  const validateFields = (textToUse, nameToUse, mobileToUse, emailToUse) => {
    const errs = {};
    if (!textToUse.trim() || textToUse.trim().length < 3) {
      errs.complaintText = 'Describe your grievance (at least 3 characters).';
    }
    if (!nameToUse.trim() || nameToUse.trim().length < 2) {
      errs.citizenName = 'Enter your full name (at least 2 characters).';
    }
    const mobileDigits = mobileToUse.replace(/\D/g, '');
    if (mobileDigits.length < 10 || mobileDigits.length > 13) {
      errs.citizenMobile = 'Enter a valid 10-digit mobile number.';
    }
    if (emailToUse.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailToUse.trim())) {
      errs.citizenEmail = 'Enter a valid email address or leave this field blank.';
    }
    return errs;
  };

  const runAnalyze = async (overrideParams = null) => {
    const textToUse = overrideParams?.text ?? complaintText;
    const shouldAutoDetectFromText =
      overrideParams?.taluka === undefined &&
      !talukaManual &&
      textMentionsKnownLocation(textToUse, talukas);
    const talukaToUse = shouldAutoDetectFromText ? '' : (overrideParams?.taluka ?? taluka);
    const localityToUse = shouldAutoDetectFromText ? '' : (overrideParams?.locality ?? locality);
    const catToUse = overrideParams?.categoryId ?? categoryId;
    const langCode = overrideParams?.langCode ?? voiceLang;
    const nameToUse = overrideParams?.citizenName ?? citizenName;
    const mobileToUse = overrideParams?.citizenMobile ?? citizenMobile;
    const emailToUse = overrideParams?.citizenEmail ?? citizenEmail;
    const hideToUse = overrideParams?.hidePersonalDetails ?? hidePersonalDetails;

    const errs = validateFields(textToUse, nameToUse, mobileToUse, emailToUse);
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      setError('Please correct the highlighted fields below.');
      return;
    }

    setFieldErrors({});
    setError('');
    setSubmissionResult(null);
    setUploadedPhotosCount(0);
    setAnalyzing(true);
    try {
      const data = await api.analyzeIntake({
        complaint_text: textToUse,
        taluka: talukaToUse,
        locality: localityToUse,
        category_id: catToUse,
        channel: listening ? `Voice (${langCode})` : 'Web Form',
        view_mode: authUser?.is_officer ? 'officer' : 'public',
        citizen_name: nameToUse,
        citizen_mobile: mobileToUse,
        citizen_email: emailToUse,
        hide_personal_details: hideToUse,
        location_lat: liveLocation ? liveLocation.lat : null,
        location_lng: liveLocation ? liveLocation.lng : null,
        location_accuracy_m: liveLocation?.accuracy_m ?? null,
        location_label: liveLocation?.label || '',
        location_captured_at: liveLocation?.captured_at || '',
        location_source: liveLocation?.source || '',
      });
      setAnalysis(data);
      const detectedTaluka = data.draft?.broad_location_taluka;
      if (!talukaToUse && detectedTaluka && detectedTaluka !== 'Unspecified Taluka') {
        setTaluka(detectedTaluka);
      }
      const detectedLoc = data.draft?.broad_location_locality;
      if (!localityToUse && detectedLoc && detectedLoc !== 'Unspecified Locality') {
        setLocality(detectedLoc);
      }
      setCurrentStep(2);
    } catch (err) {
      setError(err.message);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleConfirmSubmit = async () => {
    if (!complaintText.trim() || analyzing || submitting) return;
    const errs = validateFields(complaintText, citizenName, citizenMobile, citizenEmail);
    if (!consentAccepted) {
      errs.consent = 'Please confirm consent to submit this grievance for departmental review.';
    }
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      setError(errs.consent || 'Please review your entered details before submitting.');
      return;
    }

    setFieldErrors({});
    setError('');
    setUploadedPhotosCount(0);
    setSubmitting(true);
    const shouldAutoDetectFromText = !talukaManual && textMentionsKnownLocation(complaintText, talukas);
    try {
      const result = await api.submitGrievance({
        complaint_text: complaintText,
        taluka: shouldAutoDetectFromText ? '' : (taluka || ''),
        locality: shouldAutoDetectFromText ? '' : (locality || ''),
        category_id: categoryId || '',
        channel: `Multilingual Intake (${voiceLang})`,
        confirm_routine_auto_ack: confirmAutoAck,
        citizen_name: citizenName,
        citizen_mobile: citizenMobile,
        citizen_email: citizenEmail,
        hide_personal_details: hidePersonalDetails,
        location_lat: liveLocation ? liveLocation.lat : null,
        location_lng: liveLocation ? liveLocation.lng : null,
        location_accuracy_m: liveLocation?.accuracy_m ?? null,
        location_label: liveLocation?.label || '',
        location_captured_at: liveLocation?.captured_at || '',
        location_source: liveLocation?.source || '',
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
      let uploadedCount = 0;
      if (photoItems.length > 0 && result?.grievance?.grievance_id) {
        const gid = result.grievance.grievance_id;
        const trk = result.tracking_token || '';
        for (const item of photoItems) {
          await api.uploadGrievanceAttachment(gid, item.file, item.capture_source, trk);
          uploadedCount += 1;
        }
        photoItems.forEach((it) => {
          if (it.previewUrl) URL.revokeObjectURL(it.previewUrl);
        });
        setPhotoItems([]);
      }
      setUploadedPhotosCount(uploadedCount);
      setSubmissionResult(result);
      setAnalysis(result.analysis);
      setCurrentStep(3);
      if (onSubmitted) onSubmitted(result);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartAnother = () => {
    setComplaintText('');
    setCategoryId('');
    if (!talukaManual) {
      setTaluka(prefs.defaultTaluka || '');
      setLocality('');
    }
    setLiveLocation(null);
    photoItems.forEach((it) => {
      if (it.previewUrl) URL.revokeObjectURL(it.previewUrl);
    });
    setPhotoItems([]);
    setUploadedPhotosCount(0);
    setConfirmAutoAck(false);
    setConsentAccepted(true);
    setAnalysis(null);
    setSubmissionResult(null);
    setError('');
    setFieldErrors({});
    setVoiceStatus('');
    setCurrentStep(1);
  };

  const draft = analysis?.draft;
  const policy = analysis?.policy;
  const dup = analysis?.duplicate_check;
  const sla = analysis?.sla_forecast;

  const copyText = async (key, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div>
      {/* 3-Step Intake Stepper */}
      <div className="stepper stepper-3" aria-label="Grievance Submission Steps">
        <div
          className={`stepper-step ${currentStep > 1 ? 'done' : 'active'}`}
          onClick={currentStep === 2 ? () => { setError(''); setCurrentStep(1); } : undefined}
          style={currentStep === 2 ? { cursor: 'pointer' } : undefined}
        >
          <span className="stepper-dot">{currentStep > 1 ? <Check size={12} /> : '1'}</span>
          <span className="stepper-step-label">Describe</span>
        </div>
        <div className={`stepper-step ${currentStep > 2 ? 'done' : currentStep === 2 ? 'active' : ''}`}>
          <span className="stepper-dot">{currentStep > 2 ? <Check size={12} /> : '2'}</span>
          <span className="stepper-step-label">Review</span>
        </div>
        <div className={`stepper-step ${currentStep === 3 ? 'done' : ''}`}>
          <span className="stepper-dot">{currentStep === 3 ? <Check size={12} /> : '3'}</span>
          <span className="stepper-step-label">Reference ID</span>
        </div>
      </div>

      {/* Step 1: Describe & Contact */}
      {currentStep === 1 && (
        <div className="card" style={{ maxWidth: 800, margin: '0 auto' }}>
          <div className="card-header">
            <div>
              <h1 className="page-h1" style={{ fontSize: '1.35rem', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Languages size={19} color="var(--accent-blue)" />
                <span>{t('submitTitle')}</span>
              </h1>
              <p className="card-subtitle">
                Write or speak in Marathi, Hindi, Hinglish, or English. Fields marked with * are required.
              </p>
            </div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <select
                className="select"
                style={{ width: 'auto', minHeight: 36, padding: '6px 10px', fontSize: 12.5 }}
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
                      // ignore
                    }
                    setListening(false);
                    setVoiceIsError(false);
                    setVoiceStatus(`Voice language changed to ${nextLang}. Click "Voice Input" to speak.`);
                  }
                }}
                aria-label="Voice recognition language"
              >
                <option value="mr-IN">Marathi (mr-IN)</option>
                <option value="hi-IN">Hindi (hi-IN)</option>
                <option value="en-IN">English (en-IN)</option>
              </select>
              <button
                type="button"
                className={`btn ${listening ? 'btn-mic-active' : ''}`}
                onClick={startVoiceCapture}
              >
                {listening ? (
                  <>
                    <MicOff size={15} />
                    <span>{t('listening')}</span>
                  </>
                ) : (
                  <>
                    <Mic size={15} />
                    <span>{t('voiceInput')}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {voiceStatus && (
            <div
              role="status"
              aria-live="polite"
              style={{
                fontSize: 12.5,
                color: voiceIsError ? 'var(--accent-red)' : 'var(--accent-cyan)',
                marginBottom: 10,
              }}
            >
              {voiceStatus}
            </div>
          )}

          <div>
            <label htmlFor="intake-complaint-text" className="field-label">
              {t('submitPrompt')}
            </label>
            <textarea
              id="intake-complaint-text"
              name="complaint_text"
              className={`textarea ${fieldErrors.complaintText ? 'input-error' : ''}`}
              rows={4}
              placeholder="Describe what happened, where it occurred, and since when (for example: water pipeline leak near main road)."
              value={complaintText}
              aria-required="true"
              aria-invalid={Boolean(fieldErrors.complaintText)}
              aria-describedby={fieldErrors.complaintText ? 'err-complaint-text' : 'hint-complaint-text'}
              onChange={(e) => {
                setComplaintText(e.target.value);
                setAnalysis(null);
                setSubmissionResult(null);
                if (fieldErrors.complaintText) setFieldErrors((p) => ({ ...p, complaintText: '' }));
              }}
            />
            <div id="hint-complaint-text" className="field-hint">
              Include landmark or ward details if known so the grievance reaches the right team quickly.
            </div>
            {fieldErrors.complaintText && (
              <div id="err-complaint-text" className="field-error-text">{fieldErrors.complaintText}</div>
            )}
          </div>

          <div className="grid-3" style={{ marginTop: 14 }}>
            <div>
              <label htmlFor="intake-taluka" className="field-label" style={{ fontSize: 12 }}>
                {t('talukaLabel')}
              </label>
              <select
                id="intake-taluka"
                name="taluka"
                className="select"
                value={taluka}
                onChange={(e) => {
                  const val = e.target.value;
                  setTalukaManual(Boolean(val));
                  setTaluka(val);
                  setLocality('');
                  setAnalysis(null);
                  setSubmissionResult(null);
                }}
              >
                <option value="">Auto-detect from text</option>
                {Object.keys(talukas).map((tal) => (
                  <option key={tal} value={tal}>
                    {tal}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="intake-locality" className="field-label" style={{ fontSize: 12 }}>
                {t('localityLabel')}
              </label>
              <select
                id="intake-locality"
                name="locality"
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
              <label htmlFor="intake-category" className="field-label" style={{ fontSize: 12 }}>
                {t('categoryLabel')}
              </label>
              <select
                id="intake-category"
                name="category_id"
                className="select"
                value={categoryId}
                onChange={(e) => {
                  setCategoryId(e.target.value);
                  setAnalysis(null);
                  setSubmissionResult(null);
                }}
              >
                <option value="">Auto-select category</option>
                {categories.map((c) => (
                  <option key={c.category_id} value={c.category_id}>
                    {c.category_id} — {c.subcategory} {c.sensitive ? '[Confidential]' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <LiveLocationPicker
            value={liveLocation}
            onChange={(nextLoc) => {
              setLiveLocation(nextLoc);
              setAnalysis(null);
              setSubmissionResult(null);
            }}
            disabled={submitting}
          />

          <PhotoAttachmentWidget
            items={photoItems}
            onChange={(nextPhotos) => {
              setPhotoItems(nextPhotos);
              setSubmissionResult(null);
            }}
            disabled={submitting}
          />

          <div className="surface-box" style={{ marginTop: 14 }}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4 }}>
              Contact Details
            </div>
            <p style={{ margin: '0 0 10px', fontSize: 12, color: 'var(--text-muted)' }}>
              Your name and mobile number are requested so the assigned department can verify your report and send status updates. You can hide these details from general officer views below.
            </p>
            <div className="grid-3">
              <div>
                <label htmlFor="intake-citizen-name" className="field-label" style={{ fontSize: 12 }}>
                  {t('nameLabel')}
                </label>
                <input
                  id="intake-citizen-name"
                  name="citizen_name"
                  autoComplete="name"
                  className={`input ${fieldErrors.citizenName ? 'input-error' : ''}`}
                  placeholder="Enter your full name"
                  required
                  aria-required="true"
                  aria-invalid={Boolean(fieldErrors.citizenName)}
                  aria-describedby={fieldErrors.citizenName ? 'err-citizen-name' : undefined}
                  value={citizenName}
                  onChange={(e) => {
                    setCitizenName(e.target.value);
                    setAnalysis(null);
                    setSubmissionResult(null);
                    if (fieldErrors.citizenName) setFieldErrors((p) => ({ ...p, citizenName: '' }));
                  }}
                />
                {fieldErrors.citizenName && (
                  <div id="err-citizen-name" className="field-error-text">{fieldErrors.citizenName}</div>
                )}
              </div>
              <div>
                <label htmlFor="intake-citizen-mobile" className="field-label" style={{ fontSize: 12 }}>
                  {t('mobileLabel')}
                </label>
                <input
                  id="intake-citizen-mobile"
                  name="citizen_mobile"
                  autoComplete="tel"
                  type="tel"
                  inputMode="tel"
                  className={`input ${fieldErrors.citizenMobile ? 'input-error' : ''}`}
                  placeholder="10-digit mobile number"
                  required
                  aria-required="true"
                  aria-invalid={Boolean(fieldErrors.citizenMobile)}
                  aria-describedby={fieldErrors.citizenMobile ? 'err-citizen-mobile' : undefined}
                  value={citizenMobile}
                  onChange={(e) => {
                    setCitizenMobile(e.target.value);
                    setAnalysis(null);
                    setSubmissionResult(null);
                    if (fieldErrors.citizenMobile) setFieldErrors((p) => ({ ...p, citizenMobile: '' }));
                  }}
                />
                {fieldErrors.citizenMobile && (
                  <div id="err-citizen-mobile" className="field-error-text">{fieldErrors.citizenMobile}</div>
                )}
              </div>
              <div>
                <label htmlFor="intake-citizen-email" className="field-label" style={{ fontSize: 12 }}>
                  {t('emailLabel')}
                </label>
                <input
                  id="intake-citizen-email"
                  name="citizen_email"
                  autoComplete="email"
                  className={`input ${fieldErrors.citizenEmail ? 'input-error' : ''}`}
                  type="email"
                  placeholder="For status emails (optional)"
                  aria-invalid={Boolean(fieldErrors.citizenEmail)}
                  aria-describedby={fieldErrors.citizenEmail ? 'err-citizen-email' : undefined}
                  value={citizenEmail}
                  onChange={(e) => {
                    setCitizenEmail(e.target.value);
                    setAnalysis(null);
                    setSubmissionResult(null);
                    if (fieldErrors.citizenEmail) setFieldErrors((p) => ({ ...p, citizenEmail: '' }));
                  }}
                />
                {fieldErrors.citizenEmail && (
                  <div id="err-citizen-email" className="field-error-text">{fieldErrors.citizenEmail}</div>
                )}
              </div>
            </div>

            <label
              htmlFor="intake-hide-details"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
                marginTop: 12,
                padding: '9px 10px',
                borderRadius: 8,
                background: 'var(--bg-card)',
                border: '1px solid var(--border)',
                fontSize: 12,
                color: 'var(--text-muted)',
                cursor: 'pointer',
              }}
            >
              <input
                id="intake-hide-details"
                name="hide_personal_details"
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
          </div>

          {error && (
            <div className="alert-box alert-error" role="alert" aria-live="polite" style={{ marginTop: 12 }}>
              <AlertCircle size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              {error}
            </div>
          )}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 14, alignItems: 'center' }}>
            <button type="button" className="btn btn-primary" onClick={() => runAnalyze()} disabled={analyzing || submitting}>
              <span>{analyzing ? t('btnReviewing') : t('btnReview')}</span>
              <ArrowRight size={15} />
            </button>
          </div>
        </div>
      )}

      {/* Step 2: Review & Consent */}
      {currentStep === 2 && analysis && (
        <div className="card" style={{ maxWidth: 800, margin: '0 auto' }}>
          <div className="card-header">
            <div>
              <h1 className="page-h1" style={{ fontSize: '1.35rem' }}>
                {t('assessmentTitle')}
              </h1>
              <p className="card-subtitle">
                Verify the detected department, category, and expected response timeline before submitting.
              </p>
            </div>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setError('');
                setCurrentStep(1);
              }}
              disabled={submitting}
            >
              <Pencil size={14} />
              <span>Edit Details</span>
            </button>
          </div>

          {policy.sensitive ? (
            <div className="alert-box alert-sensitive">
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, marginBottom: 4 }}>
                <ShieldAlert size={17} />
                <span>Confidential Officer Review</span>
              </div>
              <div style={{ fontSize: 12.5 }}>
                This grievance falls under a sensitive category. Identity protection is active and it will be routed directly to an authorized officer in{' '}
                <strong>{policy.responsible_department}</strong>.
              </div>
            </div>
          ) : (
            <div className="alert-box alert-ok">
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 700, marginBottom: 4 }}>
                <FileCheck2 size={17} />
                <span>Department Routing Ready</span>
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
                <span>Related Active Grievances Nearby ({dup.cluster_size})</span>
              </div>
              <div style={{ fontSize: 12, marginBottom: 6 }}>
                Similar grievances were recently reported in this area. Submitting will still register your own Reference ID.
              </div>
              {dup.related_cases.map((rc) => (
                <div key={rc.grievance_id} style={{ fontSize: 12, marginTop: 4 }}>
                  <span className="mono" style={{ fontWeight: 700 }}>{rc.grievance_id}</span> ({rc.status},{' '}
                  {rc.locality}): {rc.complaint_snippet}
                </div>
              ))}
            </div>
          )}

          <div className="kv-grid" style={{ marginBottom: 14 }}>
            <div className="kv-item">
              <span className="kv-label">Detected Language</span>
              <span className="kv-value"><strong>{draft.detected_language}</strong></span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Routing Confidence</span>
              <span className="kv-value mono"><strong>{Math.round(draft.confidence * 100)}%</strong></span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Category</span>
              <span className="kv-value"><strong>{draft.category_id} — {draft.category}</strong></span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Subcategory</span>
              <span className="kv-value"><strong>{draft.subcategory}</strong></span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Assigned Department</span>
              <span className="kv-value"><strong>{policy.responsible_department}</strong></span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Expected Response Window</span>
              <span className="kv-value">
                <strong>{policy.sla_days} days</strong> (Due <span className="mono">{sla.due_date}</span>)
              </span>
            </div>
            <div className="kv-item" style={{ gridColumn: '1 / -1' }}>
              <span className="kv-label">Summary</span>
              <span className="kv-value">{draft.structured_summary}</span>
            </div>
            {analysis?.live_location?.has_exact_location && (
              <div className="kv-item" style={{ gridColumn: '1 / -1', color: 'var(--accent-cyan)' }}>
                <span className="kv-label">Exact Location Attached</span>
                <span className="kv-value">
                  <span className="mono">
                    {formatCoords(analysis.live_location.location_lat, analysis.live_location.location_lng)}
                  </span>
                  {analysis.live_location.location_accuracy_m !== null &&
                    analysis.live_location.location_accuracy_m !== undefined &&
                    ` (±${Math.round(analysis.live_location.location_accuracy_m)} m)`}
                  {analysis.live_location.location_label ? ` — ${analysis.live_location.location_label}` : ''}
                </span>
              </div>
            )}
            {photoItems.length > 0 && (
              <div className="kv-item" style={{ gridColumn: '1 / -1', color: 'var(--accent-blue)' }}>
                <span className="kv-label">Evidence Photos Ready</span>
                <span className="kv-value">
                  {photoItems.length} photo{photoItems.length === 1 ? '' : 's'} will be uploaded on submission.
                </span>
              </div>
            )}
            {draft.pii_detected.length > 0 && (
              <div className="kv-item" style={{ gridColumn: '1 / -1', color: 'var(--accent-amber)' }}>
                <span className="kv-label">Protected Details Masked</span>
                <span className="kv-value">{draft.pii_detected.join(', ')}</span>
              </div>
            )}
            {draft.clarification_prompt && (
              <div className="kv-item" style={{ gridColumn: '1 / -1', color: 'var(--accent-cyan)' }}>
                <span className="kv-label">Optional Clarification</span>
                <span className="kv-value">{draft.clarification_prompt}</span>
              </div>
            )}
          </div>

          {!policy.sensitive && policy.auto_resolution_allowed && (
            <label
              htmlFor="intake-confirm-auto-ack"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
                marginBottom: 10,
                fontSize: 12.5,
                color: 'var(--text-muted)',
                cursor: 'pointer',
              }}
            >
              <input
                id="intake-confirm-auto-ack"
                name="confirm_routine_auto_ack"
                type="checkbox"
                style={{ marginTop: 2 }}
                checked={confirmAutoAck}
                onChange={(e) => setConfirmAutoAck(e.target.checked)}
              />
              <span>
                Allow routine acknowledgement if eligible under department policy (non-sensitive grievances only).
              </span>
            </label>
          )}

          <label
            htmlFor="intake-consent-checkbox"
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 8,
              padding: '10px 12px',
              borderRadius: 8,
              background: 'var(--bg-elev)',
              border: `1px solid ${fieldErrors.consent ? 'var(--red)' : 'var(--border)'}`,
              marginBottom: 14,
              fontSize: 12.5,
              color: 'var(--text-muted)',
              cursor: 'pointer',
            }}
          >
            <input
              id="intake-consent-checkbox"
              name="consent_accepted"
              type="checkbox"
              style={{ marginTop: 2 }}
              checked={consentAccepted}
              onChange={(e) => {
                setConsentAccepted(e.target.checked);
                if (fieldErrors.consent) setFieldErrors((p) => ({ ...p, consent: '' }));
              }}
            />
            <span>
              <strong style={{ color: 'var(--text)' }}>Submission Consent:</strong> I confirm the information provided is accurate to the best of my knowledge and consent to sharing it with the assigned department for grievance redressal.
            </span>
          </label>

          {error && (
            <div className="alert-box alert-error" role="alert" aria-live="polite" style={{ marginBottom: 14 }}>
              <AlertCircle size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              {error}
            </div>
          )}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setError('');
                setCurrentStep(1);
              }}
              disabled={submitting}
            >
              <Pencil size={14} />
              <span>Edit Details</span>
            </button>
            <button
              type="button"
              className="btn btn-success"
              onClick={handleConfirmSubmit}
              disabled={submitting || analyzing}
            >
              <Send size={15} />
              <span>{submitting ? t('btnSubmitting') : t('btnSubmit')}</span>
            </button>
          </div>
        </div>
      )}

      {/* Step 3: Registered Receipt */}
      {currentStep === 3 && submissionResult && (
        <div className="card" style={{ maxWidth: 800, margin: '0 auto' }} role="region" aria-live="polite">
          <div className="card-header">
            <div>
              <span className="badge badge-green" style={{ marginBottom: 8 }}>
                <CheckCircle2 size={12} />
                <span>Grievance Submitted</span>
              </span>
              <h1 className="page-h1" style={{ fontSize: '1.35rem' }}>
                Reference ID: <span className="mono">{submissionResult.grievance.grievance_id}</span>
              </h1>
              <p className="card-subtitle">
                Save your Reference ID to track status updates anytime.
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn"
                onClick={() => copyText('gid', submissionResult.grievance.grievance_id)}
              >
                {copiedKey === 'gid' ? <Check size={14} /> : <Copy size={14} />}
                <span>{copiedKey === 'gid' ? 'Copied ID' : 'Copy Reference ID'}</span>
              </button>
              {onOpenTrack && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => onOpenTrack(submissionResult.grievance.grievance_id)}
                >
                  <span>Track This Grievance</span>
                  <ArrowRight size={14} />
                </button>
              )}
            </div>
          </div>

          <div className="kv-grid" style={{ marginBottom: 14 }}>
            <div className="kv-item">
              <span className="kv-label">Current Status</span>
              <span className="kv-value"><strong>{submissionResult.grievance.status}</strong></span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Assigned Department</span>
              <span className="kv-value"><strong>{submissionResult.grievance.department_name}</strong></span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Priority</span>
              <span className="kv-value">{submissionResult.grievance.priority}</span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Expected Response</span>
              <span className="kv-value">
                Target within <strong>{submissionResult.grievance.sla_days || analysis?.policy?.sla_days || '—'} days</strong>
                {analysis?.sla_forecast?.due_date ? ` (by ${analysis.sla_forecast.due_date})` : ''}
              </span>
            </div>
          </div>

          <div className="alert-box alert-ok" style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 13, lineHeight: 1.6 }}>
              <div>
                <strong>Next Step:</strong> Your grievance is queued for review by {submissionResult.grievance.department_name}. Use your Reference ID on the Track Grievance page to follow status changes.
              </div>
              {submissionResult.tracking_token && (
                <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span>
                    <strong>Feedback Receipt Token:</strong>{' '}
                    <span className="mono" style={{ fontWeight: 700 }}>
                      {submissionResult.tracking_token}
                    </span>{' '}
                    <span style={{ color: 'var(--text-muted)' }}>(needed to submit feedback after resolution)</span>
                  </span>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '3px 8px', fontSize: 11.5 }}
                    onClick={() => copyText('tok', submissionResult.tracking_token)}
                  >
                    {copiedKey === 'tok' ? <Check size={12} /> : <Copy size={12} />}
                    <span>{copiedKey === 'tok' ? 'Copied' : 'Copy Token'}</span>
                  </button>
                </div>
              )}
              {submissionResult.grievance?.has_exact_location && (
                <div style={{ marginTop: 4 }}>
                  <strong>Exact Location:</strong> Coordinates attached for the assigned officer.
                </div>
              )}
              {uploadedPhotosCount > 0 && (
                <div style={{ marginTop: 4 }}>
                  <strong>Evidence Photos:</strong> {uploadedPhotosCount} photo{uploadedPhotosCount === 1 ? '' : 's'} saved (EXIF stripped).
                </div>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="btn" onClick={handleStartAnother}>
              <PlusCircle size={15} />
              <span>Submit Another Grievance</span>
            </button>
            {onOpenTrack && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onOpenTrack(submissionResult.grievance.grievance_id)}
              >
                <span>View Status &amp; Timeline</span>
                <ArrowRight size={15} />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
