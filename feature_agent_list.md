# HackFusion 4.0 — In-Depth Feature List & 6-Agent Responsibility Matrix

> **Scope & Grounding Note:** Because the separate Problem Statement (PS) PDF is not in the workspace, this list synthesizes every functional, safety, API, observability, and UI requirement from [`HackFusion_Dataset_Guide.pdf`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/datasets/HackFusion_Dataset_Guide.pdf), [`README_dataset_notes.txt`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/datasets/README_dataset_notes.txt), [`datasets_full_details.txt`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/datasets_full_details.txt), and the **verified codebase** in `backend/` and `frontend/`.
>
> **Audit Summary (50 Checklist Items):** **34 Done** *(1 config-dependent for public URL)* · **10 Partial** · **6 Missing**

---

## 1. Master Feature Checklist (Marked by Agent)

| # | Feature / Requirement | Assigned Agent | Implementation / Endpoint | Status |
|---|---|---|---|---|
| 1 | Multilingual text & voice intake (`mr-IN` / Romanized, `hi-IN` / Hinglish, `en-IN`) | **Agent 1: Intake & Structuring** | `nlp_engine.py`, `CitizenIntake.jsx`, `POST /api/agent/intake` | **Done** *(browser Web Speech + lexicon/semantic NLP)* |
| 2 | Entity extraction (16 talukas, 51 localities) & category classification (`C001`–`C030`) | **Agent 1: Intake & Structuring** | `MultilingualNLPEngine.classify()` + 192-D semantic fallback (`agent_orchestrator.py`) | **Done** |
| 3 | Urgency detection, missing-detail clarification prompts, & citizen pre-submit confirmation | **Agent 1: Intake & Structuring** | `POST /api/agent/intake` → Step 2 Review → `POST /api/grievances` | **Done** |
| 4 | PII detection & masking (phone, 12-digit ID, PAN, email, names) prior to storage/display | **Agent 1: Intake & Structuring** | `nlp_engine.py` (`detect_and_mask_pii`) + `grievance_pii_vault` | **Done** |
| 5 | **Sentiment analysis** output displayed in Officer Console | **Agent 1: Intake & Structuring** | Required by Guide Sec. 8 | **Missing** |
| 6 | **Image assessment** (advisory AI analysis on uploaded photos) | **Agent 1: Intake & Structuring** | Mentioned in Guide Sec. 5 (photo storage exists; AI image check absent) | **Missing** |
| 7 | Index 800 historical cases + live cases in vector memory | **Agent 2: RAG & Duplicate** | `VectorRAGEngine` (`rag_engine.py`) + MySQL `grievance_vectors` | **Done** *(192-D dense semantic vectors)* |
| 8 | Top-$k$ historical precedent retrieval strictly as **supporting evidence** | **Agent 2: RAG & Duplicate** | `search_precedents_with_synthesis()`, `POST /api/rag/search` | **Done** |
| 9 | Multi-factor clustering: semantic embeddings + geographic location + time windows | **Agent 2: RAG & Duplicate** | `detect_duplicates()` (192-D cosine + taluka/locality + 45d cutoff, score $\ge 0.50$) | **Partial** *(single-category filter, string location & binary 45d cutoff; lacks Haversine geo decay, continuous time decay & cluster IDs)* |
| 10 | **Non-merging invariant** (preserve every `grievance_id` & status history) | **Agent 2: RAG & Duplicate** | `related_grievance_ids` linked without merge (`NEVER_SILENTLY_MERGE`) | **Done** |
| 11 | Dynamic policy lookup from `grievance_category_master.csv` (source of truth, no hardcoding) | **Agent 3: Policy Gate & Privacy** | `PolicyGateEngine.evaluate()` (`policy_gate.py`) | **Done** |
| 12 | Mandatory human review for `sensitive=True`, `identity_hiding=True`, or confidence $< 0.72$ | **Agent 3: Policy Gate & Privacy** | `CONFIDENCE_AUTO_THRESHOLD = 0.72` | **Done** |
| 13 | **Hard block on AI auto-close** for sensitive categories (`C010`, `C017`, `C018`, `C026`, `C030`) | **Agent 3: Policy Gate & Privacy** | `execute_submission()` + JWT-enforced HTTP `403` in `PATCH /status` + anti-spoof `human_review_status` guard | **Done** |
| 14 | Non-rejection & no-legal-liability-determination guardrail | **Agent 3: Policy Gate & Privacy** | `GATE_NON_REJECTION_NO_LIABILITY` | **Done** |
| 15 | Public dashboard privacy redaction (mask PII, contacts, exact GPS, sensitive locality/officer) | **Agent 3: Policy Gate & Privacy** | `PolicyGateEngine.redact_for_public()`, `PublicPortal.jsx` | **Done** |
| 16 | CSV ingestion, BOM/whitespace stripping, & foreign-key joins (`category_id`, `department_id`) | **Agent 4: Routing & Action** | `DatasetCatalog`, `RuntimeStore` (`data_loader.py`), `schema_mysql.sql` | **Done** |
| 17 | Department routing (`D001`–`D020`) & autonomous mock work-order dispatch (`WO-xxxxx`) | **Agent 4: Routing & Action** | `AgentOrchestrator.execute_submission()`, `POST /api/work-orders` | **Done** |
| 18 | Simulated mock webhook/email logging (`MOCK-WEBHOOK-D001..D020`, `is_real_contact=False`) | **Agent 4: Routing & Action** | `store.log_notification()`, `GET /api/notifications`, plus `notifications.py` citizen SMTP/in-app updates | **Done** |
| 19 | Officer manual reassignment, status lifecycle, & human resolution override | **Agent 4: Routing & Action** | `PATCH /api/grievances/{id}/assign` & `/status`, `OfficerConsole.jsx` | **Done** |
| 20 | SLA deadline computation (`submission_date + sla_days`, marked as demo SLA values) | **Agent 5: SLA & Escalation** | `SLAEngine.assess_grievance_sla()` (`sla_engine.py`) | **Done** |
| 21 | Delay risk scoring (elapsed ratio + historical breach rate + department backlog) | **Agent 5: SLA & Escalation** | `SLAEngine` (`ON_TRACK`, `HIGH_DELAY_RISK`, `APPROACHING_BREACH`, `BREACHED`) | **Done** |
| 22 | Proactive pre-breach alerts & escalation work-order triggers | **Agent 5: SLA & Escalation** | `GET /api/sla/alerts`, `POST /api/sla/sweep`, `SlaRadar.jsx` | **Done** |
| 23 | End-to-end 8-step orchestration & local step trace (`TRC-xxxxx`) | **Agent 6: Orchestrator & Observability** | `AgentOrchestrator`, `GET /api/traces`, `ObservabilityPanel.jsx` | **Done** |
| 24 | Immutable audit logging (`AUD-xxxxx`: actor, timestamp, agent, confidence, tool, record, rule, summary) | **Agent 6: Orchestrator & Observability** | `store.append_audit_log()` with SHA-256 hash chain (`prev_hash`/`entry_hash`) + `GET /api/audit-logs/verify` | **Done** |
| 25 | **External Observability (Langfuse)** with trace spans & dashboard link | **Agent 6: Orchestrator & Observability** | `langfuse_observer.py` (v5 spans/scores), `GET /api/observability/langfuse`, `ObservabilityPanel.jsx` | **Done** *(config-dependent: needs `.env` keys & public project sharing for judge URL)* |
| 26 | **Authentication & RBAC** (Public / Citizen / Officer / Admin role & department isolation) | **Platform / Policy Gate** | `auth.py`, `AuthPortal.jsx`, JWT + HttpOnly refresh cookie + `revoked_tokens` + Citizen OTP/password | **Done** |
| 27 | **Relational Storage** (`grievances`, `work_orders`, `notifications`, `audit_logs`, `agent_traces`, vault, attachments, users) | **Platform / Storage** | `data_loader.py` & `schema_mysql.sql` (MySQL / MariaDB XAMPP) | **Done** |
| 28 | **Persistent Vector Storage** (persisted embeddings + incremental upserts) | **Agent 2 + Storage** | MySQL `grievance_vectors` (`LONGBLOB` + `content_hash` cache) + `upsert_in_memory()` | **Done** |
| 29 | **File / Photo / Audio Attachment Storage & Upload API** | **Agent 1 + Storage** | `POST/GET /api/grievances/{id}/attachments` (EXIF-stripped JPEG/PNG/WEBP, SHA-256, `grievance_attachments`, `PhotoAttachmentWidget.jsx`) | **Partial** *(image upload & live camera Done; audio clip upload Missing)* |
| 30 | **Work-Order Lifecycle Update API** (`PATCH /api/work-orders/{id}`) | **Agent 4: Routing & Action** | `PATCH /api/work-orders/{work_order_id}` (`main.py`) + `OfficerConsole.jsx` | **Done** |
| 31 | **Duplicate Cluster Human Confirmation API** (confirm/reject suggested incident groups) | **Agent 2 + Agent 4** | Required by Guide Sec. 4 Step 5 | **Missing** |
| 32 | **Citizen Grievance Status Tracking & Feedback API** (`POST /api/grievances/{id}/feedback`) | **Agent 4 + Portal** | `POST /api/grievances/{id}/feedback`, `GET /api/citizen/my-grievances`, `PublicPortal.jsx`, `TRK-*` token | **Done** |
| 33 | **Multi-Turn Chat Session State** (`session_id` memory across follow-up clarifications) | **Agent 1 + Agent 6** | Currently stateless single-shot `POST /api/agent/intake` | **Missing** |
| 34 | **Server-Side Voice STT API** (`POST /api/voice/transcribe` fallback for non-Chrome browsers) | **Agent 1: Intake** | Browser Web Speech API only (`CitizenIntake.jsx`) | **Partial** |
| 35 | **Scheduled Background SLA Escalation Worker** (auto-trigger pre-breach notifications) | **Agent 5: SLA & Escalation** | Manual idempotent `POST /api/sla/sweep` + `SlaRadar.jsx` button exist; no automatic cron/APScheduler loop | **Partial** |
| 36 | **Multilingual Dense Semantic Embeddings** (cross-lingual Marathi/Hindi/Hinglish → English search) | **Agent 2: RAG & Duplicate** | `DenseSemanticEmbedder` (192-D) with `MULTILINGUAL_ALIASES` (`rag_engine.py`) | **Done** |
| 37 | **Multi-Source Policy & SOP Knowledge Base** (index `department_directory` scope/notes & policy rules alongside history) | **Agent 2: RAG & Duplicate** | Currently indexes `grievances` only | **Missing** |
| 38 | **RAG-Grounded Advisory Generation** (LLM synthesizes cited resolution draft `[GRV-xxxxx]` from top-$k$ cases) | **Agent 2: RAG & Duplicate** | Deterministic `_synthesize_precedents()` + `agent_evidence_rationale` exist; no LLM generation or `/api/rag/generate-advice` | **Partial** |
| 39 | **Cross-Category Duplicate Detection** (detect same incident filed under adjacent categories, e.g., `C003` vs `C001`) | **Agent 2: RAG & Duplicate** | `detect_duplicates()` still filters `rec["category_id"] == category_id` | **Missing** |
| 40 | **Retrieved Case IDs in Trace Spans** (log exact retrieved `GRV-*` IDs & scores in traces/Langfuse) | **Agent 2 + Agent 6** | Langfuse `s2_span` & `rag-dense-vector-retrieval` log `grievance_id`/`precedent_ids`; local `agent_traces` Step 2 logs count + rationale only | **Partial** |
| 41 | **Officer Console Standalone RAG Search UI** (`CaseMemoryRag.jsx` calling `api.ragSearch`) | **Agent 2 + Frontend** | `CaseMemoryRag.jsx` wired via `Similar Grievances` officer tab (`App.jsx`) | **Done** |
| 42 | **Geospatial Taluka / Locality Hotspot & SLA Breach Map** (16 Nanded talukas, `GET /api/analytics/geo`) | **Agent 5 + Frontend** | `LiveIncidentMap.jsx` + `GET /api/grievances/live-map` plots GPS-pinned grievances for officers; no 16-taluka/51-locality choropleth or `/api/analytics/geo` | **Partial** |
| 43 | **Duplicate Cluster Map View & Citizen Map Location Picker** | **Agent 1 + Agent 2** | `LiveLocationPicker` supports GPS, live watch, manual coords/map links & embed preview; lacks interactive click-to-pin map & cluster overlay | **Partial** |
| 44 | **Map Privacy Guardrail** (never expose exact pins/localities on Public views for `identity_hiding=True`) | **Agent 3: Policy Gate** | `redact_for_public()` clears `location_lat`/`location_lng`; `live-map` enforces `require_officer` + department scope | **Done** |
| 45 | **Pre-LLM & Pre-Trace PII Scrubbing** (never send raw PII or sensitive text to external LLMs/Langfuse) | **Agent 3 + Agent 6** | `redact_basic_pii()` + `[PROTECTED]` masking on Langfuse trace inputs/outputs | **Done** |
| 46 | **Expanded PII Masking** (Devanagari digits `०-९`, PAN/Voter IDs, street/house addresses) | **Agent 1 + Agent 3** | Masks phone, 12-digit ID, PAN, email & names; still missing Devanagari digits, Voter IDs & street/house addresses | **Partial** |
| 47 | **Confidential Cell Isolation & Raw `original_text` Protection** | **Agent 3 + Auth** | `grievance_pii_vault` (Encrypt-then-MAC), department RBAC (`D004`/`D016`/`D017`/`D018`), & Admin approval via `pii_access_requests` | **Done** |
| 48 | **Anonymous / Secret PIN Tracking for Sensitive Reports** | **Agent 3 + Agent 4** | One-time `TRK-*` `tracking_token` (`tracking_token_hash`) + `hide_personal_details` flag | **Done** |
| 49 | **Citizen Privacy Notice & Shielding Confirmation** (inform citizen before submitting `identity_hiding=True` report) | **Agent 3 + Frontend** | Step 1 `hide_personal_details` notice + Step 2 `Confidential Officer Review` banner (`CitizenIntake.jsx`) | **Done** |
| 50 | **Policy Compliance & Guardrail Audit Summary** (`sensitive_ai_auto_closed == 0`, chain integrity, policy inspection) | **Agent 3 + Agent 6** | `/api/analytics/overview` tracks `sensitive_ai_auto_closed_count` + `GET /api/audit-logs/verify`; no `GET /api/policies` endpoint | **Partial** |

---

## 2. In-Depth Agent Architecture & Specifications

### Agent 1: Multilingual Intake & Structuring Agent
- **Core Purpose:** Convert unstructured citizen voice/text complaints into a verified, PII-safe structured draft and obtain citizen confirmation before creating an official grievance record.
- **Files:** [`backend/nlp_engine.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/nlp_engine.py), [`backend/agent_orchestrator.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/agent_orchestrator.py), [`frontend/src/components/CitizenIntake.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/CitizenIntake.jsx), [`frontend/src/components/LocationWidget.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/LocationWidget.jsx), [`frontend/src/components/PhotoAttachmentWidget.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/PhotoAttachmentWidget.jsx)
- **Inputs:** Raw complaint text (Devanagari Marathi/Hindi, Romanized Marathi/Hinglish, or English), optional browser `SpeechRecognition` transcript (`mr-IN`, `hi-IN`, `en-IN`), optional GPS/manual coordinates, optional live-camera/uploaded photos (`<= 3` files, `<= 3 MB`, JPEG/PNG/WEBP), and optional contact/privacy preferences.
- **Processing & Outputs:**
  1. Language detection + normalized English summary.
  2. Classification across all **30 categories (`C001`–`C030`)** with confidence (`0.35–0.98`) plus a **192-D dense semantic fallback** (Step 1b) when keyword confidence `< 0.45`.
  3. Location extraction across **16 Nanded talukas** and **51 localities**.
  4. PII masking (Indian mobile numbers, 12-digit IDs, PAN, email, self-stated and explicit form names).
  5. Interactive Step 2 draft review (`POST /api/agent/intake`) before final submission (`POST /api/grievances`).
- **Remaining Gaps:**
  - **Sentiment detection** (`Distressed`, `Urgent`, `Frustrated`, `Neutral`) requested in Guide Section 8 is still **Missing**.
  - **Advisory AI image assessment** on uploaded evidence photos is **Missing**.
  - **Multi-turn chat session state** (`session_id`) and **server-side voice STT** (`POST /api/voice/transcribe`) are not yet built.
  - Devanagari numerals (`०-९`), Voter IDs, and street/house address patterns are not yet masked.

---

### Agent 2: RAG Precedent & Duplicate Cluster Agent
- **Core Purpose:** Ground officer decisions with relevant historical outcomes and prevent fragmented response to mass incidents—without ever merging complaints or overriding policy.
- **Files:** [`backend/rag_engine.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/rag_engine.py), [`frontend/src/components/CaseMemoryRag.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/CaseMemoryRag.jsx)
- **Dataset Scope & Storage:** Indexes all **800 synthetic rows** from `mock_grievance_history.csv` plus newly submitted live cases, persisted in MySQL `grievance_vectors` (`LONGBLOB`, cached by `content_hash`) with thread-safe O(1) `upsert_in_memory()` after writes.
- **Capabilities:**
  1. **192-D Dense Semantic Embeddings (`DenseSemanticEmbedder`):** Combines 48 interpretable civic concept axes, 96 hashed lexical/subword projection dims, and 48 cluster/taluka dims with `MULTILINGUAL_ALIASES` for cross-lingual Marathi/Hindi/Hinglish → English matching.
  2. **Precedent Retrieval & Synthesis (`search_precedents_with_synthesis`):** Returns top-$k$ cases with score breakdown, `evidence_rationale`, SLA met flags, `synthesized_context`, `agent_evidence_rationale`, and `precedent_disclaimer`. Automatically masks snippets when `identity_hiding=True` and `redact_sensitive=True`.
  3. **Non-Merging Duplicate Detection (`detect_duplicates`):** Filters by matching `category_id`, taluka/locality match, and open status or `window_days=45`, flagging clusters when `combined_score >= 0.50`. Stores `related_grievance_ids` while keeping every `grievance_id` independent.
  4. **Standalone Officer RAG UI:** `CaseMemoryRag.jsx` calls `POST /api/rag/search` (`Similar Grievances` tab).
- **Remaining Gaps:**
  - Deterministic template synthesis only (no LLM generation step / `POST /api/rag/generate-advice`).
  - Only `grievances` are indexed (no `department_directory.csv` / `grievance_category_master.csv` SOP indexing).
  - `detect_duplicates()` still hard-filters same `category_id`, lacks Haversine distance decay, continuous temporal decay, persistent `CLU-*` cluster entities, and officer confirm/dismiss API.

---

### Agent 3: Policy Gate & Privacy Guardrail Agent
- **Core Purpose:** Enforce non-negotiable safety, human-in-the-loop, and privacy invariants dynamically from `grievance_category_master.csv`.
- **Files:** [`backend/policy_gate.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/policy_gate.py), [`backend/auth.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/auth.py), [`backend/main.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/main.py#L1407-L1580)
- **Source-of-Truth Policy Groups (30 Categories):**
  - **5 Sensitive / Restricted Categories** (`sensitive=True`, `identity_hiding=True`, `auto_resolution_allowed=False`):
    - `C010`: Exposed wire / electrical hazard (`D005`, 1d SLA, `CRITICAL`)
    - `C017`: Women safety / harassment concern (`D017`, 1d SLA, `CRITICAL`)
    - `C018`: Child safety / protection concern (`D018`, 1d SLA, `CRITICAL`)
    - `C026`: Threat / immediate public safety concern (`D016`, 1d SLA, `CRITICAL`)
    - `C030`: Confidential medical-service access concern (`D004`, 3d SLA, `HIGH`)
  - **25 Routine Categories** (`C001`–`C009`, `C011`–`C016`, `C019`–`C025`, `C027`–`C029`): `sensitive=False`, `identity_hiding=False`, `auto_resolution_allowed=True`.
- **Enforced Guardrails:**
  1. `GATE_SENSITIVE_MANDATORY_HUMAN`: Forces `human_review_required=True`, `allow_auto_close=False`, and `execution_mode="MANDATORY_HUMAN_REVIEW_ROUTED"`.
  2. `GATE_CONFIDENCE_THRESHOLD`: Any classification with `confidence < 0.72` is held for human verification (`HUMAN_VERIFICATION_SUGGESTED`).
  3. `GATE_NON_REJECTION_NO_LIABILITY`: Prevents automatic rejection or legal liability claims.
  4. **Hardened HTTP `403` Runtime Block (`PATCH /api/grievances/{id}/status`):** Derives `actor` and `is_ai_actor` strictly from the verified JWT principal; blocks `AI_SYSTEM` from modifying `human_review_status`, mutating sensitive/human-review cases, or auto-closing unconfirmed routine cases (`confirm_routine_auto_ack` + `confidence >= 0.80`). Requires `>= 10`-char resolution notes for sensitive/human-review closure.
  5. **Encrypted PII Vault & Admin Approval:** Raw original text and contacts are encrypted (`Encrypt-then-MAC`) in `grievance_pii_vault`; officers must request Admin approval (`pii_access_requests`) to decrypt via `GET /api/grievances/{id}/original-text`.
  6. **Public Redaction (`redact_for_public`):** Strips `tracking_token_hash`, `citizen_user_id`, `citizen_email_hash`, exact GPS coordinates, and citizen contact details; sets `original_text="[REDACTED FOR PRIVACY]"`, `broad_location_locality="[PROTECTED-LOCALITY]"`, and `assigned_officer="Authorised Confidential Review Cell"` for sensitive/identity-hiding cases.

---

### Agent 4: Routing & Work-Order Action Agent
- **Core Purpose:** Persist validated complaints in MySQL, route them to the responsible department, dispatch mock work orders/notifications, and support full officer & citizen workflows.
- **Files:** [`backend/data_loader.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/data_loader.py), [`backend/notifications.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/notifications.py), [`backend/agent_orchestrator.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/agent_orchestrator.py#L489-L975), [`backend/main.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/main.py), [`frontend/src/components/OfficerConsole.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/OfficerConsole.jsx)
- **Capabilities:**
  1. **CSV Integrity & MySQL Persistence (`DatasetCatalog` & `RuntimeStore`):** Loads UTF-8 BOM CSVs with `.strip()` on headers/cells and enforces FKs in MySQL (`schema_mysql.sql`) with pooled connections and atomic transactions.
  2. **Mock Work Orders (`WO-xxxxx`):** Created automatically during `execute_submission()`, manually via `POST /api/work-orders`, and updated across `DISPATCHED_MOCK` / `AWAITING_HUMAN_OFFICER` / `IN_PROGRESS` / `COMPLETED` / `CANCELLED` via `PATCH /api/work-orders/{work_order_id}`.
  3. **Department Webhooks & Citizen Notifications:** Logs simulated department webhook/email payloads (`MOCK-WEBHOOK-D001..D020`, `is_real_contact=False`) and sends citizen status updates (`citizen_notifications` + live SMTP email when `SMTP_HOST` is configured, else simulated).
  4. **Officer Console & Live Map:** Department-scoped queue filtering, RAG precedent inspection, `LiveIncidentMap.jsx` GPS pins, PII access requests, reassignment (`PATCH /assign`), status updates (`PATCH /status`), and citizen feedback (`POST /feedback`).

---

### Agent 5: SLA Prediction & Escalation Agent
- **Core Purpose:** Track configured demo SLA windows and proactively flag or notify cases likely to breach before deadlines pass.
- **Files:** [`backend/sla_engine.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/sla_engine.py), [`frontend/src/components/SlaRadar.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/SlaRadar.jsx)
- **Mechanics:**
  1. **Due Date:** `submission_date + sla_days` (`1d` for `CRITICAL` categories up to `15d` for `C014`).
  2. **Delay Risk Formula:** Combines elapsed time ratio (`time_factor`), historical category breach rate (`0.35 * hist_breach`), and department open backlog (`backlog_factor`).
  3. **Alert States (`GET /api/sla/alerts`):** `BREACHED`, `APPROACHING_BREACH`, `HIGH_DELAY_RISK`, `ON_TRACK`.
  4. **One-Click Escalation & Proactive Sweep:** `SlaRadar.jsx` supports `[PROACTIVE SLA ESCALATION]` work-order dispatch (`POST /api/work-orders`) and `Run SLA Sweep` (`POST /api/sla/sweep` — idempotent daily pre-breach reminder dispatch).
- **Remaining Gap:** `POST /api/sla/sweep` is supervisor/admin-triggered on demand; no background cron/APScheduler loop runs automatically yet.

---

### Agent 6: Orchestrator, Audit & Observability Agent
- **Core Purpose:** Coordinate all agent hand-offs, guarantee end-to-end tamper-evident auditability, and export live traces to Langfuse.
- **Files:** [`backend/agent_orchestrator.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/agent_orchestrator.py), [`backend/langfuse_observer.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/langfuse_observer.py), [`frontend/src/components/ObservabilityPanel.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/ObservabilityPanel.jsx)
- **Capabilities:**
  1. **Pipeline Trace (`TRC-xxxxx`):** Records Steps 1–5 in `analyze_intake()` and Steps 1–8 in `execute_submission()`, storing `input_text="[PROTECTED]"` when `identity_hiding=True`.
  2. **Tamper-Evident Audit Hash Chain (`AUD-xxxxx`):** Every `audit_logs` entry chains `prev_hash` → `entry_hash` (SHA-256) and can be verified via `GET /api/audit-logs/verify`.
  3. **Langfuse Integration (`langfuse_observer.py`):** Instruments Intake, Submission, Policy Guardrail (`PATCH /status`), RAG Search, and SLA Sweep with nested spans (`chain`, `retriever`, `embedding`, `guardrail`, `evaluator`, `tool`), numeric trace scores, defensive PII scrubbing (`redact_basic_pii`), and live status/dashboard link in `ObservabilityPanel.jsx` via `GET /api/observability/langfuse`.
- **Remaining Gaps:**
  - Judge-accessible **public** trace-log URL depends on setting `LANGFUSE_PUBLIC_KEY`/`LANGFUSE_SECRET_KEY` in `.env` and enabling public project/trace sharing in Langfuse.
  - Local `agent_traces` Step 2 `output_summary` logs precedent count + average similarity + rationale rather than listing explicit `GRV-*` IDs (though Langfuse `s2_span` does log `precedents` with `grievance_id`).

---

## 3. UI Views & Required Demo Scenarios

### Implemented Frontend Views ([`App.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/App.jsx))
1. **Home / Landing** ([`LandingPage.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/LandingPage.jsx))
2. **Submit a Grievance** ([`CitizenIntake.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/CitizenIntake.jsx) — multilingual voice/text, Live GPS, EXIF-stripped photo/camera attachments, Step 2 policy & duplicate review)
3. **Track a Grievance / Citizen Portal** ([`PublicPortal.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/PublicPortal.jsx) — reference ID tracking, citizen `my-grievances`, post-submit location/photo updates, feedback)
4. **My Grievances / Local History** ([`HistoryPanel.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/HistoryPanel.jsx))
5. **Settings & Preferences** ([`SettingsPanel.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/SettingsPanel.jsx))
6. **Sign In (Citizen Password/OTP & Officer/Admin)** ([`AuthPortal.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/AuthPortal.jsx))
7. **Officer Dashboard & Live Incident Map** ([`OfficerConsole.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/OfficerConsole.jsx), [`LiveIncidentMap.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/LiveIncidentMap.jsx), [`EvidencePanel.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/EvidencePanel.jsx))
8. **SLA Monitor** ([`SlaRadar.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/SlaRadar.jsx))
9. **Similar Grievances (RAG Search)** ([`CaseMemoryRag.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/CaseMemoryRag.jsx))
10. **Audit Trail, Webhooks & Langfuse** ([`ObservabilityPanel.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/ObservabilityPanel.jsx))
11. **Legal & Support / 404** ([`LegalPages.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/LegalPages.jsx), [`NotFoundPage.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/NotFoundPage.jsx))

### 3 Mandatory Demo Scenarios (Guide Sec. 7–8)
1. **Routine Case:** Multilingual complaint classified (`sensitive=False`), RAG precedents retrieved, routed autonomously with mock work order & audit log.
2. **Sensitive Case:** Complaint in `C010`/`C017`/`C018`/`C026`/`C030` triggers `identity_hiding=True`, routes to confidential human review, encrypts PII in `grievance_pii_vault`, masks PII/location in public view, and blocks AI auto-close (`403`).
3. **Duplicate / SLA Breach Case:** Similar complaint in same taluka/locality links `related_grievance_ids` without merging records, and SLA Radar highlights approaching/breached alerts.
4. **Submission Deliverable:** 2–5 minute demo video + live public Langfuse trace link + clean GitHub repo.

---

## 4. Infrastructure, Auth, Storage & Work APIs

### A. Authentication & Role-Based Access Control (RBAC) — **[Done]**
- **Implemented in [`backend/auth.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/auth.py), [`backend/main.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/main.py), & [`AuthPortal.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/AuthPortal.jsx):**
  1. **Roles:** `PUBLIC`, `CITIZEN`, `HUMAN_OFFICER` (department-scoped or `*`), `ADMIN`, plus `AI_SYSTEM` principal tracking.
  2. **Auth Endpoints:** `POST /api/auth/login`, `POST /api/auth/refresh` (rotating HttpOnly cookie), `POST /api/auth/logout` (JTI revocation in `revoked_tokens`), `GET /api/auth/me`, plus Citizen Password/4-digit Email OTP (`POST /api/citizen-auth/signup`, `/login`, `/request-otp`, `/verify-otp`, `GET /api/citizen/my-grievances`, `PATCH /api/citizen/profile`) and Admin user management (`GET/POST /api/admin/users`, `PATCH /api/admin/users/{username}`).
  3. **Server-Side Enforcement:** `actor`, `is_officer`, `is_ai_actor`, and `departments` are derived strictly from verified HMAC-SHA256 JWTs—never trusted from client query/body fields. Sliding-window rate limiting (`rate_limit_hits`) protects auth and public endpoints.

### B. Storage Architecture (Relational, Vector & File/Media)
1. **Relational Storage — [Done (MySQL / MariaDB XAMPP)]**
   - [`backend/data_loader.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/data_loader.py) & [`backend/sql/schema_mysql.sql`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/sql/schema_mysql.sql) define **InnoDB tables** (`departments`, `grievance_categories`, `grievances`, `grievance_vectors`, `work_orders`, `notifications`, `audit_logs`, `agent_traces`, `id_sequences`, `revoked_tokens`, `grievance_pii_vault`, `pii_access_requests`, `rate_limit_hits`, `users`, `citizen_notifications`, `citizen_users`, `citizen_otps`, `grievance_attachments`).
2. **Vector Storage — [Done (MySQL `grievance_vectors`)]**
   - 192-D `float32` vectors are persisted in `grievance_vectors` (`LONGBLOB`) keyed by `content_hash`, avoiding recomputation across restarts, with O(1) incremental `upsert_in_memory()` on writes.
3. **File / Image / Audio Blob Storage — [Partial]**
   - **Image Upload & Live Camera [Done]:** `grievance_attachments` (`LONGBLOB`) stores EXIF-stripped JPEG/PNG/WEBP images (`<= 3` per grievance, `<= 3 MB`) with SHA-256 hashes, streamed only to authorized officers, owning citizens, or `X-Tracking-Token` holders.
   - **Audio Recording Storage [Missing]:** No endpoint or storage exists for `.webm`/`.wav` voice recordings.

### C. Work APIs & Citizen/Officer Workflow Endpoints

| Category | Existing APIs ([`main.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/main.py)) | Missing / Recommended Work APIs |
|---|---|---|
| **Work Orders (Field Execution)** | `POST /api/work-orders`, `GET /api/work-orders`, `PATCH /api/work-orders/{work_order_id}` | *(Complete)* |
| **Duplicate Cluster Confirmation** | *(Computed automatically during intake)* | `POST /api/grievances/{id}/duplicates/confirm` — confirm or dismiss suggested duplicate links (Guide Sec. 4 Step 5) |
| **Citizen Tracking & Feedback** | `GET /api/grievances/{id}`, `GET /api/citizen/my-grievances`, `POST /api/grievances/{id}/feedback`, `GET /api/grievances/{id}/notifications` | *(Complete)* |
| **Location & Photo Evidence** | `PATCH /api/grievances/{id}/location`, `POST/GET /api/grievances/{id}/attachments`, `GET /api/grievances/live-map` | `GET /api/analytics/geo` (taluka/locality aggregate & breach heatmap) |
| **Multi-Turn Intake Chat** | `POST /api/agent/intake` *(single-turn)* | `POST /api/chat/session` / `session_id` support for follow-up clarification turns |
| **Voice STT Fallback** | *(Browser Web Speech API only)* | `POST /api/voice/transcribe` (server-side STT fallback) |
| **Proactive SLA Escalation** | `GET /api/sla/alerts`, `POST /api/sla/sweep` *(manual trigger)* | Scheduled background worker (APScheduler / cron) for automatic periodic sweeps |
| **PII Vault & Admin** | `POST /api/grievances/{id}/pii-access-request`, `GET/PATCH /api/pii-access-requests`, `GET /api/grievances/{id}/original-text`, `/api/admin/users`, `/api/admin/test-email` | `GET /api/policies` (expose active thresholds & policy rules directly) |
| **RAG & Auth** | `POST /api/rag/search`, `GET /api/rag/stats`, `/api/auth/*`, `/api/citizen-auth/*` | `POST /api/rag/generate-advice`, `POST /api/rag/reindex` |

---

## 5. RAG Architecture Deep Dive & Remaining RAG Gaps

1. **Retrieval (Indexing & Embeddings) — [Done for Cases / Partial for Multi-Source & Clustering]:**
   - `DenseSemanticEmbedder` (192-D) + `MULTILINGUAL_ALIASES` + MySQL `grievance_vectors` persistence + `upsert_in_memory()` are **Done**.
   - **Remaining Gaps:**
     - **Multi-Source Policy/SOP Index (`#37` Missing):** `department_directory.csv` (`service_scope`, `notes`, `jurisdiction_mapping`) and `grievance_category_master.csv` (`policy_note`) are not indexed in vector memory.
     - **Cross-Category Duplicate Detection (`#39` Missing):** `detect_duplicates()` still hard-filters `rec["category_id"] != category_id`.
     - **Geo/Time-Decay & Persistent Clusters (`#9` Partial):** `detect_duplicates()` still uses exact taluka/locality strings and a binary 45-day cutoff instead of Haversine coordinate decay, continuous temporal decay, and persistent `CLU-*` cluster entities.
2. **Augmentation & Generation — [Partial]:**
   - `_synthesize_precedents()` produces deterministic `synthesized_context`, `agent_evidence_rationale`, `reviewer_guidance`, and per-precedent `evidence_rationale`.
   - **Remaining Gap (`#38`):** No LLM synthesis step (`POST /api/rag/generate-advice`) or `POST /api/rag/reindex` endpoint exists yet.
3. **RAG Observability & UI — [Mostly Done]:**
   - **Done:** `CaseMemoryRag.jsx` calls `api.ragSearch` (`Similar Grievances` tab), and Langfuse `s2_span` / `rag-dense-vector-retrieval` log `grievance_id` / `precedent_ids`.
   - **Remaining Gap (`#40` Partial):** Local `agent_traces` Step 2 `output_summary` still logs precedent count + average cosine + rationale without listing explicit `GRV-*` IDs.

---

## 6. Maps & Geospatial Visualization (Privacy-Safe) — **[Partial]**

1. **Implemented (`LiveIncidentMap.jsx` & `LocationWidget.jsx`):**
   - **Officer Live Incident Map:** `OfficerConsole.jsx` embeds [`LiveIncidentMap.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/LiveIncidentMap.jsx) backed by `GET /api/grievances/live-map` (officer + department RBAC scoped), supporting Google Maps JS SDK multi-pin markers (when `VITE_GOOGLE_MAPS_API_KEY` is set) or Street/Satellite embed preview + Directions links.
   - **Citizen Location Attachment:** `LiveLocationPicker` in [`LocationWidget.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/LocationWidget.jsx) captures live browser GPS, continuous `watchPosition`, manual coordinates, or Google Maps/OSM URLs, plus reverse geocoding.
   - **Map Privacy Guardrail (`#44` Done):** `PolicyGateEngine.redact_for_public()` strips `location_lat`/`location_lng` on all public responses, and `live-map` requires `require_officer`.
2. **Remaining Map Gaps:**
   - **District Choropleth / SLA Hotspot Map (`#42` Partial):** No 16-taluka / 51-locality coordinate lookup table or `GET /api/analytics/geo` endpoint for aggregate open/breached heatmaps.
   - **Interactive Pin Picker & Cluster Overlay (`#43` Partial):** Citizens cannot click directly on an interactive map canvas to drop a pin, and officers do not yet see duplicate-cluster groupings on the map.

---

## 7. Privacy, Sensitive Reports & Policy Governance (In-Depth)

### What Is Implemented & Hardened
1. **Dynamic Policy Source of Truth (`grievance_category_master.csv`):** [`PolicyGateEngine`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/policy_gate.py) dynamically evaluates all 30 categories (`C010`, `C017`, `C018`, `C026`, `C030` enforce `sensitive=True`, `identity_hiding=True`, `auto_resolution_allowed=False`).
2. **Hardened AI Auto-Close & Anti-Spoof Guardrails (`PATCH /api/grievances/{id}/status`):**
   - `actor` and `is_ai_actor` are derived strictly from the verified JWT principal (`StatusUpdateRequest` no longer accepts `actor` or `is_ai_actor`).
   - Checks `needs_human_review` (`sensitive`, `auto_resolution_allowed=False`, `human_review_required`), blocks `AI_SYSTEM` from setting `human_review_status` (`BLOCKED_AI_HUMAN_REVIEW_SPOOF`), blocks unconfirmed routine AI closure (`confirm_routine_auto_ack` + `confidence >= 0.80`), and requires `>= 10` characters of `resolution_text` for sensitive/human-review closure.
3. **Encrypted PII Vault & Admin Approval (`grievance_pii_vault` + `pii_access_requests`):**
   - When `effective_hide` (`sensitive` or `identity_hiding` or `hide_personal_details`) or high-risk PII is present, raw `original_text` and contact fields are encrypted via `encrypt_pii_text()` (Encrypt-then-MAC) into `grievance_pii_vault`, while `grievances` stores masked values.
   - Department officers must submit a reason (`POST /api/grievances/{id}/pii-access-request`) and receive `ADMIN` approval (`PATCH /api/pii-access-requests/{request_id}`) before decrypting via `GET /api/grievances/{id}/original-text` (audited as `VIEW_APPROVED_ORIGINAL_TEXT`).
4. **Anonymous / Secret-Token Tracking (`TRK-*`):** Every submission returns a one-time `tracking_token` (`tracking_token_hash` stored via SHA-256) used to authorize feedback, location updates, and attachment access without exposing citizen identity.

### `identity_hiding` Flag Audit (Previously Confirmed Leaks → Now Fixed)
1. **Citizen Intake `view_mode` — [Fixed]:** [`CitizenIntake.jsx`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/frontend/src/components/CitizenIntake.jsx#L304) now sends `view_mode: authUser?.is_officer ? 'officer' : 'public'`, and [`main.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/main.py#L1168) enforces `_require_officer_view`.
2. **Pre-Redaction Search Inference — [Fixed]:** [`RuntimeStore.query_grievances()`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/data_loader.py#L868-L875) now restricts `search=` when `public_mode=True` with `(identity_hiding = 0 AND sensitive = 0 AND ...)` so protected text/localities cannot be probed.
3. **Unauthenticated `?view_mode=officer` & `POST /api/rag/search` — [Fixed]:** `get_grievances_history`, `get_grievance_detail`, and `rag_search` enforce JWT officer authentication + department scope (`effective_public_mode = True` for non-officers).
4. **Unmasked `original_text` Stored in DB — [Fixed]:** [`agent_orchestrator.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/agent_orchestrator.py#L622-L678) stores masked text in `grievances` and encrypts raw text/contacts inside `grievance_pii_vault` whenever `effective_hide` or high-risk PII applies.

### Remaining Privacy & Policy Gaps
1. **Expanded Regional PII Coverage (`#46`):** Extend `detect_and_mask_pii()` in [`nlp_engine.py`](file:///c:/Users/abhij/OneDrive/Documents/hackfusion_4/backend/nlp_engine.py#L413-L488) to cover Devanagari numerals (`०-९`), Voter IDs, and street/house address patterns (`house no`, `flat`, `gali`, `plot no`).
2. **Policy Inspection Endpoint (`#50`):** Add a dedicated `GET /api/policies` endpoint alongside `GET /api/categories` for explicit threshold/compliance inspection (`CONFIDENCE_AUTO_THRESHOLD=0.72`, zero-PII-leak metrics).
