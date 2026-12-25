import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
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

  const [listening, setListening] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState('');
  const [voiceIsError, setVoiceIsError] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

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

    if (!textToUse.trim() || textToUse.trim().length < 3) {
      setError('Please enter or speak a grievance description first.');
      return;
    }
    if (!nameToUse.trim() || nameToUse.trim().length < 2) {
      setError('Please enter your full name (at least 2 characters).');
      return;
    }
    const mobileDigits = mobileToUse.replace(/\D/g, '');
    if (mobileDigits.length < 10) {
      setError('Please enter a valid 10-digit mobile number.');
      return;
    }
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
        channel: listening ? `Voice (${langCode})` : 'Conversational Text/Voice',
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
    if (!citizenName.trim() || citizenName.trim().length < 2) {
      setError('Please enter your full name (at least 2 characters).');
      return;
    }
    if (citizenMobile.replace(/\D/g, '').length < 10) {
      setError('Please enter a valid 10-digit mobile number.');
      return;
    }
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
    setAnalysis(null);
    setSubmissionResult(null);
    setError('');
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
      {/* 3-Step Civic Intake Progress (Single Line on All Devices) */}
      <div className="stepper stepper-3" aria-label="Grievance Submission Steps">
        <div
          className={`stepper-step ${currentStep > 1 ? 'done' : 'active'}`}
          onClick={currentStep === 2 ? () => { setError(''); setCurrentStep(1); } : undefined}
          style={currentStep === 2 ? { cursor: 'pointer' } : undefined}
          title={currentStep === 2 ? 'Go back to edit grievance details' : undefined}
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
          <span className="stepper-step-label">Submit</span>
        </div>
      </div>

      {/* Step 1: Describe & Attach Evidence */}
      {currentStep === 1 && (
        <div className="card" style={{ maxWidth: 780, margin: '0 auto' }}>
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <Languages size={18} color="var(--accent-blue)" />
                {t('submitTitle')}
              </h3>
              <div className="card-subtitle">
                Speak or type in Marathi, Hindi, Hinglish, or English. AI detects department, locality, and SLA automatically.
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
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

          <label htmlFor="intake-complaint-text" style={{ display: 'block', fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 6 }}>
            {t('submitPrompt')}
          </label>
          <textarea
            id="intake-complaint-text"
            name="complaint_text"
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

          <div className="grid-3" style={{ marginTop: 12 }}>
            <div>
              <label htmlFor="intake-taluka" style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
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
                {Object.keys(talukas).map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="intake-locality" style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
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
              <label htmlFor="intake-category" style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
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
                <option value="">AI Auto-Classify</option>
                {categories.map((c) => (
                  <option key={c.category_id} value={c.category_id}>
                    {c.category_id} — {c.subcategory} {c.sensitive ? '🔒' : ''}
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

          <div className="grid-3" style={{ marginTop: 12 }}>
            <div>
              <label htmlFor="intake-citizen-name" style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
                {t('nameLabel')}
              </label>
              <input
                id="intake-citizen-name"
                name="citizen_name"
                autoComplete="name"
                className="input"
                placeholder="e.g., Rahul Sharma"
                required
                aria-required="true"
                value={citizenName}
                onChange={(e) => {
                  setCitizenName(e.target.value);
                  setAnalysis(null);
                  setSubmissionResult(null);
                }}
              />
            </div>
            <div>
              <label htmlFor="intake-citizen-mobile" style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
                {t('mobileLabel')}
              </label>
              <input
                id="intake-citizen-mobile"
                name="citizen_mobile"
                autoComplete="tel"
                type="tel"
                className="input"
                placeholder="e.g., 9912345678"
                required
                aria-required="true"
                value={citizenMobile}
                onChange={(e) => {
                  setCitizenMobile(e.target.value);
                  setAnalysis(null);
                  setSubmissionResult(null);
                }}
              />
            </div>
            <div>
              <label htmlFor="intake-citizen-email" style={{ display: 'block', fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4 }}>
                {t('emailLabel')}
              </label>
              <input
                id="intake-citizen-email"
                name="citizen_email"
                autoComplete="email"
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
            htmlFor="intake-hide-details"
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
          </div>
        </div>
      )}

      {/* Step 2: Review AI Classification & Edit / Submit */}
      {currentStep === 2 && analysis && (
        <div className="card" style={{ maxWidth: 780, margin: '0 auto' }}>
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <Cpu size={18} color="var(--accent-blue)" />
                {t('assessmentTitle')}
              </h3>
              <div className="card-subtitle">
                Verify the detected department, category, and SLA timeline before submitting.
              </div>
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
              <span>Edit</span>
            </button>
          </div>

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
          <div className="kv-grid" style={{ marginBottom: 14 }}>
            <div className="kv-item">
              <span className="kv-label">Detected Language</span>
              <span className="kv-value"><strong>{draft.detected_language}</strong></span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Classification Confidence</span>
              <span className="kv-value" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <strong className="mono">{Math.round(draft.confidence * 100)}%</strong>
                <span className="bar-track" style={{ maxWidth: 90 }}>
                  <span className="bar-fill" style={{ width: `${Math.round(draft.confidence * 100)}%`, background: 'var(--primary)' }} />
                </span>
              </span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Category</span>
              <span className="kv-value">
                <strong>{draft.category_id} — {draft.category}</strong>
              </span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Subcategory</span>
              <span className="kv-value"><strong>{draft.subcategory}</strong></span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Target Department</span>
              <span className="kv-value"><strong>{policy.responsible_department}</strong></span>
            </div>
            <div className="kv-item">
              <span className="kv-label">Expected Resolution</span>
              <span className="kv-value">
                <strong>{policy.sla_days} days</strong> (Due <span className="mono">{sla.due_date}</span>)
              </span>
            </div>
            <div className="kv-item" style={{ gridColumn: '1 / -1' }}>
              <span className="kv-label">Structured Summary</span>
              <span className="kv-value">{draft.structured_summary}</span>
            </div>
            {analysis?.live_location?.has_exact_location && (
              <div className="kv-item" style={{ gridColumn: '1 / -1', color: 'var(--accent-cyan)' }}>
                <span className="kv-label">Exact Location Shared</span>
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
                  {photoItems.length} photo{photoItems.length === 1 ? '' : 's'} will be attached upon submission.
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
                <span className="kv-label">Additional Details Requested</span>
                <span className="kv-value">{draft.clarification_prompt}</span>
              </div>
            )}
          </div>

          {!policy.sensitive && policy.auto_resolution_allowed && (
            <label
              htmlFor="intake-confirm-auto-ack"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                marginBottom: 14,
                fontSize: 12.5,
                color: 'var(--text-muted)',
                cursor: 'pointer',
              }}
            >
              <input
                id="intake-confirm-auto-ack"
                name="confirm_routine_auto_ack"
                type="checkbox"
                checked={confirmAutoAck}
                onChange={(e) => setConfirmAutoAck(e.target.checked)}
              />
              Allow policy-compliant routine auto-acknowledgement &amp; resolution confirmation (only if non-sensitive &amp; high confidence)
            </label>
          )}

          {error && (
            <div className="alert-box alert-dup" style={{ marginBottom: 14 }}>
              <strong>Error:</strong> {error}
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
        <div className="card" style={{ maxWidth: 780, margin: '0 auto' }}>
          <div className="card-header">
            <div>
              <h3 className="card-title">
                <CheckCircle2 size={19} color="var(--accent-green)" />
                Grievance Registered: <span className="mono">{submissionResult.grievance.grievance_id}</span>
              </h3>
              <div className="card-subtitle">
                Your grievance has been logged and routed. Save your Grievance ID and Feedback Token below.
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn"
                style={{ padding: '6px 11px', fontSize: 12 }}
                onClick={() => copyText('gid', submissionResult.grievance.grievance_id)}
              >
                {copiedKey === 'gid' ? <Check size={13} /> : <Copy size={13} />}
                <span>{copiedKey === 'gid' ? 'Copied ID' : 'Copy ID'}</span>
              </button>
              {onOpenTrack && (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ padding: '6px 12px', fontSize: 12 }}
                  onClick={() => onOpenTrack(submissionResult.grievance.grievance_id)}
                >
                  <span>Track Status</span>
                  <ArrowRight size={13} />
                </button>
              )}
            </div>
          </div>

          <div className="alert-box alert-ok" style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 13, lineHeight: 1.65 }}>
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
                <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span>
                    <strong>Feedback Token:</strong>{' '}
                    <span className="mono" style={{ color: 'var(--accent-amber)', fontWeight: 700 }}>
                      {submissionResult.tracking_token}
                    </span>{' '}
                    <span style={{ color: 'var(--text-muted)' }}>(save this to submit feedback after resolution)</span>
                  </span>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: '2px 7px', fontSize: 11 }}
                    onClick={() => copyText('tok', submissionResult.tracking_token)}
                  >
                    {copiedKey === 'tok' ? <Check size={11} /> : <Copy size={11} />}
                    <span>{copiedKey === 'tok' ? 'Copied' : 'Copy Token'}</span>
                  </button>
                </div>
              )}
              {submissionResult.grievance?.has_exact_location && (
                <div style={{ marginTop: 4, color: 'var(--accent-cyan)' }}>
                  <strong>Exact Location:</strong> Live coordinates attached and shared securely with the assigned officer.
                </div>
              )}
              {uploadedPhotosCount > 0 && (
                <div style={{ marginTop: 4, color: 'var(--accent-blue)' }}>
                  <strong>Evidence Photos:</strong> {uploadedPhotosCount} photo{uploadedPhotosCount === 1 ? '' : 's'} saved (EXIF stripped, SHA-256 verified).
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

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="btn" onClick={handleStartAnother}>
              <PlusCircle size={15} />
              <span>Submit Another Grievance</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

