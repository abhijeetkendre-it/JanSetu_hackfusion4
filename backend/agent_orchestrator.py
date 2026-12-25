"""8-Step Agentic Grievance Officer Orchestrator with Observability Traces & Autonomous Tool Execution."""

from __future__ import annotations

import hashlib
import json
import secrets
import threading
import time
import uuid
from datetime import date
from typing import Any, Dict, List, Optional

from backend.auth import encrypt_pii_text
from backend.data_loader import DatasetCatalog, RuntimeStore, hash_citizen_email
from backend.langfuse_observer import (
    observe_span,
    redact_basic_pii,
    safe_score_trace,
    start_agent_trace,
)
from backend.nlp_engine import MultilingualNLPEngine
from backend.notifications import CitizenNotificationService
from backend.policy_gate import PolicyGateEngine
from backend.rag_engine import VectorRAGEngine
from backend.sla_engine import SLAEngine


class AgentOrchestrator:
    """Coordinates understanding, RAG memory, policy gates, SLA prediction, and backend tools."""

    def __init__(self, catalog: DatasetCatalog, store: RuntimeStore) -> None:
        self.catalog = catalog
        self.store = store
        self.nlp = MultilingualNLPEngine(
            categories=catalog.categories,
            talukas=catalog.talukas,
            localities_to_taluka=catalog.localities_to_taluka,
        )
        self.policy = PolicyGateEngine(
            category_by_id=catalog.category_by_id,
            department_by_id=catalog.department_by_id,
        )
        all_grievances = self.store.get_all_grievances()
        self.rag = VectorRAGEngine(all_grievances, store=self.store)
        self.sla = SLAEngine(all_grievances, reference_date=None)
        self.notifier = CitizenNotificationService(self.store)
        self._sync_lock = threading.Lock()
        self._known_index_version = self.store.get_index_version()

    def ensure_fresh_indexes(self) -> None:
        """Sync in-memory RAG and SLA caches if another worker modified MySQL."""
        current_ver = self.store.get_index_version()
        if current_ver == self._known_index_version:
            return
        with self._sync_lock:
            latest_ver = self.store.get_index_version()
            if latest_ver == self._known_index_version:
                return
            all_grievances = self.store.get_all_grievances()
            self.rag.rebuild(all_grievances)
            self.sla.refresh_stats(all_grievances)
            self._known_index_version = latest_ver

    def refresh_record(
        self,
        record: Dict[str, Any],
        precomputed_vector: Optional[tuple] = None,
    ) -> None:
        """Incrementally refresh in-memory RAG and SLA indexes for one committed grievance."""
        with self._sync_lock:
            prev_ver = self._known_index_version
            self.rag.upsert_in_memory(record, precomputed=precomputed_vector)
            self.sla.upsert_record(record)
            latest_ver = self.store.get_index_version()
            if latest_ver <= prev_ver + 1:
                self._known_index_version = latest_ver
            else:
                # Another worker committed concurrently; rebuild so we don't skip its records
                all_grievances = self.store.get_all_grievances()
                self.rag.rebuild(all_grievances)
                self.sla.refresh_stats(all_grievances)
                self._known_index_version = self.store.get_index_version()

    def analyze_intake(
        self,
        complaint_text: str,
        taluka: str = "",
        locality: str = "",
        category_id: str = "",
        channel: str = "Conversational Text",
        view_mode: str = "officer",
        citizen_name: str = "",
        citizen_mobile: str = "",
        citizen_email: str = "",
        hide_personal_details: bool = False,
        location_lat: Optional[float] = None,
        location_lng: Optional[float] = None,
        location_accuracy_m: Optional[float] = None,
        location_label: str = "",
        location_captured_at: str = "",
        location_source: str = "",
    ) -> Dict[str, Any]:
        """Dry-run conversational intake analysis (Steps 1-5) before final submission."""
        self.ensure_fresh_indexes()
        t0 = time.perf_counter()
        trace_id = f"TRC-{uuid.uuid4().hex[:10].upper()}"
        steps: List[Dict[str, Any]] = []
        safe_input_preview = redact_basic_pii(complaint_text)

        with start_agent_trace(
            "JanSetu-Intake-Analysis-Agent",
            nested_name="intake-analysis-pipeline",
            nested_as_type="chain",
            session_id=trace_id,
            tags=["agent-intake", channel, f"view:{view_mode}"],
            metadata={
                "internal_trace_id": trace_id,
                "channel": channel,
                "view_mode": view_mode,
            },
            input={
                "complaint_text": safe_input_preview,
                "taluka": taluka,
                "locality": locality,
                "category_id": category_id,
                "channel": channel,
                "hide_personal_details": bool(hide_personal_details),
            },
        ) as root_span:
            # Step 1: Language Detection, Structuring & PII Check
            s1_t = time.perf_counter()
            with observe_span(
                "step-1-multilingual-nlp-intake",
                as_type="chain",
                input={
                    "complaint_text": safe_input_preview,
                    "explicit_category_id": category_id,
                    "explicit_taluka": taluka,
                    "explicit_locality": locality,
                },
            ) as s1_span:
                nlp_out = self.nlp.classify(
                    raw_text=complaint_text,
                    explicit_category_id=category_id,
                    explicit_taluka=taluka,
                    explicit_locality=locality,
                    citizen_name=citizen_name,
                    citizen_mobile=citizen_mobile,
                    citizen_email=citizen_email,
                )
                # Semantic fallback via 192-D Dense Vector RAG when keyword lexicon had zero hits
                if not category_id and nlp_out["confidence"] < 0.45:
                    with observe_span(
                        "step-1b-semantic-category-fallback",
                        as_type="retriever",
                        input={
                            "normalized_english": nlp_out["normalized_english"],
                            "taluka": nlp_out["broad_location_taluka"],
                            "initial_confidence": nlp_out["confidence"],
                        },
                    ) as fb_span:
                        sem_out = self.rag.search_precedents_with_synthesis(
                            query_text=nlp_out["normalized_english"],
                            taluka=nlp_out["broad_location_taluka"],
                            top_k=5,
                            redact_sensitive=True,
                            history_only=True,
                        )
                        dom = sem_out["synthesis"].get("dominant_precedent_category")
                        if dom and sem_out["synthesis"].get("avg_semantic_similarity", 0.0) >= 0.32:
                            dom_cid = dom["category_id"]
                            dom_cat = self.catalog.category_by_id.get(dom_cid)
                            if dom_cat:
                                nlp_out["category_id"] = dom_cid
                                nlp_out["category"] = dom_cat["category"]
                                nlp_out["subcategory"] = dom_cat["subcategory"]
                                nlp_out["confidence"] = round(min(0.68, max(0.46, sem_out["synthesis"]["avg_semantic_similarity"])), 2)
                                loc_phrase = (
                                    f"{nlp_out['broad_location_locality']}, {nlp_out['broad_location_taluka']}"
                                    if nlp_out["broad_location_locality"] != "Unspecified Locality"
                                    else f"{nlp_out['broad_location_taluka']} taluka"
                                )
                                nlp_out["structured_summary"] = (
                                    f"[{dom_cat['category']} — {dom_cat['subcategory']}] "
                                    f"Reported in {loc_phrase}: {nlp_out['normalized_english']}"
                                )
                        fb_span.update(
                            output={
                                "dominant_category": dom,
                                "avg_semantic_similarity": sem_out["synthesis"].get("avg_semantic_similarity"),
                                "updated_category_id": nlp_out["category_id"],
                                "updated_confidence": nlp_out["confidence"],
                            }
                        )
                s1_span.update(
                    output={
                        "detected_language": nlp_out["detected_language"],
                        "category_id": nlp_out["category_id"],
                        "category": nlp_out["category"],
                        "subcategory": nlp_out["subcategory"],
                        "confidence": nlp_out["confidence"],
                        "broad_location_taluka": nlp_out["broad_location_taluka"],
                        "broad_location_locality": nlp_out["broad_location_locality"],
                        "pii_detected": nlp_out["pii_detected"],
                        "urgency_signals": nlp_out["urgency_signals"],
                        "pii_masked_text": nlp_out["pii_masked_text"],
                    }
                )
            steps.append(
                {
                    "step_no": 1,
                    "name": "Multilingual Intake & Structuring",
                    "tool": "nlp_engine.classify",
                    "duration_ms": round((time.perf_counter() - s1_t) * 1000, 1),
                    "status": "OK",
                    "output_summary": (
                        f"Language={nlp_out['detected_language']}, Category={nlp_out['category_id']} "
                        f"({nlp_out['confidence']:.0%}), Taluka={nlp_out['broad_location_taluka']}, "
                        f"PII_Masked={len(nlp_out['pii_detected'])}"
                    ),
                }
            )

            # Step 2: Dense Vector Store RAG Precedent Retrieval & Synthesis
            s2_t = time.perf_counter()
            with observe_span(
                "step-2-dense-vector-rag-memory",
                as_type="retriever",
                input={
                    "query_text": nlp_out["normalized_english"],
                    "category_id": nlp_out["category_id"],
                    "taluka": nlp_out["broad_location_taluka"],
                    "top_k": 5,
                    "redact_sensitive": (view_mode != "officer"),
                },
            ) as s2_span:
                rag_out = self.rag.search_precedents_with_synthesis(
                    query_text=nlp_out["normalized_english"],
                    category_id=nlp_out["category_id"],
                    taluka=nlp_out["broad_location_taluka"],
                    top_k=5,
                    redact_sensitive=(view_mode != "officer"),
                    history_only=True,
                )
                precedents = rag_out["precedents"]
                rag_synthesis = rag_out["synthesis"]
                rag_query_embedding = rag_out["query_embedding"]
                with observe_span(
                    "rag-query-embedding",
                    as_type="embedding",
                    model=rag_query_embedding.get("model_name"),
                    input={"query_text": nlp_out["normalized_english"]},
                    output={
                        "dimensions": rag_query_embedding.get("dimensions"),
                        "corpus_size": rag_query_embedding.get("corpus_size"),
                        "idf_signature": rag_query_embedding.get("idf_signature"),
                    },
                ):
                    pass
                s2_span.update(
                    output={
                        "precedent_count": len(precedents),
                        "avg_semantic_similarity": rag_synthesis.get("avg_semantic_similarity"),
                        "dominant_precedent_category": rag_synthesis.get("dominant_precedent_category"),
                        "agent_evidence_rationale": rag_synthesis.get("agent_evidence_rationale"),
                        "precedents": [
                            {
                                "grievance_id": p["grievance_id"],
                                "similarity_score": p["similarity_score"],
                                "semantic_similarity": p["semantic_similarity"],
                                "category_id": p["category_id"],
                                "status": p["status"],
                            }
                            for p in precedents
                        ],
                    }
                )
            steps.append(
                {
                    "step_no": 2,
                    "name": "Dense Vector RAG Case Memory & Synthesis",
                    "tool": "rag_engine.search_precedents_with_synthesis",
                    "duration_ms": round((time.perf_counter() - s2_t) * 1000, 1),
                    "status": "OK",
                    "output_summary": (
                        f"Embedded into {rag_query_embedding['dimensions']}D vector ({rag_query_embedding['model_name']}); "
                        f"retrieved {len(precedents)} top-k historical case(s) (avg cosine {rag_synthesis['avg_semantic_similarity']:.0%}). "
                        f"{rag_synthesis['agent_evidence_rationale']}"
                    ),
                }
            )

            # Step 3: Non-Merging Duplicate & Cluster Check
            s3_t = time.perf_counter()
            with observe_span(
                "step-3-duplicate-cluster-detector",
                as_type="tool",
                input={
                    "query_text": nlp_out["normalized_english"],
                    "category_id": nlp_out["category_id"],
                    "taluka": nlp_out["broad_location_taluka"],
                    "locality": nlp_out["broad_location_locality"],
                },
            ) as s3_span:
                duplicates = self.rag.detect_duplicates(
                    query_text=nlp_out["normalized_english"],
                    category_id=nlp_out["category_id"],
                    taluka=nlp_out["broad_location_taluka"],
                    locality=nlp_out["broad_location_locality"],
                    reference_date=date.today(),
                )
                s3_span.update(
                    output={
                        "duplicate_detected": duplicates["duplicate_detected"],
                        "cluster_size": duplicates["cluster_size"],
                        "related_ids": [c["grievance_id"] for c in duplicates.get("related_cases", [])],
                    }
                )
            steps.append(
                {
                    "step_no": 3,
                    "name": "Duplicate & Cluster Detection",
                    "tool": "rag_engine.detect_duplicates",
                    "duration_ms": round((time.perf_counter() - s3_t) * 1000, 1),
                    "status": "CLUSTER_FOUND" if duplicates["duplicate_detected"] else "UNIQUE",
                    "output_summary": (
                        f"Found {duplicates['cluster_size']} related case(s); individual IDs preserved (no silent merge)."
                        if duplicates["duplicate_detected"]
                        else "No active duplicate cluster detected in taluka/locality."
                    ),
                }
            )

            # Step 4: Dynamic Policy Gate Evaluation (Category Master Source of Truth)
            s4_t = time.perf_counter()
            with observe_span(
                "step-4-policy-gate-evaluation",
                as_type="guardrail",
                input={
                    "category_id": nlp_out["category_id"],
                    "confidence": nlp_out["confidence"],
                    "urgency_signals": nlp_out["urgency_signals"],
                    "duplicate_detected": duplicates["duplicate_detected"],
                },
            ) as s4_span:
                policy_out = self.policy.evaluate(
                    category_id=nlp_out["category_id"],
                    confidence=nlp_out["confidence"],
                    urgency_signals=nlp_out["urgency_signals"],
                    duplicate_info=duplicates,
                )
                s4_span.update(
                    output={
                        "sensitive": policy_out["sensitive"],
                        "identity_hiding": policy_out["identity_hiding"],
                        "auto_resolution_allowed": policy_out["auto_resolution_allowed"],
                        "human_review_required": policy_out["human_review_required"],
                        "execution_mode": policy_out["execution_mode"],
                        "effective_priority": policy_out["effective_priority"],
                        "responsible_department_id": policy_out["responsible_department_id"],
                        "triggered_gates": policy_out["triggered_gates"],
                    }
                )
            steps.append(
                {
                    "step_no": 4,
                    "name": "Policy Gate & Sensitivity Check",
                    "tool": "policy_gate.evaluate",
                    "duration_ms": round((time.perf_counter() - s4_t) * 1000, 1),
                    "status": policy_out["execution_mode"],
                    "output_summary": (
                        f"sensitive={policy_out['sensitive']}, identity_hiding={policy_out['identity_hiding']}, "
                        f"human_review_required={policy_out['human_review_required']}, mode={policy_out['execution_mode']}"
                    ),
                }
            )

            # Step 5: SLA Forecast & Delay Prediction
            s5_t = time.perf_counter()
            draft_for_sla = {
                "category_id": nlp_out["category_id"],
                "department_id": policy_out["responsible_department_id"],
                "submission_date": date.today().isoformat(),
                "sla_days": policy_out["sla_days"],
                "status": "Submitted",
            }
            with observe_span(
                "step-5-sla-delay-risk-forecast",
                as_type="evaluator",
                input=draft_for_sla,
            ) as s5_span:
                sla_preview = self.sla.assess_grievance_sla(draft_for_sla)
                s5_span.update(
                    output={
                        "sla_days": policy_out["sla_days"],
                        "due_date": sla_preview["due_date"],
                        "sla_state": sla_preview["sla_state"],
                        "delay_risk_score": sla_preview["delay_risk_score"],
                        "historical_breach_rate": sla_preview["historical_breach_rate"],
                    }
                )
            steps.append(
                {
                    "step_no": 5,
                    "name": "SLA Deadline & Delay Risk Forecast",
                    "tool": "sla_engine.assess_grievance_sla",
                    "duration_ms": round((time.perf_counter() - s5_t) * 1000, 1),
                    "status": sla_preview["sla_state"],
                    "output_summary": (
                        f"SLA={policy_out['sla_days']}d (due {sla_preview['due_date']}), "
                        f"DelayRisk={sla_preview['delay_risk_score']:.0%}, HistoricalBreachRate={sla_preview['historical_breach_rate']:.0%}"
                    ),
                }
            )

            effective_hide_personal = bool(
                policy_out["sensitive"] or policy_out["identity_hiding"] or hide_personal_details
            )
            policy_out["effective_hide_personal"] = effective_hide_personal
            policy_out["hide_personal_details_requested"] = bool(hide_personal_details)

            total_ms = max(1, round((time.perf_counter() - t0) * 1000))
            root_span.update(
                input={
                    "complaint_text": "[PROTECTED]" if policy_out["identity_hiding"] else nlp_out["pii_masked_text"],
                    "taluka": nlp_out["broad_location_taluka"],
                    "category_id": nlp_out["category_id"],
                    "channel": channel,
                },
                output={
                    "trace_id": trace_id,
                    "detected_language": nlp_out["detected_language"],
                    "category_id": nlp_out["category_id"],
                    "category": nlp_out["category"],
                    "confidence": nlp_out["confidence"],
                    "execution_mode": policy_out["execution_mode"],
                    "sensitive": policy_out["sensitive"],
                    "human_review_required": policy_out["human_review_required"],
                    "sla_state": sla_preview["sla_state"],
                    "delay_risk_score": sla_preview["delay_risk_score"],
                    "duplicate_detected": duplicates["duplicate_detected"],
                    "total_latency_ms": total_ms,
                },
            )
            safe_score_trace(root_span, name="nlp_confidence", value=nlp_out["confidence"])
            safe_score_trace(
                root_span,
                name="rag_avg_similarity",
                value=rag_synthesis.get("avg_semantic_similarity", 0.0),
            )
            safe_score_trace(root_span, name="sla_delay_risk", value=sla_preview["delay_risk_score"])
            safe_score_trace(
                root_span,
                name="human_review_required",
                value=1.0 if policy_out["human_review_required"] else 0.0,
            )

        has_exact_location = location_lat is not None and location_lng is not None
        live_location_meta = {
            "has_exact_location": has_exact_location,
            "location_lat": round(float(location_lat), 7) if has_exact_location else None,
            "location_lng": round(float(location_lng), 7) if has_exact_location else None,
            "location_accuracy_m": (
                round(float(location_accuracy_m), 1)
                if has_exact_location and location_accuracy_m is not None
                else None
            ),
            "location_label": location_label.strip() if has_exact_location else "",
            "location_captured_at": location_captured_at.strip() if has_exact_location else "",
            "location_source": (location_source.strip() or "GPS_LIVE") if has_exact_location else "",
        }

        return {
            "trace_id": trace_id,
            "channel": channel,
            "draft": nlp_out,
            "policy": policy_out,
            "live_location": live_location_meta,
            "rag_precedents": precedents,
            "rag_synthesis": rag_synthesis,
            "rag_query_embedding": rag_query_embedding,
            "duplicate_check": duplicates,
            "sla_forecast": sla_preview,
            "trace_steps": steps,
            "total_latency_ms": total_ms,
        }

    def execute_submission(
        self,
        complaint_text: str,
        taluka: str = "",
        locality: str = "",
        category_id: str = "",
        channel: str = "Conversational Text",
        confirm_routine_auto_ack: bool = False,
        actor: str = "CITIZEN_PORTAL",
        view_mode: str = "public",
        citizen_name: str = "",
        citizen_mobile: str = "",
        citizen_email: str = "",
        hide_personal_details: bool = False,
        citizen_user_id: str = "",
        location_lat: Optional[float] = None,
        location_lng: Optional[float] = None,
        location_accuracy_m: Optional[float] = None,
        location_label: str = "",
        location_captured_at: str = "",
        location_source: str = "",
        background_tasks: Optional[Any] = None,
    ) -> Dict[str, Any]:
        """Execute full 8-step Agentic Redressal pipeline, persisting record, work order, notifications & audit trail."""
        safe_input_preview = redact_basic_pii(complaint_text)
        with start_agent_trace(
            "JanSetu-Grievance-Redressal-Agent",
            user_id=citizen_user_id.strip() or actor,
            tags=["grievance-redressal", channel, f"view:{view_mode}"],
            metadata={
                "actor": actor,
                "channel": channel,
                "view_mode": view_mode,
            },
            input={
                "complaint_text": safe_input_preview,
                "taluka": taluka,
                "locality": locality,
                "category_id": category_id,
                "channel": channel,
                "confirm_routine_auto_ack": bool(confirm_routine_auto_ack),
                "hide_personal_details": bool(hide_personal_details),
            },
        ) as root_span:
            analysis = self.analyze_intake(
                complaint_text=complaint_text,
                taluka=taluka,
                locality=locality,
                category_id=category_id,
                channel=channel,
                view_mode=view_mode,
                citizen_name=citizen_name,
                citizen_mobile=citizen_mobile,
                citizen_email=citizen_email,
                hide_personal_details=hide_personal_details,
                location_lat=location_lat,
                location_lng=location_lng,
                location_accuracy_m=location_accuracy_m,
                location_label=location_label,
                location_captured_at=location_captured_at,
                location_source=location_source,
            )
            t_exec = time.perf_counter()
            draft = analysis["draft"]
            policy = analysis["policy"]
            live_loc = analysis["live_location"]
            dups = analysis["duplicate_check"]
            sla = analysis["sla_forecast"]
            steps = list(analysis["trace_steps"])
            trace_id = analysis["trace_id"]

            today_str = date.today().isoformat()
            related_ids = [c["grievance_id"] for c in dups.get("related_cases", [])]

            # Enforce safety invariant: NEVER auto-close sensitive cases!
            with observe_span(
                "step-5b-auto-resolution-safety-gate",
                as_type="guardrail",
                input={
                    "confirm_routine_auto_ack": bool(confirm_routine_auto_ack),
                    "auto_resolution_allowed": policy["auto_resolution_allowed"],
                    "sensitive": policy["sensitive"],
                    "identity_hiding": policy["identity_hiding"],
                    "human_review_required": policy["human_review_required"],
                    "confidence": draft["confidence"],
                },
            ) as gate_span:
                can_auto_resolve = (
                    confirm_routine_auto_ack
                    and policy["auto_resolution_allowed"]
                    and not policy["sensitive"]
                    and not policy["identity_hiding"]
                    and not policy["human_review_required"]
                    and draft["confidence"] >= 0.80
                )

                if policy["sensitive"] or policy["human_review_required"]:
                    initial_status = "Submitted" if policy["sensitive"] else "In Progress"
                    resolution_actor = "NOT_RESOLVED"
                    ai_auto_closed = False
                    resolution_text = ""
                    resolution_date = ""
                    hr_status = "PENDING_HUMAN_REVIEW"
                elif can_auto_resolve:
                    initial_status = "Resolved"
                    resolution_actor = "AI_SYSTEM_DEMO"
                    ai_auto_closed = True
                    resolution_text = (
                        f"Routine issue acknowledged and resolved with policy-compliant guidance; "
                        f"logged to {policy['responsible_department']} with citizen confirmation."
                    )
                    resolution_date = today_str
                    hr_status = "NOT_REQUIRED"
                else:
                    initial_status = "In Progress"
                    resolution_actor = "NOT_RESOLVED"
                    ai_auto_closed = False
                    resolution_text = ""
                    resolution_date = ""
                    hr_status = "NOT_REQUIRED"

                gate_span.update(
                    output={
                        "can_auto_resolve": can_auto_resolve,
                        "initial_status": initial_status,
                        "ai_auto_closed": ai_auto_closed,
                        "human_review_status": hr_status,
                    }
                )

            effective_hide = bool(policy["sensitive"] or policy["identity_hiding"] or hide_personal_details)
            clean_name = citizen_name.strip()
            clean_mobile = citizen_mobile.strip()
            clean_email = citizen_email.strip()
            tracking_token = f"TRK-{secrets.token_hex(4).upper()}"
            tracking_token_hash = hashlib.sha256(tracking_token.encode("utf-8")).hexdigest()

            if effective_hide:
                stored_name = self.nlp.mask_person_name(clean_name)
                stored_mobile = self.nlp.mask_mobile_number(clean_mobile)
                stored_email = self.nlp.mask_email_address(clean_email)
                stored_complaint_text = draft["pii_masked_text"] if policy["identity_hiding"] else draft["normalized_english"]
                stored_original_text = draft["pii_masked_text"]
                vault_pii_flags = list(draft.get("pii_detected", []))
                if clean_name and "PERSON_NAME" not in vault_pii_flags:
                    vault_pii_flags.append("CITIZEN_NAME")
                if clean_mobile and "PHONE_NUMBER" not in vault_pii_flags:
                    vault_pii_flags.append("CITIZEN_MOBILE")
                if clean_email and "EMAIL" not in vault_pii_flags:
                    vault_pii_flags.append("CITIZEN_EMAIL")
            else:
                # Routine grievance with citizen opting in to share contact details directly with dept officer
                stored_name = clean_name
                stored_mobile = clean_mobile
                stored_email = clean_email
                stored_complaint_text = draft["officer_normalized_english"]
                stored_original_text = draft["officer_masked_text"]
                vault_pii_flags = list(draft.get("high_risk_pii_detected", []))

            redacted_summary = (
                f"Protected {draft['category']} concern in {draft['broad_location_taluka']} taluka "
                f"(identity & exact locality shielded per policy)."
                if policy["identity_hiding"]
                else draft["pii_masked_text"]
            )

            # Compute CPU-bound vector embedding & encrypt raw original text BEFORE opening DB transaction
            draft_record_for_vec = {
                "grievance_id": "PENDING",
                "complaint_text": draft["pii_masked_text"] if policy["identity_hiding"] else draft["normalized_english"],
                "category_id": draft["category_id"],
                "category": draft["category"],
                "subcategory": draft["subcategory"],
                "broad_location_taluka": draft["broad_location_taluka"],
                "data_origin": "LIVE_DEMO_SUBMISSION",
            }
            precomputed_vector, vec_db_row = self.rag.prepare_vector_payload(draft_record_for_vec)
            needs_vault = bool(effective_hide or vault_pii_flags)
            vault_payload = json.dumps(
                {
                    "original_text": draft["original_text"],
                    "citizen_name": clean_name,
                    "citizen_mobile": clean_mobile,
                    "citizen_email": clean_email,
                }
            )
            encrypted_raw_original = encrypt_pii_text(vault_payload) if needs_vault else ""

            # Steps 6-8 execute inside a single atomic DB transaction (rollback all on any failure)
            with self.store.transaction():
                grievance_id = self.store.next_grievance_id()

                # Step 6: Persist Grievance (masked text only), Encrypted PII Vault & Mock Work-Order
                s6_t = time.perf_counter()
                with observe_span(
                    "step-6-autonomous-routing-work-order",
                    as_type="tool",
                    input={
                        "grievance_id": grievance_id,
                        "department_id": policy["responsible_department_id"],
                        "priority": policy["effective_priority"],
                        "needs_vault": needs_vault,
                    },
                ) as s6_span:
                    record = self.store.insert_grievance(
                        {
                            "grievance_id": grievance_id,
                            "complaint_text": stored_complaint_text,
                            "original_text": stored_original_text,
                            "detected_language": draft["detected_language"],
                            "category_id": draft["category_id"],
                            "category": draft["category"],
                            "subcategory": draft["subcategory"],
                            "department_id": policy["responsible_department_id"],
                            "assigned_officer": policy["default_assignee"],
                            "broad_location_taluka": draft["broad_location_taluka"],
                            "broad_location_locality": draft["broad_location_locality"],
                            "submission_date": today_str,
                            "resolution_date": resolution_date,
                            "status": initial_status,
                            "resolution_text": resolution_text,
                            "citizen_feedback": "Not yet provided",
                            "priority": policy["effective_priority"],
                            "sla_days": policy["sla_days"],
                            "sensitive": policy["sensitive"],
                            "identity_hiding": policy["identity_hiding"],
                            "resolution_actor": resolution_actor,
                            "ai_auto_closed": ai_auto_closed,
                            "human_review_required": policy["human_review_required"],
                            "human_review_status": hr_status,
                            "confidence": draft["confidence"],
                            "related_grievance_ids": related_ids,
                            "pii_redacted_summary": redacted_summary,
                            "citizen_name": stored_name,
                            "citizen_mobile": stored_mobile,
                            "citizen_email": stored_email,
                            "hide_personal_details": effective_hide,
                            "tracking_token_hash": tracking_token_hash,
                            "citizen_user_id": citizen_user_id.strip(),
                            "citizen_email_hash": hash_citizen_email(clean_email),
                            "location_lat": live_loc["location_lat"],
                            "location_lng": live_loc["location_lng"],
                            "location_accuracy_m": live_loc["location_accuracy_m"],
                            "location_label": live_loc["location_label"],
                            "location_captured_at": live_loc["location_captured_at"],
                            "location_source": live_loc["location_source"],
                            "data_origin": "LIVE_DEMO_SUBMISSION",
                        }
                    )

                    # Bind final atomic grievance_id into precomputed vector row and persist encrypted PII vault if needed
                    self.store.upsert_vector_records([(grievance_id, *vec_db_row[1:])])
                    if needs_vault:
                        self.store.store_pii_vault(
                            grievance_id=grievance_id,
                            encrypted_original_text=encrypted_raw_original,
                            pii_detected=vault_pii_flags,
                        )

                    work_order = self.store.create_work_order(
                        {
                            "grievance_id": grievance_id,
                            "department_id": policy["responsible_department_id"],
                            "department_name": policy["responsible_department"],
                            "assignee": policy["default_assignee"],
                            "priority": policy["effective_priority"],
                            "summary": (
                                f"[CONFIDENTIAL HUMAN REVIEW] {draft['category']} in {draft['broad_location_taluka']}"
                                if policy["identity_hiding"]
                                else draft["structured_summary"]
                            ),
                            "status": (
                                "COMPLETED"
                                if ai_auto_closed
                                else ("AWAITING_HUMAN_OFFICER" if policy["human_review_required"] else "DISPATCHED_MOCK")
                            ),
                            "created_by": "JANSETU_AGENT_OFFICER",
                        }
                    )
                    s6_span.update(
                        output={
                            "grievance_id": grievance_id,
                            "work_order_id": work_order["work_order_id"],
                            "work_order_status": work_order["status"],
                            "department_name": policy["responsible_department"],
                            "pii_vault_stored": needs_vault,
                        }
                    )
                steps.append(
                    {
                        "step_no": 6,
                        "name": "Autonomous Routing & Work-Order Creation",
                        "tool": "store.insert_grievance + store.create_work_order",
                        "duration_ms": round((time.perf_counter() - s6_t) * 1000, 1),
                        "status": work_order["status"],
                        "output_summary": f"Created {grievance_id} & Work Order {work_order['work_order_id']} -> {policy['responsible_department']}.",
                    }
                )

                # Step 7: Simulated Mock Webhook & Notification Dispatch (never external)
                s7_t = time.perf_counter()
                with observe_span(
                    "step-7-department-notification-dispatch",
                    as_type="tool",
                    input={
                        "grievance_id": grievance_id,
                        "department_id": policy["responsible_department_id"],
                        "mock_webhook_id": policy["mock_webhook_id"],
                    },
                ) as s7_span:
                    notification = self.store.log_notification(
                        {
                            "grievance_id": grievance_id,
                            "department_id": policy["responsible_department_id"],
                            "channel": "Mock email + mock webhook (is_real_contact=False)",
                            "mock_webhook_id": policy["mock_webhook_id"],
                            "mock_email": policy["contact_email_demo"],
                            "payload": {
                                "grievance_id": grievance_id,
                                "work_order_id": work_order["work_order_id"],
                                "priority": policy["effective_priority"],
                                "sla_due_date": sla["due_date"],
                                "sensitive_masked": policy["identity_hiding"],
                                "human_review_required": policy["human_review_required"],
                                "has_exact_location": live_loc["has_exact_location"],
                                "related_cluster_ids": related_ids,
                            },
                        }
                    )
                    s7_span.update(
                        output={
                            "notification_id": notification["notification_id"],
                            "status": "SIMULATED_SENT",
                        }
                    )
                steps.append(
                    {
                        "step_no": 7,
                        "name": "Simulated Department & SLA Notification",
                        "tool": "store.log_notification",
                        "duration_ms": round((time.perf_counter() - s7_t) * 1000, 1),
                        "status": "SIMULATED_SENT",
                        "output_summary": f"Dispatched mock notification {notification['notification_id']} to {policy['mock_webhook_id']}.",
                    }
                )

                # Step 8: Immutable Audit Trail & Observability Trace Persistence
                s8_t = time.perf_counter()
                with observe_span(
                    "step-8-audit-and-trace-persistence",
                    as_type="tool",
                    input={
                        "grievance_id": grievance_id,
                        "internal_trace_id": trace_id,
                        "actor": actor,
                    },
                ) as s8_span:
                    audit_entry = self.store.append_audit_log(
                        actor=actor,
                        model_or_agent="JanSetu-OfficerAgent-v1",
                        confidence=draft["confidence"],
                        tool_action="AUTO_ROUTE_WITH_POLICY_GATE" if not policy["sensitive"] else "SENSITIVE_HUMAN_ESCALATION",
                        affected_record=grievance_id,
                        policy_rule=policy["policy_note"],
                        summary=(
                            f"Processed {draft['detected_language']} complaint ({channel}) -> {draft['category_id']} "
                            f"[{policy['execution_mode']}], linked={len(related_ids)}, WO={work_order['work_order_id']}"
                            f"{', exact_location=' + live_loc['location_source'] if live_loc['has_exact_location'] else ''}."
                        ),
                        trace_id=trace_id,
                    )
                    steps.append(
                        {
                            "step_no": 8,
                            "name": "Immutable Audit & Trace Logging",
                            "tool": "store.append_audit_log + store.save_trace",
                            "duration_ms": round((time.perf_counter() - s8_t) * 1000, 1),
                            "status": "LOGGED",
                            "output_summary": f"Recorded audit {audit_entry['audit_id']} & trace {trace_id}.",
                        }
                    )

                    total_latency = analysis["total_latency_ms"] + max(1, round((time.perf_counter() - t_exec) * 1000))
                    trace_obj = self.store.save_trace(
                        trace_id=trace_id,
                        grievance_id=grievance_id,
                        input_text="[PROTECTED]" if policy["identity_hiding"] else draft["pii_masked_text"],
                        detected_language=draft["detected_language"],
                        steps=steps,
                        total_latency_ms=total_latency,
                    )
                    s8_span.update(
                        output={
                            "audit_id": audit_entry["audit_id"],
                            "internal_trace_id": trace_id,
                            "total_latency_ms": total_latency,
                        }
                    )

            # Only update in-memory RAG and SLA indexes after the SQL transaction commits
            with observe_span(
                "step-8b-index-refresh-and-citizen-notify",
                as_type="tool",
                input={"grievance_id": grievance_id},
            ) as post_span:
                self.refresh_record(record, precomputed_vector=precomputed_vector)
                sla_latest = self.sla.assess_grievance_sla(record)

                # Dispatch citizen receipt notification (Email via SMTP if configured or simulated + SMS/In-App log)
                # Never persist secret tracking_token in citizen_notifications (returned only in submission receipt)
                citizen_notif = self.notifier.notify_grievance_update(
                    grievance=record,
                    event_type="GRIEVANCE_AUTO_RESOLVED" if ai_auto_closed else "GRIEVANCE_SUBMITTED",
                    subject=f"JanSetu Grievance {grievance_id} — {record['status']} ({policy['responsible_department']})",
                    message=(
                        f"Your grievance {grievance_id} ({draft['category']} — {draft['subcategory']}) has been registered "
                        f"with {policy['responsible_department']}. Current status: {record['status']}. "
                        f"Expected SLA due date: {sla_latest['due_date']}."
                    ),
                    raw_email=clean_email,
                    raw_mobile=clean_mobile,
                    background_tasks=background_tasks,
                )
                post_span.update(
                    output={
                        "sla_due_date": sla_latest["due_date"],
                        "citizen_notification_id": citizen_notif["notification_id"],
                        "citizen_channel": citizen_notif["channel"],
                        "citizen_delivery_status": citizen_notif["delivery_status"],
                    }
                )

            root_span.update(
                input={
                    "complaint_text": "[PROTECTED]" if policy["identity_hiding"] else draft["pii_masked_text"],
                    "taluka": draft["broad_location_taluka"],
                    "category_id": draft["category_id"],
                    "channel": channel,
                },
                output={
                    "grievance_id": grievance_id,
                    "internal_trace_id": trace_id,
                    "status": record["status"],
                    "work_order_id": work_order["work_order_id"],
                    "department_id": policy["responsible_department_id"],
                    "execution_mode": policy["execution_mode"],
                    "sensitive": policy["sensitive"],
                    "ai_auto_closed": ai_auto_closed,
                    "human_review_required": policy["human_review_required"],
                    "audit_id": audit_entry["audit_id"],
                    "total_latency_ms": total_latency,
                },
            )
            safe_score_trace(root_span, name="nlp_confidence", value=draft["confidence"])
            safe_score_trace(
                root_span,
                name="rag_avg_similarity",
                value=analysis["rag_synthesis"].get("avg_semantic_similarity", 0.0),
            )
            safe_score_trace(root_span, name="sla_delay_risk", value=sla_latest["delay_risk_score"])
            safe_score_trace(root_span, name="ai_auto_closed", value=1.0 if ai_auto_closed else 0.0)
            safe_score_trace(
                root_span,
                name="human_review_required",
                value=1.0 if policy["human_review_required"] else 0.0,
            )

        record_clean = dict(record)
        record_clean.pop("tracking_token_hash", None)

        return {
            "grievance": record_clean,
            "public_view": self.policy.redact_for_public(record),
            "tracking_token": tracking_token,
            "work_order": work_order,
            "notification": notification,
            "citizen_notification": citizen_notif,
            "audit_log": audit_entry,
            "trace": trace_obj,
            "analysis": {
                **analysis,
                "sla_forecast": sla_latest,
                "trace_steps": steps,
                "total_latency_ms": total_latency,
            },
        }

