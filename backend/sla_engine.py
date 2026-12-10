"""SLA Calculation, Delay Prediction & Proactive Breach Alert Engine."""

from __future__ import annotations

import threading
from collections import defaultdict
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional


def parse_ymd(val: str) -> Optional[date]:
    try:
        return datetime.strptime(val.strip(), "%Y-%m-%d").date()
    except (ValueError, AttributeError):
        return None


class SLAEngine:
    """Thread-safe SLA deadlines, historical breach statistics, and proactive risk alerts."""

    def __init__(self, grievances: List[Dict[str, Any]], reference_date: Optional[date] = None) -> None:
        self._lock = threading.RLock()
        self.reference_date = reference_date
        self._records_by_id: Dict[str, Dict[str, Any]] = {}
        self._cat_buckets: Dict[str, Dict[str, Dict[str, Any]]] = defaultdict(dict)
        self._dept_buckets: Dict[str, Dict[str, Dict[str, Any]]] = defaultdict(dict)
        self.category_stats: Dict[str, Dict[str, Any]] = {}
        self.department_stats: Dict[str, Dict[str, Any]] = {}
        self.refresh_stats(grievances)

    def _current_date(self, ref_date: Optional[date] = None) -> date:
        return ref_date or self.reference_date or date.today()

    def refresh_stats(self, grievances: List[Dict[str, Any]]) -> None:
        cat_buckets: Dict[str, Dict[str, Dict[str, Any]]] = defaultdict(dict)
        dept_buckets: Dict[str, Dict[str, Dict[str, Any]]] = defaultdict(dict)
        by_id: Dict[str, Dict[str, Any]] = {}

        for g in grievances:
            gid = g["grievance_id"]
            by_id[gid] = g
            cat_buckets[g["category_id"]][gid] = g
            dept_buckets[g["department_id"]][gid] = g

        new_cat = {k: self._compute_bucket_stats(list(v.values())) for k, v in cat_buckets.items()}
        new_dept = {k: self._compute_bucket_stats(list(v.values())) for k, v in dept_buckets.items()}
        with self._lock:
            self._records_by_id = by_id
            self._cat_buckets = cat_buckets
            self._dept_buckets = dept_buckets
            self.category_stats = new_cat
            self.department_stats = new_dept

    def upsert_record(self, grievance: Dict[str, Any]) -> None:
        """Incrementally update category and department SLA stats in O(bucket_size) without scanning all records."""
        with self._lock:
            gid = grievance["grievance_id"]
            prev = self._records_by_id.get(gid)
            self._records_by_id[gid] = grievance
            affected_cats = {grievance["category_id"]}
            affected_depts = {grievance["department_id"]}
            if prev:
                if prev["category_id"] != grievance["category_id"]:
                    self._cat_buckets[prev["category_id"]].pop(gid, None)
                    affected_cats.add(prev["category_id"])
                if prev["department_id"] != grievance["department_id"]:
                    self._dept_buckets[prev["department_id"]].pop(gid, None)
                    affected_depts.add(prev["department_id"])

            self._cat_buckets[grievance["category_id"]][gid] = grievance
            self._dept_buckets[grievance["department_id"]][gid] = grievance

            for cid in affected_cats:
                self.category_stats[cid] = self._compute_bucket_stats(
                    list(self._cat_buckets[cid].values())
                )
            for did in affected_depts:
                self.department_stats[did] = self._compute_bucket_stats(
                    list(self._dept_buckets[did].values())
                )

    def get_department_stats_snapshot(self) -> Dict[str, Dict[str, Any]]:
        with self._lock:
            return {k: dict(v) for k, v in self.department_stats.items()}

    def _compute_bucket_stats(self, rows: List[Dict[str, Any]]) -> Dict[str, Any]:
        resolved_durations: List[int] = []
        breached_count = 0
        open_count = 0

        for r in rows:
            if r["status"] in {"Submitted", "In Progress"}:
                open_count += 1
                continue
            sub_d = parse_ymd(r.get("submission_date", ""))
            res_d = parse_ymd(r.get("resolution_date", ""))
            if sub_d and res_d:
                days = max(1, (res_d - sub_d).days)
                resolved_durations.append(days)
                if days > int(r.get("sla_days", 5)):
                    breached_count += 1

        resolved_total = len(resolved_durations)
        breach_rate = (breached_count / resolved_total) if resolved_total else 0.35
        avg_days = (sum(resolved_durations) / resolved_total) if resolved_total else 5.0
        return {
            "total_cases": len(rows),
            "open_cases": open_count,
            "resolved_cases": resolved_total,
            "historical_breaches": breached_count,
            "historical_breach_rate": round(breach_rate, 3),
            "avg_resolution_days": round(avg_days, 2),
        }

    def assess_grievance_sla(self, grievance: Dict[str, Any], ref_date: Optional[date] = None) -> Dict[str, Any]:
        today = self._current_date(ref_date)
        sub_d = parse_ymd(grievance.get("submission_date", "")) or today
        sla_days = max(1, int(grievance.get("sla_days", 5)))
        due_d = sub_d + timedelta(days=sla_days)

        with self._lock:
            cat_stat = dict(self.category_stats.get(grievance["category_id"], {}))
            dept_stat = dict(self.department_stats.get(grievance["department_id"], {}))
        hist_breach = float(cat_stat.get("historical_breach_rate", 0.4))
        dept_open = int(dept_stat.get("open_cases", 10))
        avg_res = float(cat_stat.get("avg_resolution_days", sla_days))

        status = grievance.get("status", "Submitted")
        if status in {"Closed", "Resolved"}:
            res_d = parse_ymd(grievance.get("resolution_date", ""))
            if res_d is None:
                return {
                    "due_date": due_d.isoformat(),
                    "days_elapsed": None,
                    "days_remaining": None,
                    "sla_state": "RESOLVED_DATE_MISSING",
                    "delay_risk_score": 0.0,
                    "predicted_resolution_days": None,
                    "historical_breach_rate": hist_breach,
                }
            actual_days = max(1, (res_d - sub_d).days)
            breached = actual_days > sla_days
            return {
                "due_date": due_d.isoformat(),
                "days_elapsed": actual_days,
                "days_remaining": sla_days - actual_days,
                "sla_state": "BREACHED_HISTORICAL" if breached else "MET",
                "delay_risk_score": 1.0 if breached else 0.0,
                "predicted_resolution_days": actual_days,
                "historical_breach_rate": hist_breach,
            }

        days_elapsed = max(0, (today - sub_d).days)
        days_remaining = (due_d - today).days
        elapsed_ratio = days_elapsed / sla_days

        # Combine elapsed time urgency + historical category breach rate + department backlog pressure
        backlog_factor = min(0.25, dept_open / 120.0)
        time_factor = min(0.65, max(0.0, elapsed_ratio * 0.55))
        risk_score = min(0.99, round(0.35 * hist_breach + time_factor + backlog_factor, 2))

        if days_remaining < 0:
            sla_state = "BREACHED"
            risk_score = max(risk_score, 0.96)
        elif days_remaining <= 1 or elapsed_ratio >= 0.75:
            sla_state = "APPROACHING_BREACH"
            risk_score = max(risk_score, 0.78)
        elif risk_score >= 0.65 or avg_res > sla_days:
            sla_state = "HIGH_DELAY_RISK"
        else:
            sla_state = "ON_TRACK"

        return {
            "due_date": due_d.isoformat(),
            "days_elapsed": days_elapsed,
            "days_remaining": days_remaining,
            "sla_state": sla_state,
            "delay_risk_score": risk_score,
            "predicted_resolution_days": round(max(avg_res, sla_days * (0.8 + risk_score * 0.6)), 1),
            "historical_breach_rate": hist_breach,
        }

    def get_proactive_alerts(
        self, grievances: List[Dict[str, Any]], limit: int = 40
    ) -> Dict[str, Any]:
        alerts: List[Dict[str, Any]] = []
        counts = {"BREACHED": 0, "APPROACHING_BREACH": 0, "HIGH_DELAY_RISK": 0, "ON_TRACK": 0}

        for g in grievances:
            if g.get("status") not in {"Submitted", "In Progress"}:
                continue
            sla = self.assess_grievance_sla(g)
            state = sla["sla_state"]
            counts[state] = counts.get(state, 0) + 1
            if state in {"BREACHED", "APPROACHING_BREACH", "HIGH_DELAY_RISK"}:
                alerts.append(
                    {
                        "grievance_id": g["grievance_id"],
                        "category_id": g["category_id"],
                        "category": g["category"],
                        "subcategory": g["subcategory"],
                        "department_id": g["department_id"],
                        "department_name": g.get("department_name", g["department_id"]),
                        "taluka": g["broad_location_taluka"],
                        "priority": g["priority"],
                        "status": g["status"],
                        "sensitive": g["sensitive"],
                        "identity_hiding": g["identity_hiding"],
                        "submission_date": g["submission_date"],
                        "sla_days": g["sla_days"],
                        **sla,
                        "recommended_action": (
                            "Immediate escalation to department nodal officer"
                            if state == "BREACHED"
                            else (
                                "Proactive pre-breach reminder & fast-track queue"
                                if state == "APPROACHING_BREACH"
                                else "Rebalance department workload before SLA slips"
                            )
                        ),
                    }
                )

        priority_rank = {"CRITICAL": 0, "HIGH": 1, "MEDIUM": 2, "LOW": 3}
        state_rank = {"BREACHED": 0, "APPROACHING_BREACH": 1, "HIGH_DELAY_RISK": 2}
        alerts.sort(
            key=lambda a: (
                state_rank.get(a["sla_state"], 3),
                priority_rank.get(a["priority"], 4),
                -a["delay_risk_score"],
            )
        )
        return {
            "reference_date": self._current_date().isoformat(),
            "summary_counts": counts,
            "alerts": alerts[:limit],
        }

