"""Dynamic Policy Gate Engine driven strictly by grievance_category_master.csv."""

from __future__ import annotations

from typing import Any, Dict, List


CONFIDENCE_AUTO_THRESHOLD = 0.72


class PolicyGateEngine:
    """Enforces Hackathon safety rules dynamically from Category Master flags."""

    def __init__(self, category_by_id: Dict[str, Dict[str, Any]], department_by_id: Dict[str, Dict[str, Any]]) -> None:
        self.category_by_id = category_by_id
        self.department_by_id = department_by_id

    def evaluate(
        self,
        category_id: str,
        confidence: float,
        urgency_signals: List[str],
        duplicate_info: Dict[str, Any],
    ) -> Dict[str, Any]:
        cat = self.category_by_id.get(category_id)
        if not cat:
            raise ValueError(f"Unknown category_id: {category_id}")

        dept = self.department_by_id.get(cat["responsible_department_id"], {})
        sensitive = bool(cat["sensitive"])
        identity_hiding = bool(cat["identity_hiding"])
        auto_resolution_allowed = bool(cat["auto_resolution_allowed"])

        triggered_gates: List[Dict[str, Any]] = []
        human_review_required = False
        allow_autonomous_routing = True
        allow_auto_close = False

        # Gate 1: Sensitive / Identity-Hiding Hard Gate (read dynamically from Category Master)
        if sensitive or identity_hiding or not auto_resolution_allowed:
            human_review_required = True
            allow_auto_close = False
            triggered_gates.append(
                {
                    "gate_id": "GATE_SENSITIVE_MANDATORY_HUMAN",
                    "status": "BLOCKED_AUTO_CLOSE",
                    "rule": "Category Master sensitive=True / identity_hiding=True / auto_resolution_allowed=False",
                    "effect": (
                        f"Mandatory human officer review enforced. Routed to {cat['responsible_department']} "
                        f"with identity hiding active. AI auto-close strictly forbidden."
                    ),
                }
            )
        else:
            triggered_gates.append(
                {
                    "gate_id": "GATE_SENSITIVE_CHECK",
                    "status": "PASSED",
                    "rule": "Category Master sensitive=False & auto_resolution_allowed=True",
                    "effect": "Eligible for autonomous routing and policy-compliant workflow execution.",
                }
            )

        # Gate 2: Confidence & Ambiguity Gate
        if confidence < CONFIDENCE_AUTO_THRESHOLD:
            human_review_required = True
            triggered_gates.append(
                {
                    "gate_id": "GATE_CONFIDENCE_THRESHOLD",
                    "status": "HELD_FOR_HUMAN_REVIEW",
                    "rule": f"Model confidence {confidence:.2f} < threshold {CONFIDENCE_AUTO_THRESHOLD:.2f}",
                    "effect": "AI recommendation generated; officer verification required before final dispatch.",
                }
            )
        else:
            triggered_gates.append(
                {
                    "gate_id": "GATE_CONFIDENCE_THRESHOLD",
                    "status": "PASSED",
                    "rule": f"Model confidence {confidence:.2f} >= threshold {CONFIDENCE_AUTO_THRESHOLD:.2f}",
                    "effect": "Routing confidence verified.",
                }
            )

        # Gate 3: Non-Rejection & No Legal Liability Determination Guardrail
        triggered_gates.append(
            {
                "gate_id": "GATE_NON_REJECTION_NO_LIABILITY",
                "status": "ENFORCED",
                "rule": "Never automatically reject a grievance or determine legal liability.",
                "effect": "Grievance preserved in active redressal pipeline; AI outputs marked as advisory.",
            }
        )

        # Gate 4: Duplicate Preservation Rule
        if duplicate_info.get("duplicate_detected"):
            triggered_gates.append(
                {
                    "gate_id": "GATE_NO_SILENT_MERGE",
                    "status": "LINKED_PRESERVED",
                    "rule": "Never silently merge duplicates; preserve every grievance_id and history.",
                    "effect": f"Linked to {duplicate_info['cluster_size']} related case(s) without merging.",
                }
            )

        # Determine priority (elevate to HIGH if non-critical routine case has strong urgency signals)
        priority = cat["default_priority"]
        if urgency_signals and priority in {"LOW", "MEDIUM"}:
            priority = "HIGH"

        # Routine eligible cases can execute autonomous dispatch (routing + mock work order + mock webhook)
        # Sensitive cases still route immediately to the protected authorised human cell, with status awaiting human officer review
        execution_mode = (
            "MANDATORY_HUMAN_REVIEW_ROUTED"
            if sensitive
            else ("HUMAN_VERIFICATION_SUGGESTED" if human_review_required else "AUTONOMOUS_DISPATCH")
        )

        return {
            "category_id": category_id,
            "sensitive": sensitive,
            "identity_hiding": identity_hiding,
            "auto_resolution_allowed": auto_resolution_allowed,
            "human_review_required": human_review_required,
            "allow_autonomous_routing": allow_autonomous_routing,
            "allow_auto_close": allow_auto_close,
            "execution_mode": execution_mode,
            "effective_priority": priority,
            "sla_days": cat["sla_days"],
            "responsible_department_id": cat["responsible_department_id"],
            "responsible_department": cat["responsible_department"],
            "default_assignee": cat["default_assignee"],
            "mock_webhook_id": dept.get("mock_webhook_id", ""),
            "contact_email_demo": dept.get("contact_email_demo", ""),
            "is_real_contact": dept.get("is_real_contact", False),
            "policy_note": cat["policy_note"],
            "triggered_gates": triggered_gates,
        }

    @staticmethod
    def redact_for_public(grievance: Dict[str, Any]) -> Dict[str, Any]:
        """Never expose PII, citizen contacts, raw original text, or sensitive/exact locations in public dashboards."""
        public = dict(grievance)
        public.pop("tracking_token_hash", None)
        public.pop("citizen_user_id", None)
        public.pop("citizen_email_hash", None)
        public["original_text"] = "[REDACTED FOR PRIVACY]"
        if public.get("citizen_name"):
            public["citizen_name"] = "[PROTECTED]"
        if public.get("citizen_mobile"):
            public["citizen_mobile"] = "[PROTECTED]"
        if public.get("citizen_email"):
            public["citizen_email"] = "[PROTECTED]"

        has_exact_loc = public.get("location_lat") is not None and public.get("location_lng") is not None
        public["has_exact_location"] = has_exact_loc
        public["location_lat"] = None
        public["location_lng"] = None
        public["location_accuracy_m"] = None
        public["location_captured_at"] = ""
        public["location_source"] = ""

        if public.get("identity_hiding") or public.get("sensitive"):
            public["complaint_text"] = (
                public.get("pii_redacted_summary")
                or f"[PROTECTED] {public.get('category', 'Sensitive')} concern under confidential human review."
            )
            public["broad_location_locality"] = "[PROTECTED-LOCALITY]"
            public["assigned_officer"] = "Authorised Confidential Review Cell"
            public["location_label"] = "[PROTECTED-LOCATION]" if has_exact_loc else ""
        else:
            public["complaint_text"] = public.get("pii_redacted_summary") or public["complaint_text"]
            public["location_label"] = "[SHARED WITH ASSIGNED OFFICER]" if has_exact_loc else ""
        return public

