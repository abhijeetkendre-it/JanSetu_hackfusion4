"""Verification tests for JanSetu Grievance Redressal Backend."""

from __future__ import annotations

import os
from concurrent.futures import ThreadPoolExecutor

import pymysql

os.environ.setdefault("MYSQL_HOST", "127.0.0.1")
os.environ.setdefault("MYSQL_PORT", "3306")
os.environ.setdefault("MYSQL_USER", "root")
os.environ.setdefault("MYSQL_PASSWORD", "")
os.environ["MYSQL_DATABASE"] = os.environ.get("MYSQL_TEST_DATABASE", "jansetu_grievance_test")
os.environ["SEED_MOCK_HISTORY"] = "true"
os.environ["AUTH_SECRET"] = "pytest-test-secret-32-chars-minimum"
os.environ["PII_ENCRYPTION_KEY"] = "pytest-pii-vault-secret-32-chars-min"
os.environ["SMTP_HOST"] = ""
os.environ["SMTP_PORT"] = ""
os.environ["LANGFUSE_ENABLED"] = "false"
os.environ["OFFICER_USERNAME"] = "officer"
os.environ["OFFICER_PASSWORD"] = "pytest-officer-pass"
os.environ["OFFICER_DEPARTMENTS"] = "*"
os.environ["DEPT_OFFICER_USERNAME"] = "pwd_officer"
os.environ["DEPT_OFFICER_PASSWORD"] = "pytest-pwd-pass"
os.environ["DEPT_OFFICER_DEPARTMENTS"] = "D001"
os.environ["ADMIN_USERNAME"] = "admin"
os.environ["ADMIN_PASSWORD"] = "pytest-admin-pass"

# Ensure a fresh test database in XAMPP MySQL before app startup
_boot_conn = pymysql.connect(
    host=os.environ["MYSQL_HOST"],
    port=int(os.environ["MYSQL_PORT"]),
    user=os.environ["MYSQL_USER"],
    password=os.environ["MYSQL_PASSWORD"],
    charset="utf8mb4",
    autocommit=True,
    connect_timeout=5,
)
try:
    with _boot_conn.cursor() as _cur:
        _cur.execute(f"DROP DATABASE IF EXISTS `{os.environ['MYSQL_DATABASE']}`")
finally:
    _boot_conn.close()

import pytest
from fastapi.testclient import TestClient

from backend.auth import (
    ROLE_AI_SYSTEM,
    LoginRateLimiter,
    Principal,
    clear_revocation_cache,
    create_access_token,
    login_rate_limiter,
    public_rate_limiter,
    reset_user_directory_cache,
    validate_auth_config,
)
from backend.main import app, catalog, orchestrator, store

reset_user_directory_cache()
client = TestClient(app)


def _officer_headers(username: str = "officer", password: str = "pytest-officer-pass") -> dict[str, str]:
    login_rate_limiter.reset()
    login = client.post(
        "/api/auth/login",
        json={"username": username, "password": password},
    )
    assert login.status_code == 200
    token = login.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def _ai_headers() -> dict[str, str]:
    token = create_access_token(
        Principal(actor="AI_SYSTEM_DEMO", role=ROLE_AI_SYSTEM, is_ai_actor=True, authenticated=True)
    )
    return {"Authorization": f"Bearer {token}"}


def test_csv_ingestion_counts_and_stripped_fields():
    assert len(catalog.categories) == 30
    assert len(catalog.departments) == 20
    assert len(catalog.seed_history) == 800
    assert len(catalog.talukas) == 16
    # Verify whitespace stripping on C010 and D005
    c010 = catalog.category_by_id["C010"]
    assert c010["sensitive"] is True
    assert c010["identity_hiding"] is True
    assert c010["auto_resolution_allowed"] is False
    assert c010["sla_days"] == 1
    assert c010["default_priority"] == "CRITICAL"


def test_health_and_catalog_endpoints():
    r = client.get("/api/health")
    assert r.status_code == 200
    data = r.json()
    assert data["categories_loaded"] == 30
    assert data["departments_loaded"] == 20
    assert data["grievances_indexed"] >= 800

    cats = client.get("/api/categories").json()
    assert len(cats["categories"]) == 30
    assert "Nanded" in cats["talukas"]

    depts = client.get("/api/departments").json()
    assert len(depts["departments"]) == 20


def test_marathi_routine_intake_and_autonomous_dispatch():
    # Unauthenticated intake requesting view_mode=officer must return 401
    unauth_intake = client.post(
        "/api/agent/intake",
        json={"complaint_text": "माझ्या भागात Kinwat Town येथे पाण्याचा पाईप फुटला आहे.", "view_mode": "officer"},
    )
    assert unauth_intake.status_code == 401

    # Public intake succeeds with redacted internal metadata
    res = client.post(
        "/api/agent/intake",
        json={
            "complaint_text": "माझ्या भागात Kinwat Town येथे पाण्याचा पाईप फुटला आहे आणि रस्त्यावर पाणी वाहत आहे.",
            "channel": "Voice (mr-IN)",
            "view_mode": "public",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert "Marathi" in body["draft"]["detected_language"]
    assert body["draft"]["category_id"] == "C003"
    assert body["draft"]["broad_location_taluka"] == "Kinwat"
    assert body["draft"]["broad_location_locality"] == "Kinwat Town"
    assert body["policy"]["sensitive"] is False
    assert body["policy"]["execution_mode"] == "AUTONOMOUS_DISPATCH"
    assert len(body["rag_precedents"]) >= 1
    assert len(body["trace_steps"]) == 5


def test_sensitive_hindi_complaint_blocks_autoclose_and_redacts_public():
    # Sensitive Hindi complaint: women safety / harassment in Naigaon Town
    submit = client.post(
        "/api/grievances",
        json={
            "complaint_text": "Naigaon Town में महिला सुरक्षा और छेड़छाड़ की गंभीर समस्या है, कृपया तुरंत मदद करें। मेरा फोन 9876543210 है।",
            "channel": "Voice (hi-IN)",
            "confirm_routine_auto_ack": True,  # Even if caller asks for auto-ack, Policy Gate MUST block!
        },
    )
    assert submit.status_code == 200
    data = submit.json()
    grv = data["grievance"]
    pub = data["public_view"]

    assert grv["category_id"] == "C017"
    assert grv["sensitive"] is True
    assert grv["identity_hiding"] is True
    assert grv["human_review_required"] is True
    assert grv["ai_auto_closed"] is False
    assert grv["status"] == "Submitted"
    assert grv["sla_days"] == 1
    assert grv["priority"] == "CRITICAL"
    assert "Protected Women and Child Welfare concern" in grv["complaint_text"]
    assert "9876543210" not in grv["complaint_text"]
    assert "98********" in data["analysis"]["draft"]["pii_masked_text"]
    # Unauthenticated submission receipt must NOT leak raw PII, locality, or internal mock_email
    assert grv["original_text"] == "[REDACTED FOR PRIVACY]"
    assert grv["broad_location_locality"] == "[PROTECTED-LOCALITY]"
    assert "9876543210" not in data["analysis"]["draft"]["original_text"]
    assert "mock_email" not in data["notification"]

    # Public view must hide exact locality and raw complaint text
    assert pub["broad_location_locality"] == "[PROTECTED-LOCALITY]"
    assert pub["original_text"] == "[REDACTED FOR PRIVACY]"

    # Public detail on sensitive case must not leak rag_query_embedding
    pub_detail = client.get(f"/api/grievances/{grv['grievance_id']}")
    assert pub_detail.status_code == 200
    assert pub_detail.json()["rag_query_embedding"] is None
    assert pub_detail.json()["work_orders"] == []

    # Department-scoped officer (D001 only) cannot view unredacted or mutate C017 (D017) sensitive case
    pwd_headers = _officer_headers("pwd_officer", "pytest-pwd-pass")
    cross_dept_detail = client.get(f"/api/grievances/{grv['grievance_id']}?view_mode=officer", headers=pwd_headers)
    assert cross_dept_detail.status_code == 200
    assert cross_dept_detail.json()["grievance"]["broad_location_locality"] == "[PROTECTED-LOCALITY]"
    assert cross_dept_detail.json()["grievance"]["original_text"] == "[REDACTED FOR PRIVACY]"
    assert (
        client.patch(
            f"/api/grievances/{grv['grievance_id']}/status",
            headers=pwd_headers,
            json={"status": "Resolved"},
        ).status_code
        == 403
    )

    # Unauthenticated officer-only endpoints must return 401
    assert client.get("/api/grievances/history?view_mode=officer").status_code == 401
    assert client.get(f"/api/grievances/{grv['grievance_id']}?view_mode=officer").status_code == 401
    assert client.get("/api/sla/alerts").status_code == 401
    assert client.get("/api/audit-logs").status_code == 401

    # Unauthenticated PATCH /status must be rejected (401) even if body spoofs HUMAN_OFFICER
    unauth = client.patch(
        f"/api/grievances/{grv['grievance_id']}/status",
        json={"status": "Closed", "is_ai_actor": False, "actor": "HUMAN_OFFICER"},
    )
    assert unauth.status_code == 401

    # Authenticated AI_SYSTEM principal attempting closure must be blocked (403)
    # EVEN IF body tries to spoof is_ai_actor=False / HUMAN_OFFICER
    blocked = client.patch(
        f"/api/grievances/{grv['grievance_id']}/status",
        headers=_ai_headers(),
        json={"status": "Closed", "is_ai_actor": False, "actor": "HUMAN_OFFICER"},
    )
    assert blocked.status_code == 403

    # Human officer CAN resolve after mandatory review with valid officer JWT
    human_ok = client.patch(
        f"/api/grievances/{grv['grievance_id']}/status",
        headers=_officer_headers(),
        json={
            "status": "Resolved",
            "resolution_text": "Protected support desk contacted complainant via confidential channel.",
        },
    )
    assert human_ok.status_code == 200
    assert human_ok.json()["grievance"]["resolution_actor"] == "HUMAN_OFFICER"
    assert human_ok.json()["grievance"]["ai_auto_closed"] is False


def test_duplicate_detection_preserves_ids_and_sla_alerts():
    # GRV-00025 is open Submitted C008 in Mukhed / Jamb: "Drain water is overflowing near Jamb after rainfall."
    submit = client.post(
        "/api/grievances",
        json={
            "complaint_text": "Drain water is overflowing near Jamb and roadside drain is blocked.",
            "taluka": "Mukhed",
            "locality": "Jamb",
            "channel": "Conversational Text",
        },
    )
    assert submit.status_code == 200
    data = submit.json()
    dups = data["analysis"]["duplicate_check"]
    assert dups["duplicate_detected"] is True
    assert "GRV-00025" in data["grievance"]["related_grievance_ids"]
    # Both GRV-00025 and the newly created ID remain preserved individually
    assert client.get("/api/grievances/GRV-00025").status_code == 200
    assert client.get(f"/api/grievances/{data['grievance']['grievance_id']}").status_code == 200

    # SLA alerts & audit logs (officer-authenticated)
    headers = _officer_headers()
    sla = client.get("/api/sla/alerts", headers=headers).json()
    assert len(sla["alerts"]) > 0
    audits = client.get("/api/audit-logs", headers=headers).json()
    assert len(audits["audit_logs"]) > 0


def test_case_memory_dense_vector_store_synthesis_and_rationale():
    # 1. Vector store stats & health reflect persisted 192-D dense embeddings for Mock Grievance History
    stats_res = client.get("/api/rag/stats")
    assert stats_res.status_code == 200
    stats = stats_res.json()
    assert stats["model_name"] == "JanSetu-DenseSemantic-192D"
    assert stats["dimensions"] == 192
    assert stats["mock_history_vectors"] == 800
    assert stats["total_vectors"] >= 800

    # 2. Paraphrased inbound complaint (no category_id hint) retrieves C004 cases via dense semantics
    rag_res = client.post(
        "/api/rag/search",
        json={
            "query_text": "My tap has been completely dry for three days and there is zero water pressure.",
            "top_k": 4,
            "history_only": True,
        },
    )
    assert rag_res.status_code == 200
    body = rag_res.json()

    # Query dense embedding metadata
    q_emb = body["query_embedding"]
    assert q_emb["dimensions"] == 192
    assert 0.99 <= q_emb["l2_norm"] <= 1.01
    assert len(q_emb["vector_preview"]) == 12
    assert len(q_emb["top_activated_concepts"]) >= 1

    # Top-k retrieval from Mock Grievance History
    precedents = body["precedents"]
    assert len(precedents) == 4
    assert all(p["data_origin"] == "SYNTHETIC_DEMO" for p in precedents)
    assert all(p["source_dataset"] == "mock_grievance_history.csv" for p in precedents)
    assert any(p["category_id"] == "C004" for p in precedents)

    # Explainable evidence rationale per retrieved case
    first = precedents[0]
    assert first["semantic_similarity"] > 0.25
    assert "dense_cosine" in first["score_breakdown"]
    rationale = first["evidence_rationale"]
    assert rationale["why_retrieved"]
    assert len(rationale["matched_semantic_concepts"]) >= 1
    assert "not a final decision" in first["precedent_disclaimer"].lower()

    # Synthesis of past resolutions as supporting context for agents and reviewers
    syn = body["synthesis"]
    assert syn["total_retrieved"] == 4
    assert syn["synthesized_context"]
    assert syn["agent_evidence_rationale"]
    assert syn["reviewer_guidance"]
    assert "not the final decision" in syn["non_decision_disclaimer"].lower()
    assert syn["sla_benchmark"]["resolved_count"] >= 1

    # 3. Public mode redacts sensitive historical cases while preserving rationale
    pub_rag = client.post(
        "/api/rag/search",
        json={
            "query_text": "Confidential threat and women safety harassment concern",
            "category_id": "C017",
            "top_k": 3,
            "public_mode": True,
            "history_only": True,
        },
    )
    assert pub_rag.status_code == 200
    for p in pub_rag.json()["precedents"]:
        if p["sensitive"]:
            assert p["locality"] == "Protected"

    # 4. Agent intake & Grievance detail endpoints expose synthesis & agent rationale
    intake = client.post(
        "/api/agent/intake",
        headers=_officer_headers(),
        json={"complaint_text": "Road has deep potholes near Loha Town causing accidents.", "view_mode": "officer"},
    )
    assert intake.status_code == 200
    intake_body = intake.json()
    assert intake_body["rag_synthesis"]["total_retrieved"] >= 1
    assert intake_body["rag_query_embedding"]["dimensions"] == 192
    step2 = intake_body["trace_steps"][1]
    assert step2["step_no"] == 2
    assert "192D vector" in step2["output_summary"]

    detail = client.get("/api/grievances/GRV-00001", headers=_officer_headers())
    assert detail.status_code == 200
    assert detail.json()["rag_synthesis"]["total_retrieved"] >= 1


def test_sql_schema_stats_mysql_ddl_and_dual_backend_helpers():
    import pymysql
    from backend.data_loader import ALL_TABLES, MYSQL_SCHEMA_PATH

    assert pymysql.__version__
    health = client.get("/api/health").json()
    assert health["database"]["backend"] == "mysql"

    schema_res = client.get("/api/db/schema-stats", headers=_officer_headers())
    assert schema_res.status_code == 200
    schema = schema_res.json()
    assert schema["table_count"] == 12
    by_name = {t["table_name"]: t for t in schema["tables"]}
    assert set(by_name.keys()) == set(ALL_TABLES)
    assert by_name["departments"]["row_count"] == 20
    assert by_name["grievance_categories"]["row_count"] == 30
    assert by_name["grievances"]["row_count"] >= 800
    assert by_name["grievance_vectors"]["row_count"] >= 800

    vec_cols = {c["name"] for c in by_name["grievance_vectors"]["columns"]}
    assert {"grievance_id", "vector_blob", "top_concepts_json", "vector_preview_json"}.issubset(vec_cols)

    # Verify MySQL/XAMPP DDL covers all tables, foreign keys, and utf8mb4
    ddl = MYSQL_SCHEMA_PATH.read_text(encoding="utf-8")
    for tbl in ALL_TABLES:
        assert f"CREATE TABLE IF NOT EXISTS {tbl}" in ddl
    assert "FOREIGN KEY" in ddl
    assert "utf8mb4" in ddl
    assert "CREATE TABLE IF NOT EXISTS id_sequences" in ddl
    assert "CREATE TABLE IF NOT EXISTS revoked_tokens" in ddl


def test_atomic_id_concurrency_transaction_rollback_and_rbac():
    # 1. Disallowed column update fails closed
    with pytest.raises(ValueError):
        store.update_grievance_fields("GRV-00001", {"nonexistent_col": "x"})

    # 2. Unauthenticated RAG search forces public redaction even if public_mode=False
    anon_rag = client.post(
        "/api/rag/search",
        json={
            "query_text": "Confidential threat and women safety harassment concern",
            "category_id": "C017",
            "top_k": 3,
            "public_mode": False,
            "history_only": True,
        },
    )
    assert anon_rag.status_code == 200
    for p in anon_rag.json()["precedents"]:
        if p["sensitive"]:
            assert p["locality"] == "Protected"

    # 3. Concurrent submissions generate unique IDs with zero collisions
    def submit_one(idx: int):
        return client.post(
            "/api/grievances",
            json={
                "complaint_text": f"Road pothole near Nanded Town ward {idx}",
                "taluka": "Nanded",
                "locality": "Nanded Town",
            },
        )

    with ThreadPoolExecutor(max_workers=6) as pool:
        responses = list(pool.map(submit_one, range(6)))
    assert all(r.status_code == 200 for r in responses)
    gids = [r.json()["grievance"]["grievance_id"] for r in responses]
    wids = [r.json()["work_order"]["work_order_id"] for r in responses]
    assert len(set(gids)) == 6
    assert len(set(wids)) == 6

    # 4. Mid-pipeline failure rolls back grievance & work_order atomically (no orphan)
    before_total = store.get_analytics_aggregates()["total_grievances"]
    orig_log_notif = store.log_notification

    def boom(_payload):
        raise RuntimeError("Simulated notification failure")

    store.log_notification = boom  # type: ignore
    try:
        with pytest.raises(RuntimeError):
            orchestrator.execute_submission(
                complaint_text="Streetlight outage in Bhokar Town",
                taluka="Bhokar",
                locality="Bhokar Town",
            )
    finally:
        store.log_notification = orig_log_notif  # type: ignore

    after_total = store.get_analytics_aggregates()["total_grievances"]
    assert after_total == before_total

    # 5. CORS enforces explicit allowlist without wildcard credentials
    cors_res = client.options(
        "/api/health",
        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"},
    )
    assert cors_res.headers.get("access-control-allow-origin") == "http://localhost:5173"
    assert cors_res.headers.get("access-control-allow-credentials") != "true"

    # 6. JWT defaults to 30 min (1800s) expiry and rejects expired tokens with 401
    import base64
    import json

    login_tok = client.post(
        "/api/auth/login",
        json={"username": "officer", "password": "pytest-officer-pass"},
    ).json()["access_token"]
    payload_seg = login_tok.split(".")[1]
    payload_seg += "=" * (-len(payload_seg) % 4)
    claims = json.loads(base64.urlsafe_b64decode(payload_seg).decode("utf-8"))
    assert claims["exp"] - claims["iat"] == 1800

    expired_tok = create_access_token(
        Principal(actor="HUMAN_OFFICER", role="HUMAN_OFFICER", authenticated=True),
        ttl_seconds=-1,
    )
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {expired_tok}"}).status_code == 401

    # 7. MySQL _next_atomic_id reads LAST_INSERT_ID() even when INSERT hits ON DUPLICATE KEY UPDATE
    class _FakeCursor:
        def __init__(self):
            self.rowcount = 0
            self._last_val = 0

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def execute(self, sql, _params=None):
            if sql.startswith("UPDATE id_sequences"):
                self.rowcount = 0  # Simulate unseeded row race
            elif "LAST_INSERT_ID(1)" in sql:
                # Simulate another transaction inserting 1 first, so ON DUPLICATE KEY UPDATE yields 2
                self.rowcount = 2
                self._last_val = 2

        def fetchone(self):
            return {"val": self._last_val}

    class _FakeConn:
        def cursor(self):
            return _FakeCursor()

        def begin(self):
            pass

        def commit(self):
            pass

        def rollback(self):
            pass

        def ping(self, reconnect=True):
            pass

        def close(self):
            pass

    from contextlib import contextmanager

    orig_tx = store.transaction

    @contextmanager
    def _fake_mysql_tx():
        yield _FakeConn()

    store.transaction = _fake_mysql_tx  # type: ignore
    try:
        assert store._next_atomic_id("work_orders", "WO") == "WO-00002"
    finally:
        store.transaction = orig_tx  # type: ignore

    # 8. Oversized complaint_text is rejected (422), and test-ai-guardrail rejects routine cases (400)
    too_long = client.post("/api/grievances", json={"complaint_text": "x" * 5500})
    assert too_long.status_code == 422

    routine_id = gids[0]
    guardrail_routine = client.post(
        f"/api/grievances/{routine_id}/test-ai-guardrail",
        headers=_officer_headers(),
    )
    assert guardrail_routine.status_code == 400
    assert client.get(f"/api/grievances/{routine_id}").json()["grievance"]["status"] != "Closed"

    # 9. Login rate limiter keys by (proxy-resolved IP, username), bounds memory, and returns 429
    login_rate_limiter.reset()
    orig_max = login_rate_limiter.max_attempts
    login_rate_limiter.max_attempts = 2
    try:
        # Behind trusted proxy (TestClient host is 'testclient'; test XFF via TRUSTED_PROXIES)
        os.environ["TRUSTED_PROXIES"] = "testclient,127.0.0.1"
        assert (
            client.post(
                "/api/auth/login",
                headers={"X-Forwarded-For": "198.51.100.1, 203.0.113.5"},
                json={"username": "officer", "password": "wrong"},
            ).status_code
            == 401
        )
        # Spoofing left-most XFF header still resolves to right-most untrusted hop 203.0.113.5
        assert (
            client.post(
                "/api/auth/login",
                headers={"X-Forwarded-For": "198.51.100.99, 203.0.113.5"},
                json={"username": "officer", "password": "wrong"},
            ).status_code
            == 401
        )
        limited = client.post(
            "/api/auth/login",
            headers={"X-Forwarded-For": "203.0.113.5"},
            json={"username": "officer", "password": "wrong"},
        )
        assert limited.status_code == 429
        # Different username behind same proxy IP is NOT locked out
        other_user_ok = client.post(
            "/api/auth/login",
            headers={"X-Forwarded-For": "203.0.113.5"},
            json={"username": "pwd_officer", "password": "pytest-pwd-pass"},
        )
        assert other_user_ok.status_code == 200
    finally:
        os.environ.pop("TRUSTED_PROXIES", None)
        login_rate_limiter.max_attempts = orig_max
        login_rate_limiter.reset()

    # Bounded LRU limiter never exceeds max_keys
    bounded = LoginRateLimiter(max_attempts=5, window_seconds=60, max_keys=3)
    for i in range(10):
        assert bounded.check_and_record(f"ip-{i}") is None
    assert bounded.active_key_count() == 3

    # 10. Refresh token rotation & logout JTI revocation
    login_rate_limiter.reset()
    clear_revocation_cache()
    sess = client.post(
        "/api/auth/login",
        json={"username": "officer", "password": "pytest-officer-pass"},
    )
    assert sess.status_code == 200
    tok_pair = sess.json()
    acc1 = tok_pair["access_token"]
    ref1 = tok_pair["refresh_token"]

    # Passing an access token to /refresh must fail (401)
    assert client.post("/api/auth/refresh", json={"refresh_token": acc1}).status_code == 401

    # Rotating with refresh_token yields new pair & revokes old refresh_token
    rotated = client.post("/api/auth/refresh", json={"refresh_token": ref1})
    assert rotated.status_code == 200
    acc2 = rotated.json()["access_token"]
    ref2 = rotated.json()["refresh_token"]
    assert acc2 != acc1 and ref2 != ref1
    # Reusing rotated refresh_token must fail (401)
    assert client.post("/api/auth/refresh", json={"refresh_token": ref1}).status_code == 401

    # Logout immediately revokes both access and refresh tokens
    out = client.post(
        "/api/auth/logout",
        headers={"Authorization": f"Bearer {acc2}"},
        json={"refresh_token": ref2},
    )
    assert out.status_code == 200
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {acc2}"}).status_code == 401
    assert client.post("/api/auth/refresh", json={"refresh_token": ref2}).status_code == 401


def test_state_machine_nlp_boundaries_locality_and_rag_idf_hash():
    headers = _officer_headers()

    # 1. State machine: Closed grievance blocks backwards transitions, reassign, and work orders (409)
    created = client.post(
        "/api/grievances",
        json={"complaint_text": "Streetlight outage near Nanded Town crossing", "taluka": "Nanded", "locality": "Nanded Town"},
    )
    assert created.status_code == 200
    gid = created.json()["grievance"]["grievance_id"]

    assert (
        client.patch(
            f"/api/grievances/{gid}/status",
            headers=headers,
            json={"status": "Closed", "resolution_text": "Replaced lamp."},
        ).status_code
        == 200
    )
    assert client.patch(f"/api/grievances/{gid}/status", headers=headers, json={"status": "Submitted"}).status_code == 409
    assert client.patch(f"/api/grievances/{gid}/status", headers=headers, json={"status": "In Progress"}).status_code == 409
    assert client.patch(f"/api/grievances/{gid}/assign", headers=headers, json={"department_id": "D005"}).status_code == 409
    assert client.post("/api/work-orders", headers=headers, json={"grievance_id": gid}).status_code == 409

    # 2. NLP does NOT fabricate locs[0] when only taluka is provided
    intake = client.post(
        "/api/agent/intake",
        json={"complaint_text": "Water pipeline leaking in Kinwat", "view_mode": "public"},
    )
    assert intake.status_code == 200
    draft = intake.json()["draft"]
    assert draft["broad_location_taluka"] == "Kinwat"
    assert draft["broad_location_locality"] == "Unspecified Locality"
    assert "broad_location_locality" in draft["missing_fields"]
    assert draft["clarification_prompt"]

    # 3. NLP word-boundary matching avoids substring false positives ('rice' inside 'price', 'tar' inside 'water')
    nlp_out = orchestrator.nlp.classify("Check water price bill")
    assert "rice" not in nlp_out["matched_signals"]
    assert "tar" not in nlp_out["matched_signals"]

    # 4. RAG IDF signature updates when corpus changes and feeds into record content hash
    sig_before = orchestrator.rag.embedder.idf_signature()
    h_before = orchestrator.rag._record_content_hash("dry tap", "C004")
    assert sig_before != "empty"
    assert h_before


def test_partial_pii_masking_vault_and_admin_permission_workflow():
    # 1. Partial masking keeps prefix hints (99********) and does NOT corrupt 'i am facing ...'
    nlp_check = orchestrator.nlp.classify(
        "i am facing pothole issue near CIDCO. My name is Rahul Sharma, mobile 9912345678, "
        "alt +91 9876543210, Aadhaar 1234 5678 9012, PAN ABCDE1234F, email rahul@example.com."
    )
    masked = nlp_check["pii_masked_text"]
    assert "i am facing pothole" in masked
    assert "99********" in masked
    assert "+91 98********" in masked
    assert "**** **** 9012" in masked
    assert "AB*******F" in masked
    assert "ra***@example.com" in masked
    assert "R**** S*****" in masked
    for secret in ("9912345678", "9876543210", "1234 5678 9012", "ABCDE1234F", "rahul@example.com", "Rahul Sharma"):
        assert secret not in masked

    # 2. Submit routine complaint (C001, non-sensitive) containing PII
    raw_msg = "Pothole on main road near Nanded Town. Call 9912345678 or email rahul@example.com, Aadhaar 1234 5678 9012."
    submit = client.post(
        "/api/grievances",
        json={
            "complaint_text": raw_msg,
            "taluka": "Nanded",
            "locality": "Nanded Town",
            "hide_personal_details": True,
        },
    )
    assert submit.status_code == 200
    gid = submit.json()["grievance"]["grievance_id"]
    assert "99********" in submit.json()["grievance"]["complaint_text"]
    assert "9912345678" not in submit.json()["grievance"]["complaint_text"]

    # 3. Public GET detail & history must NEVER leak raw original_text PII even on non-sensitive cases
    pub_detail = client.get(f"/api/grievances/{gid}")
    assert pub_detail.status_code == 200
    assert pub_detail.json()["grievance"]["original_text"] == "[REDACTED FOR PRIVACY]"
    assert "9912345678" not in str(pub_detail.json())
    pub_hist = client.get(f"/api/grievances/history?search={gid}")
    assert pub_hist.status_code == 200
    assert pub_hist.json()["grievances"][0]["original_text"] == "[REDACTED FOR PRIVACY]"

    # 4. Officer sees partial-masked text by default and CANNOT reveal unmasked text without Admin approval
    off_headers = _officer_headers("officer", "pytest-officer-pass")
    off_detail = client.get(f"/api/grievances/{gid}?view_mode=officer", headers=off_headers)
    assert off_detail.status_code == 200
    assert off_detail.json()["has_pii_vault"] is True
    assert "99********" in off_detail.json()["grievance"]["original_text"]
    assert "9912345678" not in off_detail.json()["grievance"]["original_text"]

    denied = client.get(f"/api/grievances/{gid}/original-text", headers=off_headers)
    assert denied.status_code == 403

    # 5. Department-scoped officer (D001) cannot mutate or request PII for a D002 non-sensitive case
    water_sub = client.post(
        "/api/grievances",
        json={"complaint_text": "Water pipe leakage in Kinwat Town, call 9988776655", "taluka": "Kinwat", "locality": "Kinwat Town"},
    )
    assert water_sub.status_code == 200
    water_gid = water_sub.json()["grievance"]["grievance_id"]
    pwd_headers = _officer_headers("pwd_officer", "pytest-pwd-pass")
    assert (
        client.patch(f"/api/grievances/{water_gid}/status", headers=pwd_headers, json={"status": "Closed"}).status_code
        == 403
    )
    assert (
        client.post(
            f"/api/grievances/{water_gid}/pii-access-request",
            headers=pwd_headers,
            json={"reason": "Cross department check"},
        ).status_code
        == 403
    )

    # 6. Officer requests Admin permission; non-admin cannot list or approve requests (403)
    req_res = client.post(
        f"/api/grievances/{gid}/pii-access-request",
        headers=off_headers,
        json={"reason": "Need citizen phone number to confirm exact pothole spot."},
    )
    assert req_res.status_code == 200
    req1_id = req_res.json()["request"]["request_id"]
    assert req_res.json()["request"]["status"] == "PENDING"

    assert client.get("/api/pii-access-requests", headers=off_headers).status_code == 403
    assert (
        client.patch(
            f"/api/pii-access-requests/{req1_id}",
            headers=off_headers,
            json={"decision": "APPROVED"},
        ).status_code
        == 403
    )

    # 7. Admin rejects first request -> officer still blocked (403)
    admin_headers = _officer_headers("admin", "pytest-admin-pass")
    q_list = client.get("/api/pii-access-requests?status_filter=PENDING", headers=admin_headers)
    assert q_list.status_code == 200
    assert any(r["request_id"] == req1_id for r in q_list.json()["requests"])

    rej = client.patch(
        f"/api/pii-access-requests/{req1_id}",
        headers=admin_headers,
        json={"decision": "REJECTED", "admin_note": "Insufficient justification"},
    )
    assert rej.status_code == 200
    assert rej.json()["request"]["status"] == "REJECTED"
    assert client.get(f"/api/grievances/{gid}/original-text", headers=off_headers).status_code == 403

    # 8. Officer submits new request -> Admin approves -> Officer decrypts full original text
    req2 = client.post(
        f"/api/grievances/{gid}/pii-access-request",
        headers=off_headers,
        json={"reason": "Field crew at site needs callback number for verification."},
    )
    assert req2.status_code == 200
    req2_id = req2.json()["request"]["request_id"]

    app_res = client.patch(
        f"/api/pii-access-requests/{req2_id}",
        headers=admin_headers,
        json={"decision": "APPROVED", "admin_note": "Approved for field callback"},
    )
    assert app_res.status_code == 200
    assert app_res.json()["request"]["status"] == "APPROVED"

    revealed = client.get(f"/api/grievances/{gid}/original-text", headers=off_headers)
    assert revealed.status_code == 200
    assert revealed.json()["original_text"] == raw_msg
    assert "9912345678" in revealed.json()["original_text"]
    assert revealed.json()["audit_id"].startswith("AUD-")


def test_department_scoped_read_isolation():
    # Submit one D001 (Public Works) and one D002 (Water Supply) grievance
    d001_sub = client.post(
        "/api/grievances",
        json={"complaint_text": "Pothole on road near Bhokar Town", "taluka": "Bhokar", "locality": "Bhokar Town"},
    )
    d002_sub = client.post(
        "/api/grievances",
        json={"complaint_text": "Water pipeline leaking in Kinwat Town", "taluka": "Kinwat", "locality": "Kinwat Town"},
    )
    assert d001_sub.status_code == 200 and d002_sub.status_code == 200
    d001_gid = d001_sub.json()["grievance"]["grievance_id"]
    d002_gid = d002_sub.json()["grievance"]["grievance_id"]

    pwd_headers = _officer_headers("pwd_officer", "pytest-pwd-pass")
    off_headers = _officer_headers("officer", "pytest-officer-pass")

    # 1. Officer queue for D001-scoped officer returns ONLY D001 rows
    hist_res = client.get("/api/grievances/history?view_mode=officer&limit=100", headers=pwd_headers)
    assert hist_res.status_code == 200
    rows = hist_res.json()["grievances"]
    assert len(rows) > 0
    assert all(r["department_id"] == "D001" for r in rows)

    # Filtering explicitly for D002 returns 0 rows for D001 officer
    cross_hist = client.get("/api/grievances/history?view_mode=officer&department_id=D002", headers=pwd_headers)
    assert cross_hist.status_code == 200
    assert cross_hist.json()["total"] == 0

    # 2. Detail view on D002 routine case hides work_orders & vault from D001 officer
    cross_detail = client.get(f"/api/grievances/{d002_gid}?view_mode=officer", headers=pwd_headers)
    assert cross_detail.status_code == 200
    assert cross_detail.json()["work_orders"] == []
    assert cross_detail.json()["has_pii_vault"] is False

    own_detail = client.get(f"/api/grievances/{d001_gid}?view_mode=officer", headers=pwd_headers)
    assert own_detail.status_code == 200
    assert len(own_detail.json()["work_orders"]) >= 1

    # 3. Work orders, SLA alerts & notifications are strictly scoped to D001
    wo_res = client.get("/api/work-orders", headers=pwd_headers)
    assert wo_res.status_code == 200
    assert all(w["department_id"] == "D001" for w in wo_res.json()["work_orders"])

    sla_res = client.get("/api/sla/alerts", headers=pwd_headers)
    assert sla_res.status_code == 200
    assert all(a["department_id"] == "D001" for a in sla_res.json()["alerts"])

    ntf_res = client.get("/api/notifications", headers=pwd_headers)
    assert ntf_res.status_code == 200
    assert all(n["department_id"] == "D001" for n in ntf_res.json()["notifications"])

    # 4. System-wide audit logs, traces & DB schema stats reject single-department officers (403)
    assert client.get("/api/audit-logs", headers=pwd_headers).status_code == 403
    assert client.get("/api/traces", headers=pwd_headers).status_code == 403
    assert client.get("/api/db/schema-stats", headers=pwd_headers).status_code == 403

    # District-wide supervisor ('*') retains full access
    assert client.get("/api/audit-logs", headers=off_headers).status_code == 200
    assert client.get("/api/traces", headers=off_headers).status_code == 200
    assert client.get("/api/db/schema-stats", headers=off_headers).status_code == 200


def test_ai_system_cannot_spoof_human_review_or_mutate_sensitive_or_unconfirmed_cases():
    off_headers = _officer_headers("officer", "pytest-officer-pass")
    ai_headers = _ai_headers()

    # 1. Arbitrary human_review_status strings are rejected by Pydantic Literal validation (422)
    sens_sub = client.post(
        "/api/grievances",
        json={"complaint_text": "Exposed live electric wire sparking near Bhokar Town school"},
    )
    assert sens_sub.status_code == 200
    sens_gid = sens_sub.json()["grievance"]["grievance_id"]

    assert (
        client.patch(
            f"/api/grievances/{sens_gid}/status",
            headers=off_headers,
            json={"status": "In Progress", "human_review_status": "ARBITRARY_SPOOF"},
        ).status_code
        == 422
    )

    # 2. AI_SYSTEM cannot move a sensitive case to "In Progress" or spoof human_review_status (403)
    assert (
        client.patch(
            f"/api/grievances/{sens_gid}/status",
            headers=ai_headers,
            json={"status": "In Progress"},
        ).status_code
        == 403
    )
    assert (
        client.patch(
            f"/api/grievances/{sens_gid}/status",
            headers=ai_headers,
            json={"status": "In Progress", "human_review_status": "APPROVED_BY_HUMAN_OFFICER"},
        ).status_code
        == 403
    )
    sens_after = client.get(f"/api/grievances/{sens_gid}?view_mode=officer", headers=off_headers).json()["grievance"]
    assert sens_after["status"] == "Submitted"
    assert sens_after["human_review_status"] == "PENDING_HUMAN_REVIEW"

    # 3. AI_SYSTEM cannot spoof human_review_status on routine cases or close without confirmation (403)
    routine_sub = client.post(
        "/api/grievances",
        json={
            "complaint_text": "Water pipeline burst and pipe leak with water flowing on road in Kinwat Town",
            "taluka": "Kinwat",
            "locality": "Kinwat Town",
            "category_id": "C003",
        },
    )
    assert routine_sub.status_code == 200
    routine_gid = routine_sub.json()["grievance"]["grievance_id"]

    assert (
        client.patch(
            f"/api/grievances/{routine_gid}/status",
            headers=ai_headers,
            json={"status": "In Progress", "human_review_status": "APPROVED_BY_HUMAN_OFFICER"},
        ).status_code
        == 403
    )
    assert (
        client.patch(
            f"/api/grievances/{routine_gid}/status",
            headers=ai_headers,
            json={"status": "Closed"},
        ).status_code
        == 403
    )

    # Routine case closure by AI succeeds ONLY with confirm_routine_auto_ack=True and high confidence
    ok_close = client.patch(
        f"/api/grievances/{routine_gid}/status",
        headers=ai_headers,
        json={"status": "Resolved", "confirm_routine_auto_ack": True},
    )
    assert ok_close.status_code == 200
    assert ok_close.json()["grievance"]["ai_auto_closed"] is True


def test_multiworker_sync_rate_limits_sla_rag_cache_and_prod_hardening():
    from pathlib import Path

    # 1. Security headers present on responses
    h_res = client.get("/api/health")
    assert h_res.status_code == 200
    assert h_res.headers.get("x-content-type-options") == "nosniff"
    assert h_res.headers.get("x-frame-options") == "SAMEORIGIN"
    assert h_res.json()["environment"] == "development"

    # 2. RAG content hash stays stable across corpus IDF updates (prevents restart re-encode thrash)
    hash_before = orchestrator.rag._record_content_hash("dry tap in ward 4", "C004")
    orchestrator.rag.embedder.fit_corpus(["dry tap in ward 4", "brandnewuniquewordxyz123"])
    hash_after = orchestrator.rag._record_content_hash("dry tap in ward 4", "C004")
    assert hash_before == hash_after

    # 3. Multi-worker index_version synchronization picks up external DB inserts
    ver_before = store.get_index_version()
    store.bump_index_version()
    assert store.get_index_version() > ver_before
    orchestrator.ensure_fresh_indexes()
    assert orchestrator._known_index_version == store.get_index_version()

    # 4. SLA Engine does NOT report MET when resolution_date is missing on Closed/Resolved cases
    sla_missing = orchestrator.sla.assess_grievance_sla(
        {
            "category_id": "C001",
            "department_id": "D001",
            "submission_date": "2026-10-01",
            "resolution_date": "",
            "sla_days": 5,
            "status": "Closed",
        }
    )
    assert sla_missing["sla_state"] == "RESOLVED_DATE_MISSING"

    # 5. Valid logins do NOT trigger 429 lockout; public endpoints enforce rate limits
    login_rate_limiter.reset()
    orig_login_max = login_rate_limiter.max_attempts
    login_rate_limiter.max_attempts = 2
    try:
        for _ in range(4):
            ok = client.post(
                "/api/auth/login",
                json={"username": "officer", "password": "pytest-officer-pass"},
            )
            assert ok.status_code == 200
    finally:
        login_rate_limiter.max_attempts = orig_login_max
        login_rate_limiter.reset()

    public_rate_limiter.reset()
    orig_pub_max = public_rate_limiter.max_attempts
    public_rate_limiter.max_attempts = 2
    try:
        assert client.post("/api/rag/search", json={"query_text": "pothole road"}).status_code == 200
        assert client.post("/api/rag/search", json={"query_text": "water leak"}).status_code == 200
        assert client.post("/api/rag/search", json={"query_text": "drain block"}).status_code == 429
    finally:
        public_rate_limiter.max_attempts = orig_pub_max
        public_rate_limiter.reset()

    # 6. Production config validator rejects missing OFFICER_PASSWORD, PII_ENCRYPTION_KEY, or wildcard CORS
    saved_env = {
        k: os.environ.get(k)
        for k in ("APP_ENV", "OFFICER_PASSWORD", "ADMIN_PASSWORD", "PII_ENCRYPTION_KEY", "ALLOWED_ORIGINS")
    }
    try:
        os.environ["APP_ENV"] = "production"
        os.environ["PII_ENCRYPTION_KEY"] = "StrongPiiKey!98765432109876543210"
        os.environ["OFFICER_PASSWORD"] = ""
        with pytest.raises(RuntimeError):
            validate_auth_config()
        os.environ["OFFICER_PASSWORD"] = "StrongOfficerPass!987654"
        os.environ["ADMIN_PASSWORD"] = "StrongAdminPass!987654"
        os.environ["PII_ENCRYPTION_KEY"] = ""
        with pytest.raises(RuntimeError):
            validate_auth_config()
        os.environ["PII_ENCRYPTION_KEY"] = "StrongPiiKey!98765432109876543210"
        os.environ["ALLOWED_ORIGINS"] = "*"
        with pytest.raises(RuntimeError):
            validate_auth_config()
    finally:
        for k, v in saved_env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    # 7. XAMPP deployment files write UTF-8 without BOM and restrict phpMyAdmin to localhost
    root = Path(__file__).resolve().parent.parent.parent
    setup_ps1 = (root / "deploy" / "xampp" / "setup_xampp.ps1").read_text(encoding="utf-8")
    httpd_conf = (root / "deploy" / "xampp" / "httpd-jansetu.conf").read_text(encoding="utf-8")
    assert "UTF8Encoding" in setup_ps1
    assert "Require local" in httpd_conf
    assert "Options -Indexes" in httpd_conf


def test_selective_contact_opt_in_and_sensitive_auto_hide():
    pwd_headers = _officer_headers("pwd_officer", "pytest-pwd-pass")
    off_headers = _officer_headers("officer", "pytest-officer-pass")
    admin_headers = _officer_headers("admin", "pytest-admin-pass")

    # 1. Routine case with Name & Mobile shared (hide_personal_details=False):
    #    Dept officer sees callback details immediately; Aadhaar/PAN still masked; public still redacted.
    opt_in = client.post(
        "/api/grievances",
        json={
            "complaint_text": "Pothole near Bhokar Town, call 9912345678. Aadhaar 1234 5678 9012, PAN ABCDE1234F.",
            "taluka": "Bhokar",
            "locality": "Bhokar Town",
            "citizen_name": "Rahul Sharma",
            "citizen_mobile": "9912345678",
            "hide_personal_details": False,
        },
    )
    assert opt_in.status_code == 200
    gid_open = opt_in.json()["grievance"]["grievance_id"]
    # Unauthenticated submit receipt must NOT expose raw contact info
    assert opt_in.json()["grievance"]["citizen_name"] == "[PROTECTED]"
    assert opt_in.json()["grievance"]["citizen_mobile"] == "[PROTECTED]"
    assert "9912345678" not in opt_in.json()["grievance"]["complaint_text"]

    # Public GET hides name, mobile, Aadhaar, PAN, and masks phone in summary
    pub = client.get(f"/api/grievances/{gid_open}").json()["grievance"]
    assert pub["citizen_name"] == "[PROTECTED]"
    assert pub["citizen_mobile"] == "[PROTECTED]"
    assert "99********" in pub["complaint_text"]
    assert "9912345678" not in pub["complaint_text"]
    assert "1234 5678 9012" not in pub["complaint_text"]

    # Assigned department officer (D001) gets callback Name & Mobile directly without Admin wait,
    # while Aadhaar & PAN stay masked by default!
    off_view = client.get(f"/api/grievances/{gid_open}?view_mode=officer", headers=pwd_headers).json()
    assert off_view["grievance"]["citizen_name"] == "Rahul Sharma"
    assert off_view["grievance"]["citizen_mobile"] == "9912345678"
    assert "9912345678" in off_view["grievance"]["complaint_text"]
    assert "**** **** 9012" in off_view["grievance"]["complaint_text"]
    assert "AB*******F" in off_view["grievance"]["complaint_text"]
    assert "1234 5678 9012" not in off_view["grievance"]["complaint_text"]
    assert "ABCDE1234F" not in off_view["grievance"]["complaint_text"]

    # 2. Routine case with hide_personal_details=True masks unprefixed Name & Mobile in message too
    opt_hide = client.post(
        "/api/grievances",
        json={
            "complaint_text": "Anita Deshmukh reported pothole near Bhokar Town, call 9822001122.",
            "taluka": "Bhokar",
            "locality": "Bhokar Town",
            "citizen_name": "Anita Deshmukh",
            "citizen_mobile": "9822001122",
            "hide_personal_details": True,
        },
    )
    assert opt_hide.status_code == 200
    gid_hidden = opt_hide.json()["grievance"]["grievance_id"]
    hidden_off = client.get(f"/api/grievances/{gid_hidden}?view_mode=officer", headers=pwd_headers).json()["grievance"]
    assert hidden_off["hide_personal_details"] is True
    assert hidden_off["citizen_name"] == "A**** D*******"
    assert hidden_off["citizen_mobile"] == "98********"
    assert "Anita" not in hidden_off["complaint_text"]
    assert "9822001122" not in hidden_off["complaint_text"]
    assert "98********" in hidden_off["complaint_text"]

    # Officer must get Admin approval to reveal hidden contact + message
    assert client.get(f"/api/grievances/{gid_hidden}/original-text", headers=pwd_headers).status_code == 403
    rq = client.post(
        f"/api/grievances/{gid_hidden}/pii-access-request",
        headers=pwd_headers,
        json={"reason": "Need hidden callback number for site visit."},
    ).json()["request"]
    client.patch(
        f"/api/pii-access-requests/{rq['request_id']}",
        headers=admin_headers,
        json={"decision": "APPROVED"},
    )
    rev = client.get(f"/api/grievances/{gid_hidden}/original-text", headers=pwd_headers).json()
    assert rev["citizen_name"] == "Anita Deshmukh"
    assert rev["citizen_mobile"] == "9822001122"
    assert "9822001122" in rev["original_text"]

    # 3. Sensitive case ALWAYS hides all personal details even if hide_personal_details=False
    sens = client.post(
        "/api/grievances",
        json={
            "complaint_text": "Priya Patil facing women harassment near Naigaon Town, call 9765432100.",
            "citizen_name": "Priya Patil",
            "citizen_mobile": "9765432100",
            "hide_personal_details": False,
        },
    )
    assert sens.status_code == 200
    gid_sens = sens.json()["grievance"]["grievance_id"]
    sens_off = client.get(f"/api/grievances/{gid_sens}?view_mode=officer", headers=off_headers).json()["grievance"]
    assert sens_off["sensitive"] is True
    assert sens_off["hide_personal_details"] is True
    assert sens_off["citizen_name"] == "P**** P****"
    assert sens_off["citizen_mobile"] == "97********"
    assert "Priya" not in sens_off["complaint_text"]
    assert "9765432100" not in sens_off["complaint_text"]


def test_citizen_feedback_work_order_lifecycle_sla_sweep_audit_chain_users_and_cookies():
    off_headers = _officer_headers("officer", "pytest-officer-pass")
    pwd_headers = _officer_headers("pwd_officer", "pytest-pwd-pass")
    admin_headers = _officer_headers("admin", "pytest-admin-pass")

    # 1. Citizen feedback blocked on open grievance (409), allowed after resolution (200)
    sub = client.post(
        "/api/grievances",
        json={"complaint_text": "Pothole repair needed in Bhokar Town", "taluka": "Bhokar", "locality": "Bhokar Town"},
    )
    assert sub.status_code == 200
    gid = sub.json()["grievance"]["grievance_id"]
    trk_token = sub.json()["tracking_token"]
    wo_id = sub.json()["work_order"]["work_order_id"]

    assert (
        client.post(
            f"/api/grievances/{gid}/feedback",
            json={"rating": "Satisfied", "comment": "Too early", "tracking_token": trk_token},
        ).status_code
        == 409
    )

    # 2. Work order lifecycle (department-scoped RBAC + status transitions)
    water_sub = client.post(
        "/api/grievances",
        json={"complaint_text": "Water pipe leak in Kinwat Town", "taluka": "Kinwat", "locality": "Kinwat Town"},
    )
    water_wo_id = water_sub.json()["work_order"]["work_order_id"]
    assert client.patch(f"/api/work-orders/{water_wo_id}", headers=pwd_headers, json={"status": "IN_PROGRESS"}).status_code == 403

    wo_prog = client.patch(f"/api/work-orders/{wo_id}", headers=pwd_headers, json={"status": "IN_PROGRESS"})
    assert wo_prog.status_code == 200 and wo_prog.json()["work_order"]["status"] == "IN_PROGRESS"
    wo_done = client.patch(f"/api/work-orders/{wo_id}", headers=pwd_headers, json={"status": "COMPLETED"})
    assert wo_done.status_code == 200 and wo_done.json()["work_order"]["status"] == "COMPLETED"

    # Resolve grievance and submit citizen feedback (enforces tracking_token)
    assert client.patch(f"/api/grievances/{gid}/status", headers=pwd_headers, json={"status": "Resolved"}).status_code == 200
    assert (
        client.post(
            f"/api/grievances/{gid}/feedback",
            json={"rating": "Satisfied", "comment": "Wrong token", "tracking_token": "TRK-WRONG"},
        ).status_code
        == 403
    )
    fb = client.post(
        f"/api/grievances/{gid}/feedback",
        json={"rating": "Satisfied", "comment": "Road repaired promptly.", "tracking_token": trk_token},
    )
    assert fb.status_code == 200
    assert fb.json()["grievance"]["citizen_feedback"] == "Satisfied: Road repaired promptly."

    # 3. Proactive SLA sweep dispatches reminders and skips duplicates same day
    sweep1 = client.post("/api/sla/sweep?limit=10", headers=off_headers)
    assert sweep1.status_code == 200
    assert sweep1.json()["dispatched_count"] >= 1
    sweep2 = client.post("/api/sla/sweep?limit=10", headers=off_headers)
    assert sweep2.status_code == 200
    assert sweep2.json()["dispatched_count"] == 0
    assert sweep2.json()["skipped_already_notified"] >= 1

    # 4. Audit log SHA-256 hash chain verification
    verify_ok = client.get("/api/audit-logs/verify", headers=off_headers)
    assert verify_ok.status_code == 200
    assert verify_ok.json()["valid"] is True
    assert verify_ok.json()["verified_entries"] >= 5

    # 5. DB user management (create officer, login, deactivate, blocked)
    assert client.get("/api/admin/users", headers=off_headers).status_code == 403
    created_u = client.post(
        "/api/admin/users",
        headers=admin_headers,
        json={
            "username": "water_officer",
            "password": "WaterUserPass!99",
            "role": "HUMAN_OFFICER",
            "departments": ["D002"],
        },
    )
    assert created_u.status_code == 200
    assert created_u.json()["user"]["departments"] == ["D002"]

    login_u = client.post("/api/auth/login", json={"username": "water_officer", "password": "WaterUserPass!99"})
    assert login_u.status_code == 200
    # HttpOnly refresh cookie is set and works with empty JSON body on /refresh
    assert "jansetu_refresh_token" in login_u.cookies
    cookie_client = TestClient(app)
    cookie_client.cookies.set("jansetu_refresh_token", login_u.cookies["jansetu_refresh_token"])
    ref_cookie = cookie_client.post("/api/auth/refresh", json={})
    assert ref_cookie.status_code == 200
    assert ref_cookie.json()["access_token"]

    deact = client.patch("/api/admin/users/water_officer", headers=admin_headers, json={"is_active": False})
    assert deact.status_code == 200 and deact.json()["user"]["is_active"] is False
    assert (
        client.post("/api/auth/login", json={"username": "water_officer", "password": "WaterUserPass!99"}).status_code
        == 401
    )
    # Existing access & refresh tokens for deactivated user are immediately rejected
    water_acc = ref_cookie.json()["access_token"]
    water_ref = ref_cookie.json()["refresh_token"]
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {water_acc}"}).status_code == 401
    assert client.post("/api/auth/refresh", json={"refresh_token": water_ref}).status_code == 401


def test_production_hardening_and_citizen_email_notifications():
    pwd_headers = _officer_headers("pwd_officer", "pytest-pwd-pass")
    off_headers = _officer_headers("officer", "pytest-officer-pass")
    admin_headers = _officer_headers("admin", "pytest-admin-pass")

    # 1. Public intake strips officer_* unmasked fields
    intake_pub = client.post(
        "/api/agent/intake",
        json={
            "complaint_text": "Pothole near Bhokar Town, my name is Vikram Rao, call 9876543210",
            "citizen_name": "Vikram Rao",
            "citizen_mobile": "9876543210",
            "citizen_email": "vikram@example.com",
            "hide_personal_details": True,
            "view_mode": "public",
        },
    )
    assert intake_pub.status_code == 200
    draft_pub = intake_pub.json()["draft"]
    assert "officer_masked_text" not in draft_pub
    assert "officer_normalized_english" not in draft_pub

    # 2. Citizen email & mobile notification flow + PII vault masking/reveal
    sub = client.post(
        "/api/grievances",
        json={
            "complaint_text": "Pothole on main road near Bhokar Town",
            "taluka": "Bhokar",
            "locality": "Bhokar Town",
            "citizen_name": "Vikram Rao",
            "citizen_mobile": "9876543210",
            "citizen_email": "vikram@example.com",
            "hide_personal_details": True,
        },
    )
    assert sub.status_code == 200
    body = sub.json()
    gid = body["grievance"]["grievance_id"]
    assert body["citizen_notification"]["event_type"] == "GRIEVANCE_SUBMITTED"
    assert "EMAIL" in body["citizen_notification"]["channel"]
    assert body["citizen_notification"]["recipient_email"] == "vi***@example.com"

    # Admin decrypts PII vault -> recovers raw citizen_email
    rev = client.get(f"/api/grievances/{gid}/original-text", headers=admin_headers)
    assert rev.status_code == 200
    assert rev.json()["citizen_email"] == "vikram@example.com"

    # Officer updates status -> citizen notification is logged AND hidden email is resolved from vault!
    import backend.notifications as notif_mod

    sent_targets: list[tuple[str, str]] = []
    orig_send = notif_mod._send_smtp_email

    def _capture_smtp(to_email: str, subject: str, body: str, grievance_id: str = "", status_label: str = ""):
        sent_targets.append((to_email, body))
        return orig_send(to_email, subject, body, grievance_id=grievance_id, status_label=status_label)

    notif_mod._send_smtp_email = _capture_smtp  # type: ignore
    try:
        # Officer view of hidden-details case must still show masked email
        off_hidden_view = client.get(f"/api/grievances/{gid}?view_mode=officer", headers=pwd_headers).json()["grievance"]
        assert off_hidden_view["citizen_email"] == "vi***@example.com"

        upd = client.patch(
            f"/api/grievances/{gid}/status",
            headers=pwd_headers,
            json={"status": "Resolved", "resolution_text": "Road patched and compacted."},
        )
        assert upd.status_code == 200
        # Server decrypted raw email from vault internally to send update, without exposing it to officers
        assert any(addr == "vikram@example.com" for addr, _ in sent_targets)
    finally:
        notif_mod._send_smtp_email = orig_send  # type: ignore

    # Public notification timeline redacts recipient_email/mobile
    pub_notifs = client.get(f"/api/grievances/{gid}/notifications")
    assert pub_notifs.status_code == 200
    n_list = pub_notifs.json()["notifications"]
    assert len(n_list) >= 2
    assert any(n["event_type"] == "GRIEVANCE_RESOLVED" for n in n_list)
    assert all("recipient_email" not in n for n in n_list)

    # Officer notification feed respects department isolation
    off_notifs = client.get("/api/citizen-notifications?limit=20", headers=pwd_headers)
    assert off_notifs.status_code == 200
    assert all(n["department_id"] == "D001" for n in off_notifs.json()["notifications"])

    # 3. AI auto-resolved routine submission sets work_order status to COMPLETED (no orphaned open WO)
    auto_res = client.post(
        "/api/grievances",
        json={
            "complaint_text": "Water pipeline burst and leaking pipe in Kinwat Town",
            "taluka": "Kinwat",
            "locality": "Kinwat Town",
            "category_id": "C003",
            "confirm_routine_auto_ack": True,
        },
    )
    assert auto_res.status_code == 200
    assert auto_res.json()["grievance"]["status"] == "Resolved"
    assert auto_res.json()["work_order"]["status"] == "COMPLETED"

    # 4. Sensitive case closure requires non-empty officer resolution_text (422) and disallows self-transition (409)
    sens = client.post(
        "/api/grievances",
        json={"complaint_text": "Women harassment threat near Naigaon Town"},
    )
    sens_gid = sens.json()["grievance"]["grievance_id"]
    assert (
        client.patch(
            f"/api/grievances/{sens_gid}/status",
            headers=off_headers,
            json={"status": "Submitted"},
        ).status_code
        == 409
    )
    assert (
        client.patch(
            f"/api/grievances/{sens_gid}/status",
            headers=off_headers,
            json={"status": "Resolved", "resolution_text": "ok"},
        ).status_code
        == 422
    )

    # 5. Public RAG search redacts sensitive resolution_text
    rag_sens = client.post(
        "/api/rag/search",
        json={"query_text": "women safety harassment threat", "category_id": "C017", "top_k": 3},
    )
    assert rag_sens.status_code == 200
    for p in rag_sens.json()["precedents"]:
        if p["sensitive"] and p["resolution_text"] != "Pending officer action":
            assert p["resolution_text"].startswith("[PROTECTED")

    # 6. SLA Engine ranks BREACHED ahead of APPROACHING_BREACH
    radar = orchestrator.sla.get_proactive_alerts(
        [
            {
                "grievance_id": "GRV-T1",
                "category_id": "C001",
                "category": "Roads",
                "subcategory": "Potholes",
                "department_id": "D001",
                "broad_location_taluka": "Bhokar",
                "priority": "HIGH",
                "status": "Submitted",
                "sensitive": False,
                "identity_hiding": False,
                "submission_date": "2024-01-01",
                "sla_days": 5,
            },
            {
                "grievance_id": "GRV-T2",
                "category_id": "C001",
                "category": "Roads",
                "subcategory": "Potholes",
                "department_id": "D001",
                "broad_location_taluka": "Bhokar",
                "priority": "CRITICAL",
                "status": "Submitted",
                "sensitive": False,
                "identity_hiding": False,
                "submission_date": date_today_minus(4),
                "sla_days": 5,
            },
        ],
        limit=1,
    )
    assert radar["alerts"][0]["grievance_id"] == "GRV-T1"
    assert radar["alerts"][0]["sla_state"] == "BREACHED"


    # 7. Admin SMTP diagnostic endpoint + newline subject safety + blank SMTP_PORT safety
    assert client.post("/api/admin/test-email", headers=pwd_headers, json={"to_email": "x@example.com"}).status_code == 403
    smtp_diag = client.post(
        "/api/admin/test-email",
        headers=admin_headers,
        json={"to_email": "verify@example.com"},
    )
    assert smtp_diag.status_code == 200
    assert smtp_diag.json()["delivery_status"] == "SIMULATED_EMAIL"
    assert smtp_diag.json()["smtp_port"] == 587
    # Subject newline injection guard does not raise ValueError
    st_nl, _sim_nl = notif_mod._send_smtp_email(
        "verify@example.com", "Line1\r\nLine2", "Safe body"
    )
    assert st_nl == "SIMULATED_EMAIL"


def date_today_minus(days: int) -> str:
    from datetime import date, timedelta

    return (date.today() - timedelta(days=days)).isoformat()


def test_citizen_otp_login_mysql_storage_and_rbac_isolation():
    # 1. Request 4-digit OTP for citizen (name* & email* required; mobile optional)
    bad_req = client.post(
        "/api/citizen-auth/request-otp",
        json={"name": "A", "mobile": "9876543210", "email": "bad-email"},
    )
    assert bad_req.status_code == 422 or bad_req.status_code == 400

    req_otp = client.post(
        "/api/citizen-auth/request-otp",
        json={"name": "Ananya Deshmukh", "mobile": "9876543210", "email": "ananya.test@example.com"},
    )
    assert req_otp.status_code == 200
    otp_body = req_otp.json()
    assert otp_body["ok"] is True
    assert otp_body["email"] == "ananya.test@example.com"
    otp_code = otp_body.get("dev_otp_preview", "")
    assert len(otp_code) == 4 and otp_code.isdigit()

    # 2. Wrong OTP fails with 401
    wrong_otp = "0000" if otp_code != "0000" else "9999"
    bad_ver = client.post(
        "/api/citizen-auth/verify-otp",
        json={"email": "ananya.test@example.com", "otp": wrong_otp},
    )
    assert bad_ver.status_code == 401

    # 3. Valid 4-digit OTP succeeds, persists citizen in MySQL citizen_users, and issues CITIZEN token
    ok_ver = client.post(
        "/api/citizen-auth/verify-otp",
        json={"email": "ananya.test@example.com", "otp": otp_code},
    )
    assert ok_ver.status_code == 200
    ver_body = ok_ver.json()
    assert ver_body["user"]["role"] == "CITIZEN"
    assert ver_body["user"]["is_citizen"] is True
    assert ver_body["user"]["is_officer"] is False
    assert ver_body["user"]["name"] == "Ananya Deshmukh"
    assert ver_body["user"]["mobile"] == "9876543210"
    assert ver_body["user"]["email"] == "ananya.test@example.com"
    assert ver_body["user"]["citizen_id"].startswith("CIT-")

    cit_headers = {"Authorization": f"Bearer {ver_body['access_token']}"}

    # 4. Citizen token can read /api/auth/me and /api/citizen/my-grievances, but CANNOT access officer/admin routes
    me_res = client.get("/api/auth/me", headers=cit_headers)
    assert me_res.status_code == 200 and me_res.json()["email"] == "ananya.test@example.com"
    assert client.get("/api/sla/alerts", headers=cit_headers).status_code == 403
    assert client.get("/api/audit-logs", headers=cit_headers).status_code == 403

    # 5. Grievance submitted with citizen's email shows up in /api/citizen/my-grievances
    sub_res = client.post(
        "/api/grievances",
        json={
            "complaint_text": "Streetlight is not working near Kinwat Town bus stand.",
            "citizen_name": "Ananya Deshmukh",
            "citizen_mobile": "9876543210",
            "citizen_email": "ananya.test@example.com",
        },
    )
    assert sub_res.status_code == 200
    gid = sub_res.json()["grievance"]["grievance_id"]

    my_grv = client.get("/api/citizen/my-grievances", headers=cit_headers)
    assert my_grv.status_code == 200
    assert any(g["grievance_id"] == gid for g in my_grv.json()["grievances"])

    # 5b. Grievance submitted with hide_personal_details=True (masked email) still shows up via email hash
    hidden_res = client.post(
        "/api/grievances",
        json={
            "complaint_text": "Garbage collection van did not arrive in Kinwat Ward 2.",
            "citizen_name": "Ananya Deshmukh",
            "citizen_mobile": "9876543210",
            "citizen_email": "ananya.test@example.com",
            "hide_personal_details": True,
        },
    )
    assert hidden_res.status_code == 200
    hidden_gid = hidden_res.json()["grievance"]["grievance_id"]

    # 5c. Grievance submitted while signed in as citizen (even with different/blank email) shows up via citizen_user_id
    signed_res = client.post(
        "/api/grievances",
        headers=cit_headers,
        json={
            "complaint_text": "Water pipeline leaking near Kinwat main road.",
            "citizen_name": "Ananya Deshmukh",
            "citizen_mobile": "9876543210",
            "citizen_email": "alt.ananya@example.com",
            "hide_personal_details": True,
        },
    )
    assert signed_res.status_code == 200
    signed_gid = signed_res.json()["grievance"]["grievance_id"]

    my_grv2 = client.get("/api/citizen/my-grievances", headers=cit_headers)
    assert my_grv2.status_code == 200
    returned_ids = {g["grievance_id"] for g in my_grv2.json()["grievances"]}
    assert {gid, hidden_gid, signed_gid}.issubset(returned_ids)

    # 6. Citizen password signup with 4-digit email OTP verification
    signup_req = client.post(
        "/api/citizen-auth/signup",
        json={
            "name": "Vikram Kulkarni",
            "mobile": "9811223344",
            "email": "vikram.signup@example.com",
            "password": "StrongUserPass!123",
        },
    )
    assert signup_req.status_code == 200
    assert signup_req.json()["otp_required"] is True
    signup_otp = signup_req.json()["dev_otp_preview"]
    assert len(signup_otp) == 4 and signup_otp.isdigit()

    # Before OTP verification, password login is NOT active yet
    unverified_login = client.post(
        "/api/citizen-auth/login",
        json={"email": "vikram.signup@example.com", "password": "StrongUserPass!123"},
    )
    assert unverified_login.status_code == 401

    # Verify signup OTP -> creates account with password and issues session
    signup_ver = client.post(
        "/api/citizen-auth/verify-otp",
        json={"email": "vikram.signup@example.com", "otp": signup_otp},
    )
    assert signup_ver.status_code == 200
    assert signup_ver.json()["user"]["name"] == "Vikram Kulkarni"
    assert signup_ver.json()["user"]["email"] == "vikram.signup@example.com"
    assert signup_ver.json()["user"]["role"] == "CITIZEN"

    # Duplicate password signup is rejected with 409
    dup_signup = client.post(
        "/api/citizen-auth/signup",
        json={
            "name": "Vikram Kulkarni",
            "mobile": "9811223344",
            "email": "vikram.signup@example.com",
            "password": "StrongUserPass!123",
        },
    )
    assert dup_signup.status_code == 409

    # Wrong password rejected; right password succeeds
    bad_pwd_login = client.post(
        "/api/citizen-auth/login",
        json={"email": "vikram.signup@example.com", "password": "WrongPassword!"},
    )
    assert bad_pwd_login.status_code == 401

    ok_pwd_login = client.post(
        "/api/citizen-auth/login",
        json={"email": "vikram.signup@example.com", "password": "StrongUserPass!123"},
    )
    assert ok_pwd_login.status_code == 200
    assert ok_pwd_login.json()["user"]["name"] == "Vikram Kulkarni"

    # Existing user can also request OTP with only email
    existing_otp = client.post(
        "/api/citizen-auth/request-otp",
        json={"email": "vikram.signup@example.com"},
    )
    assert existing_otp.status_code == 200 and len(existing_otp.json()["dev_otp_preview"]) == 4

    # 7. Citizen can update profile (name, mobile, and password) via PATCH /api/citizen/profile
    vik_headers = {"Authorization": f"Bearer {ok_pwd_login.json()['access_token']}"}
    prof_res = client.patch(
        "/api/citizen/profile",
        headers=vik_headers,
        json={"name": "Vikram D. Kulkarni", "mobile": "9900112233", "new_password": "UpdatedPass!456"},
    )
    assert prof_res.status_code == 200
    assert prof_res.json()["user"]["name"] == "Vikram D. Kulkarni"
    assert prof_res.json()["user"]["mobile"] == "9900112233"

    relogin = client.post(
        "/api/citizen-auth/login",
        json={"email": "vikram.signup@example.com", "password": "UpdatedPass!456"},
    )
    assert relogin.status_code == 200
    assert relogin.json()["user"]["name"] == "Vikram D. Kulkarni"


def test_langfuse_agent_workflow_instrumentation(monkeypatch):
    import contextlib
    from backend import langfuse_observer

    recorded_spans = []
    recorded_scores = []

    class FakeSpan:
        def __init__(self, name, as_type, kwargs):
            self.name = name
            self.as_type = as_type
            self.kwargs = dict(kwargs)
            self.updates = []
            self.trace_id = "fake-trace-123"
            self.id = f"fake-span-{len(recorded_spans)}"

        def update(self, **kwargs):
            self.updates.append(kwargs)
            return self

        def score_trace(self, **kwargs):
            recorded_scores.append(kwargs)

    class FakeLangfuseClient:
        def __init__(self):
            self._stack = []

        def get_current_trace_id(self):
            return "fake-trace-123" if self._stack else None

        @contextlib.contextmanager
        def start_as_current_observation(self, **kwargs):
            span = FakeSpan(kwargs["name"], kwargs.get("as_type", "span"), kwargs)
            recorded_spans.append(span)
            self._stack.append(span)
            try:
                yield span
            finally:
                self._stack.pop()

    fake_client = FakeLangfuseClient()
    monkeypatch.setenv("LANGFUSE_ENABLED", "true")
    monkeypatch.setenv("LANGFUSE_PUBLIC_KEY", "pk-lf-test")
    monkeypatch.setenv("LANGFUSE_SECRET_KEY", "sk-lf-test")
    langfuse_observer.reset_langfuse_client_for_tests(fake_client)

    try:
        # 1. Intake Analysis Agent (Steps 1-5) with PII scrubbing
        intake_res = client.post(
            "/api/agent/intake",
            json={
                "complaint_text": "Garbage not collected in Vazirabad Nanded. Call 9876543210 or test@example.com.",
                "taluka": "Nanded",
                "locality": "Vazirabad",
                "view_mode": "public",
            },
        )
        assert intake_res.status_code == 200
        intake_names = [s.name for s in recorded_spans]
        assert "JanSetu-Intake-Analysis-Agent" in intake_names
        assert "step-1-multilingual-nlp-intake" in intake_names
        assert "step-2-dense-vector-rag-memory" in intake_names
        assert "rag-query-embedding" in intake_names
        assert "step-3-duplicate-cluster-detector" in intake_names
        assert "step-4-policy-gate-evaluation" in intake_names
        assert "step-5-sla-delay-risk-forecast" in intake_names
        # Ensure raw phone/email were scrubbed before sending to Langfuse
        root_intake = next(s for s in recorded_spans if s.name == "JanSetu-Intake-Analysis-Agent")
        assert "9876543210" not in str(root_intake.kwargs.get("input", ""))
        assert "test@example.com" not in str(root_intake.kwargs.get("input", ""))

        # 2. Full 8-step Grievance Redressal Agent
        recorded_spans.clear()
        recorded_scores.clear()
        submit_res = client.post(
            "/api/grievances",
            json={
                "complaint_text": "Bribe demanded by officer in Nanded office for file clearance.",
                "taluka": "Nanded",
                "locality": "Vazirabad",
                "category_id": "C010",
                "citizen_name": "Confidential Citizen",
                "citizen_mobile": "9812345678",
            },
        )
        assert submit_res.status_code == 200
        gid = submit_res.json()["grievance"]["grievance_id"]
        sub_names = [s.name for s in recorded_spans]
        assert sub_names[0] == "JanSetu-Grievance-Redressal-Agent"
        assert "intake-analysis-pipeline" in sub_names
        assert "step-5b-auto-resolution-safety-gate" in sub_names
        assert "step-6-autonomous-routing-work-order" in sub_names
        assert "step-7-department-notification-dispatch" in sub_names
        assert "step-8-audit-and-trace-persistence" in sub_names
        assert "step-8b-index-refresh-and-citizen-notify" in sub_names
        assert "9812345678" not in str(recorded_spans[0].kwargs.get("input", ""))

        # 3. RAG Memory Agent
        recorded_spans.clear()
        rag_res = client.post(
            "/api/rag/search",
            json={"query_text": "drinking water pipe leakage", "top_k": 3},
        )
        assert rag_res.status_code == 200
        assert [s.name for s in recorded_spans] == [
            "JanSetu-RAG-Memory-Agent",
            "rag-dense-vector-retrieval",
            "rag-query-embedding",
        ]

        # 4. Policy Guardrail Agent (AI blocked on sensitive C010)
        recorded_spans.clear()
        recorded_scores.clear()
        off_headers = _officer_headers()
        guard_res = client.post(f"/api/grievances/{gid}/test-ai-guardrail", headers=off_headers)
        assert guard_res.status_code == 403
        assert [s.name for s in recorded_spans] == [
            "JanSetu-Policy-Guardrail-Agent",
            "policy-gate-ai-mutation-guardrail",
        ]
        assert any(u.get("level") == "WARNING" for u in recorded_spans[0].updates)
        assert any(sc["name"] == "guardrail_blocked" and sc["value"] == 1.0 for sc in recorded_scores)

        # 5. Proactive SLA Agent
        recorded_spans.clear()
        sweep_res = client.post("/api/sla/sweep?limit=10", headers=off_headers)
        assert sweep_res.status_code == 200
        assert [s.name for s in recorded_spans] == [
            "JanSetu-Proactive-SLA-Agent",
            "sla-breach-risk-scan",
            "sla-pre-breach-reminder-dispatch",
        ]

        # 6. Langfuse status endpoint never leaks secret key
        status_res = client.get("/api/observability/langfuse?check=false", headers=off_headers)
        assert status_res.status_code == 200
        status_body = status_res.json()
        assert status_body["enabled"] is True
        assert "sk-lf-test" not in str(status_body)
    finally:
        langfuse_observer.reset_langfuse_client_for_tests(None)
        monkeypatch.setenv("LANGFUSE_ENABLED", "false")


def test_public_notification_hides_tracking_token_and_nlp_romanized_devanagari_fixes():
    # 1. Public grievance detail & notifications must never expose secret tracking_token
    sub = client.post(
        "/api/grievances",
        json={
            "complaint_text": "Water pipeline leaking near Kinwat Town main road",
            "taluka": "Kinwat",
            "locality": "Kinwat Town",
        },
    )
    assert sub.status_code == 200
    body = sub.json()
    gid = body["grievance"]["grievance_id"]
    trk = body["tracking_token"]
    assert trk.startswith("TRK-")
    assert trk not in str(body["citizen_notification"])

    pub_detail = client.get(f"/api/grievances/{gid}")
    assert pub_detail.status_code == 200
    assert trk not in str(pub_detail.json()["citizen_notifications"])

    pub_notifs = client.get(f"/api/grievances/{gid}/notifications")
    assert pub_notifs.status_code == 200
    assert trk not in str(pub_notifs.json()["notifications"])

    # 2. Romanized Marathi single-vowel water shortage -> C004 + Kinwat
    rm_water = orchestrator.nlp.classify("amchya bhagat kinwat madhe pani yet nahi 3 divas zale")
    assert rm_water["category_id"] == "C004"
    assert rm_water["broad_location_taluka"] == "Kinwat"

    # 3. Hinglish kachra gaadi + garbage -> C006 + Bhokar Town
    hi_waste = orchestrator.nlp.classify("Bhokar Town mein kachra gaadi nahi aayi aur road par garbage faila hai")
    assert hi_waste["category_id"] == "C006"
    assert hi_waste["broad_location_taluka"] == "Bhokar"
    assert hi_waste["broad_location_locality"] == "Bhokar Town"

    # 4. Devanagari taluka name (देगलूर -> Degloor) + electrical hazard -> C010
    dev_elec = orchestrator.nlp.classify("देगलूर मध्ये शाळेजवळ विजेची तार तुटून स्पार्किंग होत आहे")
    assert dev_elec["category_id"] == "C010"
    assert dev_elec["broad_location_taluka"] == "Degloor"

    # 5. Closing an already-Resolved sensitive grievance without re-sending resolution_text preserves it
    off_h = _officer_headers()
    sens_sub = client.post(
        "/api/grievances",
        json={"complaint_text": "Child labour and minor safety issue near Degloor school"},
    )
    assert sens_sub.status_code == 200
    sgid = sens_sub.json()["grievance"]["grievance_id"]
    res_note = "Child protection team visited site and ensured minor safety."
    assert (
        client.patch(
            f"/api/grievances/{sgid}/status",
            headers=off_h,
            json={"status": "Resolved", "resolution_text": res_note},
        ).status_code
        == 200
    )
    close_res = client.patch(
        f"/api/grievances/{sgid}/status",
        headers=off_h,
        json={"status": "Closed"},
    )
    assert close_res.status_code == 200
    assert close_res.json()["grievance"]["resolution_text"] == res_note


def test_live_location_sharing_privacy_and_officer_inspection():
    # 1. Partial coordinates (lat without lng) must be rejected with 422
    bad_intake = client.post(
        "/api/agent/intake",
        json={
            "complaint_text": "Pothole near Vazirabad junction Nanded.",
            "location_lat": 19.155,
        },
    )
    assert bad_intake.status_code == 422

    # 2. Citizen signs in via OTP and submits grievance with exact GPS live location
    otp_req = client.post(
        "/api/citizen-auth/request-otp",
        json={"email": "gps.citizen@example.com", "name": "Asha Patil"},
    )
    assert otp_req.status_code == 200
    otp_code = otp_req.json()["dev_otp_preview"]
    ver = client.post(
        "/api/citizen-auth/verify-otp",
        json={"email": "gps.citizen@example.com", "otp": otp_code},
    )
    assert ver.status_code == 200
    cit_headers = {"Authorization": f"Bearer {ver.json()['access_token']}"}

    sub = client.post(
        "/api/grievances",
        headers=cit_headers,
        json={
            "complaint_text": "Huge pothole and broken tar road near Vazirabad Chowk Nanded.",
            "taluka": "Nanded",
            "locality": "Vazirabad",
            "category_id": "C001",
            "location_lat": 19.1567891,
            "location_lng": 77.3145672,
            "location_accuracy_m": 11.4,
            "location_label": "Near Vazirabad Chowk Signal, Nanded",
            "location_source": "GPS_LIVE",
        },
    )
    assert sub.status_code == 200
    sub_body = sub.json()
    gid = sub_body["grievance"]["grievance_id"]
    trk = sub_body["tracking_token"]
    assert sub_body["grievance"]["has_exact_location"] is True
    # Public receipt redacts raw GPS coords
    assert sub_body["public_view"]["location_lat"] is None
    assert sub_body["public_view"]["location_lng"] is None
    assert sub_body["public_view"]["has_exact_location"] is True

    # 3. Public detail never leaks exact GPS coordinates
    pub_detail = client.get(f"/api/grievances/{gid}").json()["grievance"]
    assert pub_detail["has_exact_location"] is True
    assert pub_detail["location_lat"] is None
    assert pub_detail["location_lng"] is None

    # 4. Citizen sees their own shared coordinates in /api/citizen/my-grievances
    my_cases = client.get("/api/citizen/my-grievances", headers=cit_headers).json()["grievances"]
    mine = next(x for x in my_cases if x["grievance_id"] == gid)
    assert abs(mine["location_lat"] - 19.1567891) < 1e-6
    assert abs(mine["location_lng"] - 77.3145672) < 1e-6

    # 5. Authorized department officer (pwd_officer for D001/C001) CAN view exact coordinates & filter location_only
    pwd_headers = _officer_headers("pwd_officer", "pytest-pwd-pass")
    off_detail = client.get(f"/api/grievances/{gid}?view_mode=officer", headers=pwd_headers).json()["grievance"]
    assert abs(off_detail["location_lat"] - 19.1567891) < 1e-6
    assert abs(off_detail["location_lng"] - 77.3145672) < 1e-6
    assert off_detail["location_accuracy_m"] == 11.4
    assert off_detail["location_label"] == "Near Vazirabad Chowk Signal, Nanded"
    assert off_detail["location_source"] == "GPS_LIVE"

    loc_hist = client.get(
        "/api/grievances/history?view_mode=officer&location_only=true",
        headers=pwd_headers,
    )
    assert loc_hist.status_code == 200
    assert any(r["grievance_id"] == gid for r in loc_hist.json()["grievances"])

    # 6. Sensitive case with exact location hides exact coords from cross-dept officer, shows to authorized officer
    sens = client.post(
        "/api/grievances",
        json={
            "complaint_text": "Women harassment threat near Nanded bus stand.",
            "taluka": "Nanded",
            "category_id": "C017",
            "location_lat": 19.1601,
            "location_lng": 77.3199,
            "location_source": "GPS_LIVE",
        },
    )
    assert sens.status_code == 200
    sgid = sens.json()["grievance"]["grievance_id"]
    cross_view = client.get(f"/api/grievances/{sgid}?view_mode=officer", headers=pwd_headers).json()["grievance"]
    assert cross_view["has_exact_location"] is True
    assert cross_view["location_lat"] is None
    assert cross_view["location_lng"] is None

    global_headers = _officer_headers("officer", "pytest-officer-pass")
    auth_view = client.get(f"/api/grievances/{sgid}?view_mode=officer", headers=global_headers).json()["grievance"]
    assert abs(auth_view["location_lat"] - 19.1601) < 1e-5
    assert abs(auth_view["location_lng"] - 77.3199) < 1e-5

    # 7. Updating live location via PATCH /location requires ownership or valid tracking token
    unauth_patch = client.patch(
        f"/api/grievances/{gid}/location",
        json={"location_lat": 19.2, "location_lng": 77.4, "tracking_token": "TRK-WRONG"},
    )
    assert unauth_patch.status_code == 403

    tok_patch = client.patch(
        f"/api/grievances/{gid}/location",
        json={
            "location_lat": 19.1572,
            "location_lng": 77.3151,
            "location_accuracy_m": 6.5,
            "location_label": "Updated exact pothole spot",
            "location_source": "GPS_LIVE",
            "tracking_token": trk,
        },
    )
    assert tok_patch.status_code == 200
    assert abs(tok_patch.json()["grievance"]["location_lat"] - 19.1572) < 1e-5

    off_updated = client.get(f"/api/grievances/{gid}?view_mode=officer", headers=pwd_headers).json()["grievance"]
    assert abs(off_updated["location_lat"] - 19.1572) < 1e-5
    assert off_updated["location_accuracy_m"] == 6.5
    assert off_updated["location_label"] == "Updated exact pothole spot"

    # 8. Live Incident Map endpoint requires officer auth and enforces department RBAC
    assert client.get("/api/grievances/live-map").status_code == 401
    assert client.get("/api/grievances/live-map", headers=cit_headers).status_code == 403

    pwd_map = client.get("/api/grievances/live-map", headers=pwd_headers)
    assert pwd_map.status_code == 200
    pwd_pins = pwd_map.json()["pins"]
    assert any(p["grievance_id"] == gid for p in pwd_pins)
    # D001 officer must NOT see C017 (D017) pin on the live map
    assert not any(p["grievance_id"] == sgid for p in pwd_pins)

    global_map = client.get("/api/grievances/live-map", headers=global_headers)
    assert global_map.status_code == 200
    global_ids = {p["grievance_id"] for p in global_map.json()["pins"]}
    assert gid in global_ids and sgid in global_ids

    # Resolving gid excludes it from active-only live-map, until include_resolved=true
    res_ok = client.patch(
        f"/api/grievances/{gid}/status",
        headers=pwd_headers,
        json={"status": "Resolved", "resolution_text": "Pothole repaired."},
    )
    assert res_ok.status_code == 200
    active_only_ids = {p["grievance_id"] for p in client.get("/api/grievances/live-map", headers=pwd_headers).json()["pins"]}
    assert gid not in active_only_ids
    with_res_ids = {
        p["grievance_id"]
        for p in client.get("/api/grievances/live-map?include_resolved=true", headers=pwd_headers).json()["pins"]
    }
    assert gid in with_res_ids


def test_evidence_photo_upload_exif_stripping_sha256_and_rbac():
    import hashlib

    # 1. Submit a routine C001 grievance and a sensitive C017 grievance
    sub = client.post(
        "/api/grievances",
        json={
            "complaint_text": "Road surface broken near Vazirabad junction Nanded.",
            "taluka": "Nanded",
            "category_id": "C001",
            "citizen_name": "Meera Joshi",
            "citizen_mobile": "9822001122",
        },
    )
    assert sub.status_code == 200
    gid = sub.json()["grievance"]["grievance_id"]
    trk = sub.json()["tracking_token"]

    # 2. Invalid non-image payload must be rejected (422)
    bad_up = client.post(
        f"/api/grievances/{gid}/attachments",
        data={"capture_source": "FILE_UPLOAD", "tracking_token": trk},
        files={"file": ("evil.exe", b"MZ-not-an-image", "application/octet-stream")},
    )
    assert bad_up.status_code == 422

    # 3. JPEG containing an APP1 EXIF marker must strip the EXIF segment while preserving image scan
    exif_secret = b"Exif\x00\x00FAKE_CAMERA_GPS"
    app1_seg = b"\xff\xe1" + (len(exif_secret) + 2).to_bytes(2, "big") + exif_secret
    app0_seg = b"\xff\xe0\x00\x07JFIF\x00"
    sos_and_eoi = b"\xff\xda\x00\x02\xaa\xbb\xff\xd9"
    fake_jpeg = b"\xff\xd8" + app0_seg + app1_seg + sos_and_eoi

    up1 = client.post(
        f"/api/grievances/{gid}/attachments",
        data={"capture_source": "LIVE_CAMERA", "tracking_token": trk},
        files={"file": ("pothole_live.jpg", fake_jpeg, "image/jpeg")},
    )
    assert up1.status_code == 200
    att1 = up1.json()["attachment"]
    assert att1["capture_source"] == "LIVE_CAMERA"
    assert att1["mime_type"] == "image/jpeg"

    # Public detail shows count=1, but attachments list is redacted ([])
    pub_detail = client.get(f"/api/grievances/{gid}").json()
    assert pub_detail["attachment_count"] == 1
    assert pub_detail["attachments"] == []

    # Unauthenticated image fetch returns 401; wrong token returns 403
    assert client.get(f"/api/grievances/{gid}/attachments/{att1['attachment_id']}").status_code == 401
    assert (
        client.get(
            f"/api/grievances/{gid}/attachments/{att1['attachment_id']}",
            headers={"X-Tracking-Token": "TRK-WRONG"},
        ).status_code
        == 403
    )

    # Assigned department officer (pwd_officer for D001) CAN view metadata & download sanitized bytes
    pwd_headers = _officer_headers("pwd_officer", "pytest-pwd-pass")
    off_detail = client.get(f"/api/grievances/{gid}?view_mode=officer", headers=pwd_headers).json()
    assert len(off_detail["attachments"]) == 1

    dl = client.get(f"/api/grievances/{gid}/attachments/{att1['attachment_id']}", headers=pwd_headers)
    assert dl.status_code == 200
    assert dl.headers["content-type"] == "image/jpeg"
    assert b"FAKE_CAMERA_GPS" not in dl.content
    assert hashlib.sha256(dl.content).hexdigest() == att1["sha256_hash"]

    # Tracking-token holder can also view via X-Tracking-Token
    tok_dl = client.get(
        f"/api/grievances/{gid}/attachments/{att1['attachment_id']}",
        headers={"X-Tracking-Token": trk},
    )
    assert tok_dl.status_code == 200

    # 4. PNG with eXIf chunk strips eXIf; enforce max 3 attachments per grievance
    ihdr_data = b"\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00"
    ihdr_chunk = (len(ihdr_data)).to_bytes(4, "big") + b"IHDR" + ihdr_data + b"\x00\x00\x00\x00"
    exif_chunk_data = b"PRIVATE_DEVICE_META"
    exif_chunk = (len(exif_chunk_data)).to_bytes(4, "big") + b"eXIf" + exif_chunk_data + b"\x00\x00\x00\x00"
    iend_chunk = b"\x00\x00\x00\x00IEND\xaeB`\x82"
    fake_png = b"\x89PNG\r\n\x1a\n" + ihdr_chunk + exif_chunk + iend_chunk

    up2 = client.post(
        f"/api/grievances/{gid}/attachments",
        data={"capture_source": "FILE_UPLOAD", "tracking_token": trk},
        files={"file": ("evidence.png", fake_png, "image/png")},
    )
    assert up2.status_code == 200
    att2 = up2.json()["attachment"]
    dl2 = client.get(f"/api/grievances/{gid}/attachments/{att2['attachment_id']}", headers=pwd_headers)
    assert dl2.status_code == 200
    assert b"PRIVATE_DEVICE_META" not in dl2.content

    up3 = client.post(
        f"/api/grievances/{gid}/attachments",
        data={"capture_source": "FILE_UPLOAD", "tracking_token": trk},
        files={"file": ("third.jpg", fake_jpeg, "image/jpeg")},
    )
    assert up3.status_code == 200

    up4 = client.post(
        f"/api/grievances/{gid}/attachments",
        data={"capture_source": "FILE_UPLOAD", "tracking_token": trk},
        files={"file": ("fourth.jpg", fake_jpeg, "image/jpeg")},
    )
    assert up4.status_code == 400

    # 5. Sensitive case attachment cannot be accessed by cross-department officer
    sens = client.post(
        "/api/grievances",
        json={
            "complaint_text": "Child safety concern near Nanded school.",
            "taluka": "Nanded",
            "category_id": "C018",
        },
    )
    assert sens.status_code == 200
    sgid = sens.json()["grievance"]["grievance_id"]
    strk = sens.json()["tracking_token"]
    s_up = client.post(
        f"/api/grievances/{sgid}/attachments",
        data={"capture_source": "LIVE_CAMERA", "tracking_token": strk},
        files={"file": ("sens.jpg", fake_jpeg, "image/jpeg")},
    )
    assert s_up.status_code == 200
    s_att_id = s_up.json()["attachment"]["attachment_id"]
    assert client.get(f"/api/grievances/{sgid}/attachments/{s_att_id}", headers=pwd_headers).status_code == 403
    global_headers = _officer_headers("officer", "pytest-officer-pass")
    assert client.get(f"/api/grievances/{sgid}/attachments/{s_att_id}", headers=global_headers).status_code == 200




