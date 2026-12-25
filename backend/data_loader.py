"""CSV Dataset Ingestion (UTF-8 BOM + whitespace stripping) and MySQL/MariaDB (XAMPP) Runtime Store."""

from __future__ import annotations

import csv
import hashlib
import json
import os
import queue
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional, Sequence, Set, Tuple

import pymysql
import pymysql.cursors

ROOT_DIR = Path(__file__).resolve().parent.parent
DATASETS_DIR = ROOT_DIR / "datasets"
MYSQL_SCHEMA_PATH = Path(__file__).resolve().parent / "sql" / "schema_mysql.sql"

ALL_TABLES = [
    "departments",
    "grievance_categories",
    "grievances",
    "grievance_vectors",
    "work_orders",
    "notifications",
    "audit_logs",
    "agent_traces",
    "grievance_pii_vault",
    "pii_access_requests",
    "citizen_notifications",
    "grievance_attachments",
]

ALLOWED_GRIEVANCE_UPDATE_COLUMNS: Set[str] = {
    "complaint_text",
    "original_text",
    "detected_language",
    "category_id",
    "category",
    "subcategory",
    "department_id",
    "assigned_officer",
    "broad_location_taluka",
    "broad_location_locality",
    "resolution_date",
    "status",
    "resolution_text",
    "citizen_feedback",
    "priority",
    "sla_days",
    "sensitive",
    "identity_hiding",
    "resolution_actor",
    "ai_auto_closed",
    "human_review_required",
    "human_review_status",
    "confidence",
    "related_grievance_ids",
    "pii_redacted_summary",
    "citizen_name",
    "citizen_mobile",
    "citizen_email",
    "hide_personal_details",
    "tracking_token_hash",
    "citizen_user_id",
    "citizen_email_hash",
    "location_lat",
    "location_lng",
    "location_accuracy_m",
    "location_label",
    "location_captured_at",
    "location_source",
}


def hash_citizen_email(email: str) -> str:
    """Return deterministic SHA-256 hex digest for normalized citizen email lookups."""
    clean = (email or "").strip().lower()
    if not clean or "@" not in clean or "*" in clean:
        return ""
    return hashlib.sha256(clean.encode("utf-8")).hexdigest()


def _load_dotenv(env_path: Path = ROOT_DIR / ".env") -> None:
    """Load simple KEY=VALUE pairs from repo .env without overriding existing env vars."""
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def _parse_bool(val: str) -> bool:
    return str(val).strip().lower() in {"true", "1", "yes"}


def _parse_int(val: str, default: int = 0) -> int:
    try:
        return int(str(val).strip())
    except (ValueError, TypeError):
        return default


def load_stripped_csv(path: Path) -> List[Dict[str, str]]:
    """Read CSV with utf-8-sig and strip all column names and cell values."""
    rows: List[Dict[str, str]] = []
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        if not reader.fieldnames:
            return rows
        clean_fields = [col.strip() for col in reader.fieldnames]
        for raw_row in reader:
            cleaned: Dict[str, str] = {}
            for orig_k, clean_k in zip(reader.fieldnames, clean_fields):
                val = raw_row.get(orig_k, "")
                cleaned[clean_k] = val.strip() if isinstance(val, str) else ""
            rows.append(cleaned)
    return rows


class DatasetCatalog:
    """In-memory normalized catalog of Category Master, Departments, and Talukas."""

    def __init__(self, datasets_dir: Path = DATASETS_DIR) -> None:
        self.datasets_dir = datasets_dir
        self.categories: List[Dict[str, Any]] = []
        self.category_by_id: Dict[str, Dict[str, Any]] = {}
        self.departments: List[Dict[str, Any]] = []
        self.department_by_id: Dict[str, Dict[str, Any]] = {}
        self.talukas: Dict[str, List[str]] = {}
        self.localities_to_taluka: Dict[str, str] = {}
        self.seed_history: List[Dict[str, Any]] = []
        self._load_all()

    def _load_all(self) -> None:
        raw_depts = load_stripped_csv(self.datasets_dir / "department_directory.csv")
        for row in raw_depts:
            dept = {
                "department_id": row["department_id"],
                "department_name": row["department_name"],
                "service_scope": row["service_scope"],
                "jurisdiction_type": row["jurisdiction_type"],
                "jurisdiction_mapping": row["jurisdiction_mapping"],
                "contact_email_demo": row["contact_email_demo"],
                "contact_channel": row["contact_channel"],
                "mock_webhook_id": row["mock_webhook_id"],
                "is_real_contact": _parse_bool(row["is_real_contact"]),
                "notes": row["notes"],
            }
            self.departments.append(dept)
            self.department_by_id[dept["department_id"]] = dept

        raw_cats = load_stripped_csv(self.datasets_dir / "grievance_category_master.csv")
        for row in raw_cats:
            cat = {
                "category_id": row["category_id"],
                "category": row["category"],
                "subcategory": row["subcategory"],
                "responsible_department_id": row["responsible_department_id"],
                "responsible_department": row["responsible_department"],
                "default_assignee": row["default_assignee"],
                "sla_days": _parse_int(row["sla_days"], 5),
                "sensitive": _parse_bool(row["sensitive"]),
                "identity_hiding": _parse_bool(row["identity_hiding"]),
                "default_priority": row["default_priority"],
                "auto_resolution_allowed": _parse_bool(row["auto_resolution_allowed"]),
                "policy_note": row["policy_note"],
            }
            self.categories.append(cat)
            self.category_by_id[cat["category_id"]] = cat

        raw_hist = load_stripped_csv(self.datasets_dir / "mock_grievance_history.csv")
        taluka_map: Dict[str, set] = {}
        for row in raw_hist:
            taluka = row.get("broad_location_taluka", "")
            locality = row.get("broad_location_locality", "")
            if taluka:
                taluka_map.setdefault(taluka, set())
                if locality:
                    taluka_map[taluka].add(locality)
                    self.localities_to_taluka[locality.lower()] = taluka

            item = {
                "grievance_id": row["grievance_id"],
                "complaint_text": row["complaint_text"],
                "category_id": row["category_id"],
                "category": row["category"],
                "subcategory": row["subcategory"],
                "department_id": row["department_id"],
                "broad_location_taluka": taluka,
                "broad_location_locality": locality,
                "submission_date": row["submission_date"],
                "resolution_date": row.get("resolution_date", ""),
                "status": row["status"],
                "resolution_text": row.get("resolution_text", ""),
                "citizen_feedback": row.get("citizen_feedback", "Not yet provided"),
                "priority": row["priority"],
                "sla_days": _parse_int(row["sla_days"], 5),
                "sensitive": _parse_bool(row["sensitive"]),
                "identity_hiding": _parse_bool(row["identity_hiding"]),
                "resolution_actor": row.get("resolution_actor", "NOT_RESOLVED"),
                "ai_auto_closed": _parse_bool(row.get("ai_auto_closed", "False")),
                "data_origin": row.get("data_origin", "SYNTHETIC_DEMO"),
            }
            self.seed_history.append(item)

        self.talukas = {k: sorted(v) for k, v in sorted(taluka_map.items())}


class RuntimeStore:
    """MySQL / MariaDB (XAMPP) Runtime Store with bounded connection pool and atomic transactions."""

    def __init__(
        self,
        catalog: DatasetCatalog,
        mysql_config: Optional[Dict[str, Any]] = None,
    ) -> None:
        _load_dotenv()
        self.catalog = catalog
        self.backend = "mysql"

        cfg = mysql_config or {}
        self.mysql_host = str(cfg.get("host") or os.environ.get("MYSQL_HOST", "127.0.0.1"))
        self.mysql_port = int(cfg.get("port") or os.environ.get("MYSQL_PORT", "3306"))
        self.mysql_user = str(cfg.get("user") or os.environ.get("MYSQL_USER", "root"))
        self.mysql_password = str(cfg.get("password") if "password" in cfg else os.environ.get("MYSQL_PASSWORD", ""))
        self.mysql_database = str(cfg.get("database") or os.environ.get("MYSQL_DATABASE", "jansetu_grievance"))

        self._pool_size = max(2, int(os.environ.get("MYSQL_POOL_SIZE", "10")))
        self._pool_timeout = float(os.environ.get("MYSQL_POOL_TIMEOUT_SEC", "5.0"))
        self._mysql_pool: queue.LifoQueue[Any] = queue.LifoQueue(maxsize=self._pool_size)
        self._mysql_sem = threading.BoundedSemaphore(self._pool_size)
        self._tx_local = threading.local()

        self._init_db()

    def _upsert_sql(self, table: str, columns: Sequence[str]) -> str:
        cols_str = ", ".join(f"`{c}`" for c in columns)
        placeholders = ", ".join(["%s"] * len(columns))
        update_clause = ", ".join(f"`{col}` = VALUES(`{col}`)" for col in columns[1:])
        return (
            f"INSERT INTO {table} ({cols_str}) VALUES ({placeholders}) "
            f"ON DUPLICATE KEY UPDATE {update_clause}"
        )

    def _open_mysql_connection(self) -> Any:
        return pymysql.connect(
            host=self.mysql_host,
            port=self.mysql_port,
            user=self.mysql_user,
            password=self.mysql_password,
            database=self.mysql_database,
            charset="utf8mb4",
            cursorclass=pymysql.cursors.DictCursor,
            autocommit=False,
            connect_timeout=5,
            read_timeout=15,
            write_timeout=15,
        )

    def _acquire_connection(self) -> Any:
        if not self._mysql_sem.acquire(timeout=self._pool_timeout):
            raise TimeoutError(
                f"MySQL connection pool exhausted (max {self._pool_size} active connections)."
            )
        try:
            while True:
                try:
                    conn = self._mysql_pool.get_nowait()
                except queue.Empty:
                    return self._open_mysql_connection()
                try:
                    conn.ping(reconnect=False)
                    return conn
                except Exception:
                    try:
                        conn.close()
                    except Exception:
                        pass
        except Exception:
            self._mysql_sem.release()
            raise

    def _release_connection(self, conn: Any, broken: bool = False) -> None:
        try:
            if broken:
                try:
                    conn.close()
                except Exception:
                    pass
                return
            try:
                conn.rollback()
                self._mysql_pool.put_nowait(conn)
            except Exception:
                try:
                    conn.close()
                except Exception:
                    pass
        finally:
            self._mysql_sem.release()

    @contextmanager
    def transaction(self) -> Iterator[Any]:
        """Run multiple DB operations in one atomic unit-of-work transaction."""
        active_conn = getattr(self._tx_local, "conn", None)
        if active_conn is not None:
            yield active_conn
            return

        conn = self._acquire_connection()
        broken = False
        try:
            conn.begin()
            self._tx_local.conn = conn
            yield conn
            conn.commit()
        except Exception:
            broken = True
            try:
                conn.rollback()
            except Exception:
                pass
            raise
        finally:
            self._tx_local.conn = None
            self._release_connection(conn, broken=broken)

    @contextmanager
    def _connection(self) -> Iterator[Tuple[Any, bool]]:
        """Yield (conn, managed_externally) so queries reuse active transaction() if present."""
        active_conn = getattr(self._tx_local, "conn", None)
        if active_conn is not None:
            yield active_conn, True
            return

        conn = self._acquire_connection()
        broken = False
        try:
            yield conn, False
        except Exception:
            broken = True
            raise
        finally:
            self._release_connection(conn, broken=broken)

    def _fetchall(self, query: str, params: Sequence[Any] = ()) -> List[Dict[str, Any]]:
        with self._connection() as (conn, _):
            with conn.cursor() as cur:
                cur.execute(query, params)
                return list(cur.fetchall())

    def _fetchone(self, query: str, params: Sequence[Any] = ()) -> Optional[Dict[str, Any]]:
        with self._connection() as (conn, _):
            with conn.cursor() as cur:
                cur.execute(query, params)
                row = cur.fetchone()
                return dict(row) if row else None

    def _execute(self, query: str, params: Sequence[Any] = ()) -> None:
        with self._connection() as (conn, in_tx):
            with conn.cursor() as cur:
                cur.execute(query, params)
            if not in_tx:
                conn.commit()

    def _executemany(self, query: str, rows: Sequence[Sequence[Any]]) -> None:
        if not rows:
            return
        with self._connection() as (conn, in_tx):
            with conn.cursor() as cur:
                cur.executemany(query, rows)
            if not in_tx:
                conn.commit()

    def ping(self) -> bool:
        """Verify live database connectivity."""
        row = self._fetchone("SELECT 1 AS ok")
        return bool(row and row.get("ok") == 1)

    def _init_db(self) -> None:
        # Serialize multi-worker bootstrap DDL + initial seeding via MySQL advisory lock
        lock_conn = pymysql.connect(
            host=self.mysql_host,
            port=self.mysql_port,
            user=self.mysql_user,
            password=self.mysql_password,
            charset="utf8mb4",
            autocommit=True,
            connect_timeout=5,
        )
        lock_acquired = False
        try:
            with lock_conn.cursor() as cur:
                cur.execute("SELECT GET_LOCK(%s, 30)", (f"jansetu_init_{self.mysql_database}",))
                row = cur.fetchone()
                lock_acquired = bool(row and row[0] == 1)
            self._init_mysql_schema()
            self._seed_catalog_tables()
            seed_mock = os.environ.get("SEED_MOCK_HISTORY", "true").strip().lower() in {"1", "true", "yes"}
            if seed_mock:
                count_row = self._fetchone("SELECT COUNT(*) AS cnt FROM grievances")
                if (count_row or {}).get("cnt", 0) == 0:
                    self._seed_initial_data()
            self._sync_sequences()
        finally:
            if lock_acquired:
                try:
                    with lock_conn.cursor() as cur:
                        cur.execute("SELECT RELEASE_LOCK(%s)", (f"jansetu_init_{self.mysql_database}",))
                except Exception:
                    pass
            lock_conn.close()

    def _init_mysql_schema(self) -> None:
        bootstrap_conn = pymysql.connect(
            host=self.mysql_host,
            port=self.mysql_port,
            user=self.mysql_user,
            password=self.mysql_password,
            charset="utf8mb4",
            autocommit=True,
            connect_timeout=5,
        )
        try:
            with bootstrap_conn.cursor() as cur:
                cur.execute(
                    f"CREATE DATABASE IF NOT EXISTS `{self.mysql_database}` "
                    "CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
                )
        finally:
            bootstrap_conn.close()

        ddl_text = MYSQL_SCHEMA_PATH.read_text(encoding="utf-8")
        # Strip CREATE DATABASE / USE statements so custom MYSQL_DATABASE names work seamlessly
        statements: List[str] = []
        for raw_stmt in ddl_text.split(";"):
            lines = [ln for ln in raw_stmt.splitlines() if not ln.strip().startswith("--")]
            stmt = "\n".join(lines).strip()
            if not stmt:
                continue
            upper = stmt.upper()
            if upper.startswith("CREATE DATABASE") or upper.startswith("USE "):
                continue
            statements.append(stmt)

        with self._connection() as (conn, _):
            with conn.cursor() as cur:
                for stmt in statements:
                    cur.execute(stmt)
                self._ensure_grievance_columns(cur)
            conn.commit()

    def _get_table_columns(self, cur: Any, table_name: str) -> Set[str]:
        cur.execute(
            """
            SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = %s AND TABLE_NAME = %s
            """,
            (self.mysql_database, table_name),
        )
        return {row[0] if isinstance(row, tuple) else row["COLUMN_NAME"] for row in cur.fetchall()}

    def _ensure_grievance_columns(self, cur: Any) -> None:
        """Idempotently add newer columns to existing tables without wiping data."""
        existing = self._get_table_columns(cur, "grievances")
        migrations = [
            ("citizen_name", "ALTER TABLE grievances ADD COLUMN citizen_name VARCHAR(120) NOT NULL DEFAULT '' AFTER pii_redacted_summary"),
            ("citizen_mobile", "ALTER TABLE grievances ADD COLUMN citizen_mobile VARCHAR(32) NOT NULL DEFAULT '' AFTER citizen_name"),
            ("citizen_email", "ALTER TABLE grievances ADD COLUMN citizen_email VARCHAR(160) NOT NULL DEFAULT '' AFTER citizen_mobile"),
            ("hide_personal_details", "ALTER TABLE grievances ADD COLUMN hide_personal_details TINYINT(1) NOT NULL DEFAULT 0 AFTER citizen_email"),
            ("tracking_token_hash", "ALTER TABLE grievances ADD COLUMN tracking_token_hash VARCHAR(64) NOT NULL DEFAULT '' AFTER hide_personal_details"),
            ("citizen_user_id", "ALTER TABLE grievances ADD COLUMN citizen_user_id VARCHAR(32) NOT NULL DEFAULT '' AFTER tracking_token_hash"),
            ("citizen_email_hash", "ALTER TABLE grievances ADD COLUMN citizen_email_hash VARCHAR(64) NOT NULL DEFAULT '' AFTER citizen_user_id"),
            ("location_lat", "ALTER TABLE grievances ADD COLUMN location_lat DOUBLE NULL DEFAULT NULL AFTER citizen_email_hash"),
            ("location_lng", "ALTER TABLE grievances ADD COLUMN location_lng DOUBLE NULL DEFAULT NULL AFTER location_lat"),
            ("location_accuracy_m", "ALTER TABLE grievances ADD COLUMN location_accuracy_m DOUBLE NULL DEFAULT NULL AFTER location_lng"),
            ("location_label", "ALTER TABLE grievances ADD COLUMN location_label VARCHAR(255) NOT NULL DEFAULT '' AFTER location_accuracy_m"),
            ("location_captured_at", "ALTER TABLE grievances ADD COLUMN location_captured_at VARCHAR(48) NOT NULL DEFAULT '' AFTER location_label"),
            ("location_source", "ALTER TABLE grievances ADD COLUMN location_source VARCHAR(32) NOT NULL DEFAULT '' AFTER location_captured_at"),
        ]
        for col_name, alter_sql in migrations:
            if col_name not in existing:
                cur.execute(alter_sql)

        cur.execute(
            """
            SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
            WHERE TABLE_SCHEMA = %s AND TABLE_NAME = 'grievances'
            """,
            (self.mysql_database,),
        )
        existing_idx = {row[0] if isinstance(row, tuple) else row["INDEX_NAME"] for row in cur.fetchall()}
        for idx_name, idx_sql in (
            ("idx_grv_cit_user", "CREATE INDEX idx_grv_cit_user ON grievances (citizen_user_id)"),
            ("idx_grv_cit_email_hash", "CREATE INDEX idx_grv_cit_email_hash ON grievances (citizen_email_hash)"),
        ):
            if idx_name not in existing_idx:
                cur.execute(idx_sql)

        self._backfill_citizen_email_hashes(cur)

        usr_cols = self._get_table_columns(cur, "users")
        if usr_cols and "token_version" not in usr_cols:
            cur.execute("ALTER TABLE users ADD COLUMN token_version INT NOT NULL DEFAULT 1 AFTER is_active")

        aud_cols = self._get_table_columns(cur, "audit_logs")
        for col_name, alter_sql in (
            ("prev_hash", "ALTER TABLE audit_logs ADD COLUMN prev_hash VARCHAR(64) NOT NULL DEFAULT '' AFTER trace_id"),
            ("entry_hash", "ALTER TABLE audit_logs ADD COLUMN entry_hash VARCHAR(64) NOT NULL DEFAULT '' AFTER prev_hash"),
        ):
            if col_name not in aud_cols:
                cur.execute(alter_sql)

        cit_cols = self._get_table_columns(cur, "citizen_users")
        if cit_cols and "password_hash" not in cit_cols:
            cur.execute("ALTER TABLE citizen_users ADD COLUMN password_hash VARCHAR(256) NOT NULL DEFAULT '' AFTER email")

        otp_cols = self._get_table_columns(cur, "citizen_otps")
        if otp_cols and "pending_password_hash" not in otp_cols:
            cur.execute(
                "ALTER TABLE citizen_otps ADD COLUMN pending_password_hash VARCHAR(256) NOT NULL DEFAULT '' AFTER pending_mobile"
            )

    def _backfill_citizen_email_hashes(self, cur: Any) -> None:
        """Populate citizen_email_hash for existing grievances (including vault-masked records)."""
        cur.execute(
            """
            SELECT g.grievance_id, g.citizen_email, v.encrypted_original_text
            FROM grievances g
            LEFT JOIN grievance_pii_vault v ON v.grievance_id = g.grievance_id
            WHERE g.citizen_email_hash = ''
              AND (g.citizen_email != '' OR v.encrypted_original_text IS NOT NULL)
            """
        )
        rows = cur.fetchall()
        if not rows:
            return
        decrypt_fn = None
        try:
            from backend.auth import decrypt_pii_text

            decrypt_fn = decrypt_pii_text
        except Exception:
            try:
                from auth import decrypt_pii_text

                decrypt_fn = decrypt_pii_text
            except Exception:
                decrypt_fn = None

        for r in rows:
            gid = r[0] if isinstance(r, tuple) else r.get("grievance_id", "")
            raw_email = r[1] if isinstance(r, tuple) else r.get("citizen_email", "")
            enc_vault = r[2] if isinstance(r, tuple) else r.get("encrypted_original_text", "")
            resolved_hash = hash_citizen_email(str(raw_email or ""))
            if not resolved_hash and enc_vault and decrypt_fn:
                try:
                    parsed = json.loads(decrypt_fn(str(enc_vault)))
                    if isinstance(parsed, dict):
                        resolved_hash = hash_citizen_email(str(parsed.get("citizen_email", "")))
                except Exception:
                    resolved_hash = ""
            if gid and resolved_hash:
                cur.execute(
                    "UPDATE grievances SET citizen_email_hash = %s WHERE grievance_id = %s AND citizen_email_hash = ''",
                    (resolved_hash, gid),
                )

    def _max_numeric_suffix(self, table: str, col: str, default_floor: int = 0) -> int:
        rows = self._fetchall(f"SELECT {col} AS id_val FROM {table}")
        max_val = default_floor
        for r in rows:
            val = str(r.get("id_val") or "")
            if "-" in val:
                try:
                    max_val = max(max_val, int(val.split("-", 1)[1]))
                except ValueError:
                    pass
        return max_val

    def _sync_sequences(self) -> None:
        """Initialize id_sequences rows atomically from current max IDs without overwriting higher counters."""
        seed_mock = os.environ.get("SEED_MOCK_HISTORY", "true").strip().lower() in {"1", "true", "yes"}
        targets = {
            "grievances": self._max_numeric_suffix("grievances", "grievance_id", 800 if seed_mock else 0),
            "work_orders": self._max_numeric_suffix("work_orders", "work_order_id", 0),
            "notifications": self._max_numeric_suffix("notifications", "notification_id", 0),
            "citizen_notifications": self._max_numeric_suffix("citizen_notifications", "notification_id", 0),
            "audit_logs": self._max_numeric_suffix("audit_logs", "audit_id", 0),
            "pii_access_requests": self._max_numeric_suffix("pii_access_requests", "request_id", 0),
            "index_version": 1,
        }
        with self.transaction():
            for seq_name, floor_val in targets.items():
                existing = self._fetchone("SELECT next_val FROM id_sequences WHERE seq_name = %s", (seq_name,))
                if existing is None:
                    self._execute(
                        "INSERT INTO id_sequences (seq_name, next_val) VALUES (%s, %s)",
                        (seq_name, floor_val),
                    )
                elif int(existing["next_val"]) < floor_val:
                    self._execute(
                        "UPDATE id_sequences SET next_val = %s WHERE seq_name = %s",
                        (floor_val, seq_name),
                    )

    def _next_atomic_id(self, seq_name: str, prefix: str) -> str:
        """Allocate a strictly monotonic ID atomically inside a MySQL transaction."""
        with self.transaction() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE id_sequences SET next_val = LAST_INSERT_ID(next_val + 1) WHERE seq_name = %s",
                    (seq_name,),
                )
                if cur.rowcount == 0:
                    cur.execute(
                        "INSERT INTO id_sequences (seq_name, next_val) VALUES (%s, LAST_INSERT_ID(1)) "
                        "ON DUPLICATE KEY UPDATE next_val = LAST_INSERT_ID(next_val + 1)",
                        (seq_name,),
                    )
                cur.execute("SELECT LAST_INSERT_ID() AS val")
                next_num = int((cur.fetchone() or {}).get("val", 1))
            return f"{prefix}-{next_num:05d}"

    def _seed_catalog_tables(self) -> None:
        if self.catalog.departments:
            dept_cols = (
                "department_id", "department_name", "service_scope", "jurisdiction_type",
                "jurisdiction_mapping", "contact_email_demo", "contact_channel",
                "mock_webhook_id", "is_real_contact", "notes",
            )
            dept_rows = [
                (
                    d["department_id"], d["department_name"], d["service_scope"], d["jurisdiction_type"],
                    d["jurisdiction_mapping"], d["contact_email_demo"], d["contact_channel"],
                    d["mock_webhook_id"], 1 if d["is_real_contact"] else 0, d["notes"],
                )
                for d in self.catalog.departments
            ]
            self._executemany(self._upsert_sql("departments", dept_cols), dept_rows)

        if self.catalog.categories:
            cat_cols = (
                "category_id", "category", "subcategory", "responsible_department_id",
                "responsible_department", "default_assignee", "sla_days", "sensitive",
                "identity_hiding", "default_priority", "auto_resolution_allowed", "policy_note",
            )
            cat_rows = [
                (
                    c["category_id"], c["category"], c["subcategory"], c["responsible_department_id"],
                    c["responsible_department"], c["default_assignee"], int(c["sla_days"]),
                    1 if c["sensitive"] else 0, 1 if c["identity_hiding"] else 0,
                    c["default_priority"], 1 if c["auto_resolution_allowed"] else 0, c["policy_note"],
                )
                for c in self.catalog.categories
            ]
            self._executemany(self._upsert_sql("grievance_categories", cat_cols), cat_rows)

    def _seed_initial_data(self) -> None:
        now_iso = datetime.now(timezone.utc).isoformat()
        rows_to_insert = []
        for g in self.catalog.seed_history:
            cat = self.catalog.category_by_id.get(g["category_id"], {})
            assignee = cat.get("default_assignee", "")
            hr_req = 1 if (g["sensitive"] and g["status"] in {"Submitted", "In Progress"}) else 0
            hr_status = "PENDING_HUMAN_REVIEW" if hr_req else ("APPROVED" if g["sensitive"] else "NOT_REQUIRED")
            redacted = (
                f"Protected {g['category']} concern in {g['broad_location_taluka']} taluka (identity & exact location shielded)."
                if g["identity_hiding"]
                else g["complaint_text"]
            )
            rows_to_insert.append(
                (
                    g["grievance_id"],
                    g["complaint_text"],
                    g["complaint_text"],
                    "English",
                    g["category_id"],
                    g["category"],
                    g["subcategory"],
                    g["department_id"],
                    assignee,
                    g["broad_location_taluka"],
                    g["broad_location_locality"],
                    g["submission_date"],
                    g["resolution_date"],
                    g["status"],
                    g["resolution_text"],
                    g["citizen_feedback"],
                    g["priority"],
                    g["sla_days"],
                    1 if g["sensitive"] else 0,
                    1 if g["identity_hiding"] else 0,
                    g["resolution_actor"],
                    1 if g["ai_auto_closed"] else 0,
                    hr_req,
                    hr_status,
                    0.96,
                    "[]",
                    redacted,
                    g["data_origin"],
                    now_iso,
                )
            )

        self._executemany(
            """
            INSERT INTO grievances (
                grievance_id, complaint_text, original_text, detected_language,
                category_id, category, subcategory, department_id, assigned_officer,
                broad_location_taluka, broad_location_locality, submission_date,
                resolution_date, status, resolution_text, citizen_feedback,
                priority, sla_days, `sensitive`, identity_hiding, resolution_actor,
                ai_auto_closed, human_review_required, human_review_status,
                confidence, related_grievance_ids, pii_redacted_summary,
                data_origin, created_at
            ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            """,
            rows_to_insert,
        )
        seed_summary = "Ingested 30 categories, 20 mock departments, and 800 synthetic historical grievances with UTF-8 BOM + whitespace stripping."
        seed_hash = self._compute_audit_hash(
            "AUD-00001", now_iso, "SYSTEM_BOOTSTRAP", "INGEST_SYNTHETIC_DATASET",
            "DATASET_PACK_800", "CATEGORY_MASTER_SOURCE_OF_TRUTH", seed_summary, "GENESIS",
        )
        self._execute(
            """
            INSERT INTO audit_logs (
                audit_id, timestamp, actor, model_or_agent, confidence,
                tool_action, affected_record, policy_rule, summary, trace_id,
                prev_hash, entry_hash
            ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            """,
            (
                "AUD-00001",
                now_iso,
                "SYSTEM_BOOTSTRAP",
                "DatasetIngestor-v1",
                1.0,
                "INGEST_SYNTHETIC_DATASET",
                "DATASET_PACK_800",
                "CATEGORY_MASTER_SOURCE_OF_TRUTH",
                seed_summary,
                "TRC-BOOTSTRAP",
                "GENESIS",
                seed_hash,
            ),
        )

    def _row_to_dict(self, row: Dict[str, Any]) -> Dict[str, Any]:
        d = dict(row)
        d.pop("tracking_token_hash", None)
        d.pop("citizen_user_id", None)
        d.pop("citizen_email_hash", None)
        for bcol in ("sensitive", "identity_hiding", "ai_auto_closed", "human_review_required", "hide_personal_details"):
            if bcol in d:
                d[bcol] = bool(d[bcol])
        try:
            d["related_grievance_ids"] = json.loads(d.get("related_grievance_ids") or "[]")
        except json.JSONDecodeError:
            d["related_grievance_ids"] = []
        dept = self.catalog.department_by_id.get(d["department_id"], {})
        d["department_name"] = dept.get("department_name", d["department_id"])
        d["has_exact_location"] = d.get("location_lat") is not None and d.get("location_lng") is not None
        return d

    @staticmethod
    def _dept_scope_clause(
        allowed_departments: Optional[Sequence[str]],
    ) -> Tuple[bool, Optional[str], List[str]]:
        """Return (is_empty_deny, sql_clause_or_none, params) for department RBAC filtering."""
        if allowed_departments is None or "*" in allowed_departments:
            return False, None, []
        depts = [d for d in allowed_departments if d]
        if not depts:
            return True, None, []
        placeholders = ", ".join(["%s"] * len(depts))
        return False, f"department_id IN ({placeholders})", depts

    def get_all_grievances(self) -> List[Dict[str, Any]]:
        rows = self._fetchall("SELECT * FROM grievances ORDER BY submission_date DESC, grievance_id DESC")
        return [self._row_to_dict(r) for r in rows]

    def get_open_grievances_for_sla(
        self, allowed_departments: Optional[Sequence[str]] = None
    ) -> List[Dict[str, Any]]:
        """Lightweight column projection for SLA radar and overview metrics (skips TEXT/LONGTEXT blobs)."""
        deny_all, dept_sql, dept_params = self._dept_scope_clause(allowed_departments)
        if deny_all:
            return []
        where = "WHERE status IN ('Submitted', 'In Progress')"
        if dept_sql:
            where += f" AND {dept_sql}"
        rows = self._fetchall(
            "SELECT grievance_id, category_id, category, subcategory, department_id, "
            "broad_location_taluka, priority, status, `sensitive`, identity_hiding, "
            f"submission_date, sla_days FROM grievances {where} "
            "ORDER BY submission_date DESC, grievance_id DESC",
            dept_params,
        )
        out: List[Dict[str, Any]] = []
        for r in rows:
            d = dict(r)
            d["sensitive"] = bool(d["sensitive"])
            d["identity_hiding"] = bool(d["identity_hiding"])
            dept = self.catalog.department_by_id.get(d["department_id"], {})
            d["department_name"] = dept.get("department_name", d["department_id"])
            out.append(d)
        return out

    def query_grievances(
        self,
        status: str = "",
        taluka: str = "",
        category_id: str = "",
        department_id: str = "",
        allowed_departments: Optional[Sequence[str]] = None,
        sensitive_only: bool = False,
        human_review_only: bool = False,
        location_only: bool = False,
        search: str = "",
        public_mode: bool = False,
        limit: int = 60,
        offset: int = 0,
    ) -> Tuple[int, List[Dict[str, Any]]]:
        """Filter, count, and paginate grievances directly in SQL."""
        deny_all, dept_sql, dept_params = self._dept_scope_clause(allowed_departments)
        if deny_all:
            return 0, []

        clauses: List[str] = []
        params: List[Any] = []

        if dept_sql:
            clauses.append(dept_sql)
            params.extend(dept_params)

        if status:
            clauses.append("status = %s")
            params.append(status)
        if taluka:
            clauses.append("LOWER(broad_location_taluka) = LOWER(%s)")
            params.append(taluka)
        if category_id:
            clauses.append("category_id = %s")
            params.append(category_id)
        if department_id:
            clauses.append("department_id = %s")
            params.append(department_id)
        if sensitive_only:
            clauses.append("`sensitive` = 1")
        if human_review_only:
            clauses.append("human_review_required = 1")
        if location_only:
            clauses.append("location_lat IS NOT NULL AND location_lng IS NOT NULL")

        q = search.strip()
        if q:
            like = f"%{q.lower()}%"
            if public_mode:
                clauses.append(
                    "(LOWER(grievance_id) LIKE %s OR LOWER(category) LIKE %s OR LOWER(subcategory) LIKE %s "
                    "OR LOWER(broad_location_taluka) LIKE %s "
                    "OR (identity_hiding = 0 AND `sensitive` = 0 AND (LOWER(complaint_text) LIKE %s OR LOWER(broad_location_locality) LIKE %s)))"
                )
            else:
                clauses.append(
                    "(LOWER(grievance_id) LIKE %s OR LOWER(complaint_text) LIKE %s OR LOWER(category) LIKE %s "
                    "OR LOWER(subcategory) LIKE %s OR LOWER(broad_location_taluka) LIKE %s "
                    "OR LOWER(broad_location_locality) LIKE %s)"
                )
            params.extend([like, like, like, like, like, like])

        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        cnt_row = self._fetchone(f"SELECT COUNT(*) AS cnt FROM grievances {where_sql}", params)
        total = int((cnt_row or {}).get("cnt", 0))

        rows = self._fetchall(
            f"SELECT * FROM grievances {where_sql} ORDER BY submission_date DESC, grievance_id DESC LIMIT %s OFFSET %s",
            [*params, int(limit), int(offset)],
        )
        return total, [self._row_to_dict(r) for r in rows]

    def list_grievances_with_location(
        self,
        allowed_departments: Optional[Sequence[str]] = None,
        include_resolved: bool = False,
        taluka: str = "",
        department_id: str = "",
        priority: str = "",
        limit: int = 300,
    ) -> List[Dict[str, Any]]:
        """Fetch grievances that have exact GPS/pin coordinates, scoped by department RBAC."""
        deny_all, dept_sql, dept_params = self._dept_scope_clause(allowed_departments)
        if deny_all:
            return []

        clauses: List[str] = ["location_lat IS NOT NULL", "location_lng IS NOT NULL"]
        params: List[Any] = []
        if dept_sql:
            clauses.append(dept_sql)
            params.extend(dept_params)
        if not include_resolved:
            clauses.append("status IN ('Submitted', 'In Progress')")
        if taluka:
            clauses.append("LOWER(broad_location_taluka) = LOWER(%s)")
            params.append(taluka)
        if department_id:
            clauses.append("department_id = %s")
            params.append(department_id)
        if priority:
            clauses.append("priority = %s")
            params.append(priority)

        where_sql = f"WHERE {' AND '.join(clauses)}"
        rows = self._fetchall(
            f"""
            SELECT grievance_id, complaint_text, category_id, category, subcategory,
                   department_id, broad_location_taluka, broad_location_locality,
                   submission_date, status, priority, sla_days, `sensitive`, identity_hiding,
                   human_review_required, location_lat, location_lng, location_accuracy_m,
                   location_label, location_captured_at, location_source
            FROM grievances {where_sql}
            ORDER BY
                FIELD(priority, 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW'),
                submission_date DESC,
                grievance_id DESC
            LIMIT %s
            """,
            [*params, int(limit)],
        )
        out: List[Dict[str, Any]] = []
        for r in rows:
            d = dict(r)
            d["sensitive"] = bool(d.get("sensitive"))
            d["identity_hiding"] = bool(d.get("identity_hiding"))
            d["human_review_required"] = bool(d.get("human_review_required"))
            dept = self.catalog.department_by_id.get(d["department_id"], {})
            d["department_name"] = dept.get("department_name", d["department_id"])
            d["has_exact_location"] = True
            out.append(d)
        return out

    def get_analytics_aggregates(self) -> Dict[str, Any]:
        """Compute overview counts via a single SQL aggregate query instead of loading all rows."""
        row = self._fetchone(
            """
            SELECT
                COUNT(*) AS total_grievances,
                SUM(CASE WHEN status IN ('Submitted', 'In Progress') THEN 1 ELSE 0 END) AS open_count,
                SUM(CASE WHEN `sensitive` = 1 THEN 1 ELSE 0 END) AS sensitive_count,
                SUM(CASE WHEN `sensitive` = 1 AND ai_auto_closed = 1 THEN 1 ELSE 0 END) AS sensitive_ai_auto_closed_count,
                SUM(CASE WHEN human_review_required = 1 THEN 1 ELSE 0 END) AS human_review_pending_count,
                SUM(CASE WHEN ai_auto_closed = 1 THEN 1 ELSE 0 END) AS ai_auto_closed_count
            FROM grievances
            """
        ) or {}
        total = int(row.get("total_grievances") or 0)
        open_cnt = int(row.get("open_count") or 0)
        return {
            "total_grievances": total,
            "open_count": open_cnt,
            "resolved_or_closed_count": total - open_cnt,
            "sensitive_count": int(row.get("sensitive_count") or 0),
            "sensitive_ai_auto_closed_count": int(row.get("sensitive_ai_auto_closed_count") or 0),
            "human_review_pending_count": int(row.get("human_review_pending_count") or 0),
            "ai_auto_closed_count": int(row.get("ai_auto_closed_count") or 0),
        }

    def get_grievance(self, grievance_id: str) -> Optional[Dict[str, Any]]:
        row = self._fetchone("SELECT * FROM grievances WHERE grievance_id = %s", (grievance_id,))
        return self._row_to_dict(row) if row else None

    def is_grievance_owned_by_citizen(self, grievance_id: str, citizen_id: str, citizen_email: str = "") -> bool:
        """Return True if the grievance belongs to the given citizen account."""
        row = self._fetchone(
            "SELECT citizen_user_id, citizen_email_hash FROM grievances WHERE grievance_id = %s",
            (grievance_id,),
        )
        if not row:
            return False
        if citizen_id and row.get("citizen_user_id") == citizen_id:
            return True
        email_hash = hash_citizen_email(citizen_email)
        return bool(email_hash and row.get("citizen_email_hash") == email_hash)

    def verify_tracking_token(self, grievance_id: str, token: str) -> Tuple[bool, bool]:
        """Return (has_token_configured, matches) for citizen receipt verification."""
        row = self._fetchone(
            "SELECT tracking_token_hash FROM grievances WHERE grievance_id = %s",
            (grievance_id,),
        )
        if not row:
            return False, False
        stored_hash = str(row.get("tracking_token_hash") or "").strip()
        if not stored_hash:
            return False, True
        provided = token.strip()
        if not provided:
            return True, False
        cand_hash = hashlib.sha256(provided.encode("utf-8")).hexdigest()
        return True, (cand_hash == stored_hash)

    def next_grievance_id(self) -> str:
        return self._next_atomic_id("grievances", "GRV")

    def next_seq_id(self, table: str, id_col: str, prefix: str) -> str:
        seq_key = (
            table
            if table in {
                "work_orders",
                "notifications",
                "citizen_notifications",
                "audit_logs",
                "grievances",
                "pii_access_requests",
                "grievance_attachments",
            }
            else f"{table}_{id_col}"
        )
        return self._next_atomic_id(seq_key, prefix)

    def insert_grievance(self, record: Dict[str, Any]) -> Dict[str, Any]:
        self._execute(
            """
            INSERT INTO grievances (
                grievance_id, complaint_text, original_text, detected_language,
                category_id, category, subcategory, department_id, assigned_officer,
                broad_location_taluka, broad_location_locality, submission_date,
                resolution_date, status, resolution_text, citizen_feedback,
                priority, sla_days, `sensitive`, identity_hiding, resolution_actor,
                ai_auto_closed, human_review_required, human_review_status,
                confidence, related_grievance_ids, pii_redacted_summary,
                citizen_name, citizen_mobile, citizen_email, hide_personal_details,
                tracking_token_hash, citizen_user_id, citizen_email_hash,
                location_lat, location_lng, location_accuracy_m,
                location_label, location_captured_at, location_source,
                data_origin, created_at
            ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            """,
            (
                record["grievance_id"],
                record["complaint_text"],
                record["original_text"],
                record["detected_language"],
                record["category_id"],
                record["category"],
                record["subcategory"],
                record["department_id"],
                record["assigned_officer"],
                record["broad_location_taluka"],
                record["broad_location_locality"],
                record["submission_date"],
                record.get("resolution_date", ""),
                record["status"],
                record.get("resolution_text", ""),
                record.get("citizen_feedback", "Not yet provided"),
                record["priority"],
                int(record["sla_days"]),
                1 if record["sensitive"] else 0,
                1 if record["identity_hiding"] else 0,
                record.get("resolution_actor", "NOT_RESOLVED"),
                1 if record.get("ai_auto_closed", False) else 0,
                1 if record.get("human_review_required", False) else 0,
                record.get("human_review_status", "NOT_REQUIRED"),
                float(record.get("confidence", 0.9)),
                json.dumps(record.get("related_grievance_ids", [])),
                record.get("pii_redacted_summary", record["complaint_text"]),
                record.get("citizen_name", ""),
                record.get("citizen_mobile", ""),
                record.get("citizen_email", ""),
                1 if record.get("hide_personal_details", False) else 0,
                record.get("tracking_token_hash", ""),
                record.get("citizen_user_id", ""),
                record.get("citizen_email_hash", "") or hash_citizen_email(record.get("citizen_email", "")),
                record.get("location_lat"),
                record.get("location_lng"),
                record.get("location_accuracy_m"),
                record.get("location_label", ""),
                record.get("location_captured_at", ""),
                record.get("location_source", ""),
                record.get("data_origin", "LIVE_DEMO_SUBMISSION"),
                record.get("created_at", datetime.now(timezone.utc).isoformat()),
            ),
        )
        self.bump_index_version()
        return self.get_grievance(record["grievance_id"])  # type: ignore

    def update_grievance_fields(self, grievance_id: str, updates: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        if not updates:
            return self.get_grievance(grievance_id)
        unknown = set(updates.keys()) - ALLOWED_GRIEVANCE_UPDATE_COLUMNS
        if unknown:
            raise ValueError(f"Disallowed grievance update column(s): {sorted(unknown)}")
        mapped: Dict[str, Any] = {}
        for k, v in updates.items():
            if k in {"sensitive", "identity_hiding", "ai_auto_closed", "human_review_required", "hide_personal_details"}:
                mapped[k] = 1 if v else 0
            elif k == "related_grievance_ids":
                mapped[k] = json.dumps(v)
            else:
                mapped[k] = v
        set_clause = ", ".join(f"`{k}` = %s" for k in mapped.keys())
        params = list(mapped.values()) + [grievance_id]
        self._execute(f"UPDATE grievances SET {set_clause} WHERE grievance_id = %s", params)
        self.bump_index_version()
        return self.get_grievance(grievance_id)

    def create_work_order(self, wo: Dict[str, Any]) -> Dict[str, Any]:
        wo_id = wo.get("work_order_id") or self.next_seq_id("work_orders", "work_order_id", "WO")
        created_at = datetime.now(timezone.utc).isoformat()
        self._execute(
            """
            INSERT INTO work_orders (
                work_order_id, grievance_id, department_id, department_name,
                assignee, priority, summary, status, created_by, created_at
            ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            """,
            (
                wo_id,
                wo["grievance_id"],
                wo["department_id"],
                wo["department_name"],
                wo["assignee"],
                wo["priority"],
                wo["summary"],
                wo.get("status", "DISPATCHED_MOCK"),
                wo.get("created_by", "AGENTIC_ROUTER"),
                created_at,
            ),
        )
        return {**wo, "work_order_id": wo_id, "created_at": created_at}

    def list_work_orders(
        self,
        grievance_id: Optional[str] = None,
        allowed_departments: Optional[Sequence[str]] = None,
    ) -> List[Dict[str, Any]]:
        deny_all, dept_sql, dept_params = self._dept_scope_clause(allowed_departments)
        if deny_all:
            return []
        clauses: List[str] = []
        params: List[Any] = []
        if grievance_id:
            clauses.append("grievance_id = %s")
            params.append(grievance_id)
        if dept_sql:
            clauses.append(dept_sql)
            params.extend(dept_params)
        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        return self._fetchall(f"SELECT * FROM work_orders {where_sql} ORDER BY created_at DESC", params)

    def get_work_order(self, work_order_id: str) -> Optional[Dict[str, Any]]:
        return self._fetchone("SELECT * FROM work_orders WHERE work_order_id = %s", (work_order_id,))

    def update_work_order_status(self, work_order_id: str, new_status: str) -> Optional[Dict[str, Any]]:
        self._execute(
            "UPDATE work_orders SET status = %s WHERE work_order_id = %s",
            (new_status, work_order_id),
        )
        return self.get_work_order(work_order_id)

    def has_sla_notification_today(self, grievance_id: str, date_prefix: str) -> bool:
        row = self._fetchone(
            """
            SELECT notification_id FROM notifications
            WHERE grievance_id = %s AND channel LIKE %s AND created_at LIKE %s
            LIMIT 1
            """,
            (grievance_id, "%Proactive SLA%", f"{date_prefix}%"),
        )
        return row is not None

    def log_notification(self, notif: Dict[str, Any]) -> Dict[str, Any]:
        notif_id = notif.get("notification_id") or self.next_seq_id("notifications", "notification_id", "NTF")
        created_at = datetime.now(timezone.utc).isoformat()
        self._execute(
            """
            INSERT INTO notifications (
                notification_id, grievance_id, department_id, channel,
                mock_webhook_id, mock_email, payload_json, is_simulated, created_at
            ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
            """,
            (
                notif_id,
                notif["grievance_id"],
                notif["department_id"],
                notif["channel"],
                notif["mock_webhook_id"],
                notif["mock_email"],
                json.dumps(notif["payload"]),
                1,
                created_at,
            ),
        )
        return {**notif, "notification_id": notif_id, "is_simulated": True, "created_at": created_at}

    def list_notifications(
        self,
        limit: int = 100,
        allowed_departments: Optional[Sequence[str]] = None,
    ) -> List[Dict[str, Any]]:
        deny_all, dept_sql, dept_params = self._dept_scope_clause(allowed_departments)
        if deny_all:
            return []
        where_sql = f"WHERE {dept_sql}" if dept_sql else ""
        rows = self._fetchall(
            f"SELECT * FROM notifications {where_sql} ORDER BY created_at DESC LIMIT %s",
            [*dept_params, int(limit)],
        )
        out = []
        for r in rows:
            d = dict(r)
            d["is_simulated"] = bool(d["is_simulated"])
            try:
                d["payload"] = json.loads(d.pop("payload_json"))
            except json.JSONDecodeError:
                d["payload"] = {}
            out.append(d)
        return out

    @staticmethod
    def _compute_audit_hash(
        audit_id: str,
        timestamp: str,
        actor: str,
        tool_action: str,
        affected_record: str,
        policy_rule: str,
        summary: str,
        prev_hash: str,
    ) -> str:
        payload = f"{audit_id}|{timestamp}|{actor}|{tool_action}|{affected_record}|{policy_rule}|{summary}|{prev_hash}"
        return hashlib.sha256(payload.encode("utf-8")).hexdigest()

    def append_audit_log(
        self,
        actor: str,
        model_or_agent: str,
        confidence: Optional[float],
        tool_action: str,
        affected_record: str,
        policy_rule: str,
        summary: str,
        trace_id: str = "",
    ) -> Dict[str, Any]:
        ts = datetime.now(timezone.utc).isoformat()
        with self.transaction() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT entry_hash FROM audit_logs ORDER BY audit_id DESC LIMIT 1 FOR UPDATE")
                tail = cur.fetchone()
                prev_hash = (tail.get("entry_hash") or "GENESIS") if tail else "GENESIS"
            audit_id = self.next_seq_id("audit_logs", "audit_id", "AUD")
            entry_hash = self._compute_audit_hash(
                audit_id, ts, actor, tool_action, affected_record, policy_rule, summary, prev_hash
            )
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO audit_logs (
                        audit_id, timestamp, actor, model_or_agent, confidence,
                        tool_action, affected_record, policy_rule, summary, trace_id,
                        prev_hash, entry_hash
                    ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                    """,
                    (
                        audit_id,
                        ts,
                        actor,
                        model_or_agent,
                        confidence,
                        tool_action,
                        affected_record,
                        policy_rule,
                        summary,
                        trace_id,
                        prev_hash,
                        entry_hash,
                    ),
                )
        return {
            "audit_id": audit_id,
            "timestamp": ts,
            "actor": actor,
            "model_or_agent": model_or_agent,
            "confidence": confidence,
            "tool_action": tool_action,
            "affected_record": affected_record,
            "policy_rule": policy_rule,
            "summary": summary,
            "trace_id": trace_id,
            "prev_hash": prev_hash,
            "entry_hash": entry_hash,
        }

    def verify_audit_chain(self) -> Dict[str, Any]:
        """Verify SHA-256 hash chain integrity across all audit_logs entries."""
        rows = self._fetchall("SELECT * FROM audit_logs ORDER BY audit_id ASC")
        tampered: List[str] = []
        verified = 0
        legacy = 0
        expected_prev = "GENESIS"
        for row in rows:
            if not row.get("entry_hash"):
                legacy += 1
                expected_prev = "GENESIS"
                continue
            if row.get("prev_hash") != expected_prev:
                tampered.append(row["audit_id"])
            else:
                calc = self._compute_audit_hash(
                    row["audit_id"],
                    row["timestamp"],
                    row["actor"],
                    row["tool_action"],
                    row["affected_record"],
                    row["policy_rule"],
                    row["summary"],
                    row["prev_hash"],
                )
                if calc != row["entry_hash"]:
                    tampered.append(row["audit_id"])
                else:
                    verified += 1
            expected_prev = row["entry_hash"]
        return {
            "valid": len(tampered) == 0,
            "total_entries": len(rows),
            "verified_entries": verified,
            "legacy_unhashed": legacy,
            "tampered_audit_ids": tampered,
        }

    def list_audit_logs(self, limit: int = 150) -> List[Dict[str, Any]]:
        return self._fetchall("SELECT * FROM audit_logs ORDER BY audit_id DESC LIMIT %s", (int(limit),))

    def save_trace(
        self,
        trace_id: str,
        grievance_id: str,
        input_text: str,
        detected_language: str,
        steps: List[Dict[str, Any]],
        total_latency_ms: int,
    ) -> Dict[str, Any]:
        created_at = datetime.now(timezone.utc).isoformat()
        cols = (
            "trace_id", "grievance_id", "input_text", "detected_language",
            "steps_json", "total_latency_ms", "created_at",
        )
        self._execute(
            self._upsert_sql("agent_traces", cols),
            (
                trace_id,
                grievance_id,
                input_text,
                detected_language,
                json.dumps(steps),
                int(total_latency_ms),
                created_at,
            ),
        )
        return {
            "trace_id": trace_id,
            "grievance_id": grievance_id,
            "input_text": input_text,
            "detected_language": detected_language,
            "steps": steps,
            "total_latency_ms": total_latency_ms,
            "created_at": created_at,
        }

    def list_traces(self, limit: int = 40) -> List[Dict[str, Any]]:
        rows = self._fetchall("SELECT * FROM agent_traces ORDER BY created_at DESC LIMIT %s", (int(limit),))
        out = []
        for r in rows:
            d = dict(r)
            try:
                d["steps"] = json.loads(d.pop("steps_json"))
            except json.JSONDecodeError:
                d["steps"] = []
            out.append(d)
        return out

    def load_vector_records(self) -> Dict[str, Dict[str, Any]]:
        """Load persisted dense vector embeddings keyed by grievance_id."""
        rows = self._fetchall("SELECT * FROM grievance_vectors")
        out: Dict[str, Dict[str, Any]] = {}
        for r in rows:
            try:
                concepts = json.loads(r.get("top_concepts_json") or "[]")
            except json.JSONDecodeError:
                concepts = []
            out[r["grievance_id"]] = {
                "grievance_id": r["grievance_id"],
                "model_name": r["model_name"],
                "dimensions": int(r["dimensions"]),
                "content_hash": r["content_hash"],
                "vector_blob": bytes(r["vector_blob"]),
                "top_concepts": concepts,
                "data_origin": r["data_origin"],
                "indexed_at": r["indexed_at"],
            }
        return out

    def upsert_vector_records(self, records: List[tuple]) -> None:
        """Batch-upsert dense embedding vectors into SQL vector store."""
        if not records:
            return
        cols = (
            "grievance_id", "model_name", "dimensions", "content_hash",
            "vector_blob", "top_concepts_json", "vector_preview_json", "data_origin", "indexed_at",
        )
        self._executemany(self._upsert_sql("grievance_vectors", cols), records)

    def get_vector_store_stats(self) -> Dict[str, Any]:
        """Return summary statistics of the persisted SQL vector store."""
        total = int((self._fetchone("SELECT COUNT(*) AS cnt FROM grievance_vectors") or {}).get("cnt", 0))
        history_count = int(
            (
                self._fetchone(
                    "SELECT COUNT(*) AS cnt FROM grievance_vectors WHERE data_origin = 'SYNTHETIC_DEMO'"
                )
                or {}
            ).get("cnt", 0)
        )
        sample = self._fetchone(
            "SELECT model_name, dimensions, MAX(indexed_at) AS last_indexed FROM grievance_vectors GROUP BY model_name, dimensions LIMIT 1"
        )
        return {
            "total_vectors": total,
            "mock_history_vectors": history_count,
            "live_submission_vectors": total - history_count,
            "model_name": sample["model_name"] if sample and sample.get("model_name") else "JanSetu-DenseSemantic-192D",
            "dimensions": int(sample["dimensions"]) if sample and sample.get("dimensions") else 192,
            "last_indexed_at": sample["last_indexed"] if sample else None,
        }

    def get_db_info(self) -> Dict[str, Any]:
        """Return active MySQL/XAMPP storage metadata for observability & inspection."""
        return {
            "backend": "mysql",
            "driver": "PyMySQL",
            "host": self.mysql_host,
            "port": self.mysql_port,
            "database": self.mysql_database,
        }

    def get_table_schema_stats(self) -> Dict[str, Any]:
        """Return row counts and columns for all MySQL tables."""
        tables_info: List[Dict[str, Any]] = []
        for table in ALL_TABLES:
            cnt_row = self._fetchone(f"SELECT COUNT(*) AS cnt FROM {table}")
            row_count = int((cnt_row or {}).get("cnt", 0))
            col_rows = self._fetchall(
                """
                SELECT COLUMN_NAME AS name, COLUMN_TYPE AS col_type, COLUMN_KEY AS col_key
                FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = %s AND TABLE_NAME = %s
                ORDER BY ORDINAL_POSITION
                """,
                (self.mysql_database, table),
            )
            columns = [
                {
                    "name": c["name"],
                    "type": c["col_type"],
                    "key": c["col_key"] or "",
                }
                for c in col_rows
            ]
            tables_info.append(
                {
                    "table_name": table,
                    "row_count": row_count,
                    "column_count": len(columns),
                    "columns": columns,
                }
            )
        return {
            **self.get_db_info(),
            "table_count": len(tables_info),
            "tables": tables_info,
        }

    def revoke_token(self, jti: str, expires_at: int) -> None:
        """Persist a revoked JWT ID until its natural expiration."""
        if not jti:
            return
        now_iso = datetime.now(timezone.utc).isoformat()
        self._execute(
            """
            INSERT INTO revoked_tokens (jti, expires_at, revoked_at)
            VALUES (%s, %s, %s)
            ON DUPLICATE KEY UPDATE expires_at = GREATEST(expires_at, VALUES(expires_at))
            """,
            (jti, int(expires_at), now_iso),
        )

    def is_token_revoked(self, jti: str) -> bool:
        """Check if a JWT ID has been explicitly revoked."""
        if not jti:
            return False
        row = self._fetchone("SELECT jti FROM revoked_tokens WHERE jti = %s LIMIT 1", (jti,))
        return row is not None

    def purge_expired_revocations(self, now_ts: int) -> None:
        """Remove expired JTI entries to keep revoked_tokens compact."""
        self._execute("DELETE FROM revoked_tokens WHERE expires_at <= %s", (int(now_ts),))

    def store_pii_vault(
        self,
        grievance_id: str,
        encrypted_original_text: str,
        pii_detected: Sequence[str],
    ) -> None:
        """Persist encrypted raw original text in the isolated PII vault."""
        now_iso = datetime.now(timezone.utc).isoformat()
        cols = ("grievance_id", "encrypted_original_text", "pii_detected_json", "created_at")
        self._execute(
            self._upsert_sql("grievance_pii_vault", cols),
            (grievance_id, encrypted_original_text, json.dumps(list(pii_detected)), now_iso),
        )

    def get_pii_vault(self, grievance_id: str) -> Optional[Dict[str, Any]]:
        row = self._fetchone(
            "SELECT * FROM grievance_pii_vault WHERE grievance_id = %s",
            (grievance_id,),
        )
        if not row:
            return None
        d = dict(row)
        try:
            d["pii_detected"] = json.loads(d.pop("pii_detected_json") or "[]")
        except json.JSONDecodeError:
            d["pii_detected"] = []
        return d

    def create_pii_access_request(
        self,
        grievance_id: str,
        requester_actor: str,
        requester_role: str,
        department_id: str,
        reason: str,
    ) -> Dict[str, Any]:
        """Create a pending request for Admin approval to reveal unmasked original text."""
        request_id = self.next_seq_id("pii_access_requests", "request_id", "REQ")
        now_iso = datetime.now(timezone.utc).isoformat()
        self._execute(
            """
            INSERT INTO pii_access_requests (
                request_id, grievance_id, requester_actor, requester_role, department_id,
                reason, status, reviewed_by, admin_note, requested_at, reviewed_at
            ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            """,
            (
                request_id,
                grievance_id,
                requester_actor,
                requester_role,
                department_id,
                reason,
                "PENDING",
                "",
                "",
                now_iso,
                "",
            ),
        )
        return self.get_pii_access_request(request_id)  # type: ignore

    def get_pii_access_request(self, request_id: str) -> Optional[Dict[str, Any]]:
        return self._fetchone("SELECT * FROM pii_access_requests WHERE request_id = %s", (request_id,))

    def get_latest_pii_request_for_actor(
        self, grievance_id: str, requester_actor: str
    ) -> Optional[Dict[str, Any]]:
        return self._fetchone(
            """
            SELECT * FROM pii_access_requests
            WHERE grievance_id = %s AND requester_actor = %s
            ORDER BY requested_at DESC, request_id DESC
            LIMIT 1
            """,
            (grievance_id, requester_actor),
        )

    def has_approved_pii_access(self, grievance_id: str, requester_actor: str) -> bool:
        row = self._fetchone(
            """
            SELECT request_id FROM pii_access_requests
            WHERE grievance_id = %s AND requester_actor = %s AND status = 'APPROVED'
            LIMIT 1
            """,
            (grievance_id, requester_actor),
        )
        return row is not None

    def list_pii_access_requests(
        self, status_filter: str = "", limit: int = 100
    ) -> List[Dict[str, Any]]:
        if status_filter:
            return self._fetchall(
                "SELECT * FROM pii_access_requests WHERE status = %s ORDER BY requested_at DESC, request_id DESC LIMIT %s",
                (status_filter, int(limit)),
            )
        return self._fetchall(
            "SELECT * FROM pii_access_requests ORDER BY requested_at DESC, request_id DESC LIMIT %s",
            (int(limit),),
        )

    def review_pii_access_request(
        self,
        request_id: str,
        decision: str,
        reviewed_by: str,
        admin_note: str = "",
    ) -> Optional[Dict[str, Any]]:
        now_iso = datetime.now(timezone.utc).isoformat()
        self._execute(
            """
            UPDATE pii_access_requests
            SET status = %s, reviewed_by = %s, admin_note = %s, reviewed_at = %s
            WHERE request_id = %s
            """,
            (decision, reviewed_by, admin_note, now_iso, request_id),
        )
        return self.get_pii_access_request(request_id)

    def get_index_version(self) -> int:
        """Read global grievance index version for multi-worker cache synchronization."""
        row = self._fetchone("SELECT next_val FROM id_sequences WHERE seq_name = 'index_version'")
        return int(row["next_val"]) if row else 1

    def bump_index_version(self) -> None:
        """Atomically increment global grievance index version inside/outside active transaction."""
        self._execute(
            "INSERT INTO id_sequences (seq_name, next_val) VALUES ('index_version', 2) "
            "ON DUPLICATE KEY UPDATE next_val = next_val + 1"
        )

    def count_and_record_rate_hit(
        self, rate_key: str, window_seconds: int, max_attempts: int, now_ts: float, record: bool = True
    ) -> Optional[int]:
        """Shared MySQL sliding-window rate check (multi-worker safe)."""
        cutoff = now_ts - window_seconds
        with self.transaction() as conn:
            with conn.cursor() as cur:
                # Global bounded purge prevents unbounded table growth under IP rotation
                cur.execute(
                    "DELETE FROM rate_limit_hits WHERE hit_ts <= %s LIMIT 500",
                    (now_ts - max(window_seconds, 3600),),
                )
                cur.execute(
                    "DELETE FROM rate_limit_hits WHERE rate_key = %s AND hit_ts <= %s",
                    (rate_key, cutoff),
                )
                cur.execute(
                    "SELECT COUNT(*) AS cnt, MIN(hit_ts) AS oldest FROM rate_limit_hits WHERE rate_key = %s FOR UPDATE",
                    (rate_key,),
                )
                row = cur.fetchone() or {}
                cnt = int(row.get("cnt") or 0)
                if cnt >= max_attempts:
                    oldest = float(row.get("oldest") or now_ts)
                    return max(1, int(window_seconds - (now_ts - oldest)))
                if record:
                    cur.execute(
                        "INSERT INTO rate_limit_hits (rate_key, hit_ts) VALUES (%s, %s)",
                        (rate_key, now_ts),
                    )
        return None

    def clear_rate_hits(self, rate_key: str) -> None:
        self._execute("DELETE FROM rate_limit_hits WHERE rate_key = %s", (rate_key,))

    def seed_default_users(self, env_users: Dict[str, Dict[str, Any]]) -> None:
        """Idempotently seed default env users into MySQL users table without overwriting edits."""
        now_iso = datetime.now(timezone.utc).isoformat()
        for uname, u in env_users.items():
            self._execute(
                """
                INSERT IGNORE INTO users (
                    username, password_hash, role, actor, departments_json,
                    is_active, token_version, created_at, updated_at
                ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
                """,
                (
                    uname,
                    str(u["password_hash"]),
                    str(u["role"]),
                    str(u["actor"]),
                    json.dumps(list(u["departments"])),
                    1,
                    1,
                    now_iso,
                    now_iso,
                ),
            )

    def get_user_record(self, username: str) -> Optional[Dict[str, Any]]:
        row = self._fetchone("SELECT * FROM users WHERE username = %s", (username,))
        if not row:
            return None
        d = dict(row)
        d["is_active"] = bool(d["is_active"])
        d["token_version"] = int(d.get("token_version", 1))
        try:
            d["departments"] = tuple(json.loads(d.pop("departments_json") or "[]"))
        except json.JSONDecodeError:
            d["departments"] = ()
        return d

    def list_users(self) -> List[Dict[str, Any]]:
        rows = self._fetchall(
            "SELECT username, role, actor, departments_json, is_active, token_version, created_at, updated_at "
            "FROM users ORDER BY role ASC, username ASC"
        )
        out: List[Dict[str, Any]] = []
        for r in rows:
            d = dict(r)
            d["is_active"] = bool(d["is_active"])
            d["token_version"] = int(d.get("token_version", 1))
            try:
                d["departments"] = json.loads(d.pop("departments_json") or "[]")
            except json.JSONDecodeError:
                d["departments"] = []
            out.append(d)
        return out

    def create_or_update_user(
        self,
        username: str,
        password_hash: str,
        role: str,
        departments: Sequence[str],
        is_active: bool = True,
    ) -> Dict[str, Any]:
        now_iso = datetime.now(timezone.utc).isoformat()
        actor = f"{'ADMIN' if role == 'ADMIN' else 'OFFICER'}:{username}"
        self._execute(
            """
            INSERT INTO users (
                username, password_hash, role, actor, departments_json,
                is_active, token_version, created_at, updated_at
            ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
            ON DUPLICATE KEY UPDATE
                password_hash = VALUES(password_hash),
                role = VALUES(role),
                actor = VALUES(actor),
                departments_json = VALUES(departments_json),
                is_active = VALUES(is_active),
                token_version = token_version + 1,
                updated_at = VALUES(updated_at)
            """,
            (
                username,
                password_hash,
                role,
                actor,
                json.dumps(list(departments)),
                1 if is_active else 0,
                1,
                now_iso,
                now_iso,
            ),
        )
        rec = self.get_user_record(username) or {}
        rec.pop("password_hash", None)
        return rec

    def update_user_fields(
        self,
        username: str,
        is_active: Optional[bool] = None,
        departments: Optional[Sequence[str]] = None,
        password_hash: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        updates: List[str] = ["updated_at = %s", "token_version = token_version + 1"]
        params: List[Any] = [datetime.now(timezone.utc).isoformat()]
        if is_active is not None:
            updates.append("is_active = %s")
            params.append(1 if is_active else 0)
        if departments is not None:
            updates.append("departments_json = %s")
            params.append(json.dumps(list(departments)))
        if password_hash is not None:
            updates.append("password_hash = %s")
            params.append(password_hash)
        params.append(username)
        self._execute(f"UPDATE users SET {', '.join(updates)} WHERE username = %s", params)
        rec = self.get_user_record(username)
        if rec:
            rec.pop("password_hash", None)
        return rec

    def create_citizen_notification(self, notif: Dict[str, Any]) -> Dict[str, Any]:
        notif_id = notif.get("notification_id") or self.next_seq_id(
            "citizen_notifications", "notification_id", "CNT"
        )
        created_at = datetime.now(timezone.utc).isoformat()
        self._execute(
            """
            INSERT INTO citizen_notifications (
                notification_id, grievance_id, event_type, channel,
                recipient_email, recipient_mobile, subject, message,
                delivery_status, is_simulated, created_at
            ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            """,
            (
                notif_id,
                notif["grievance_id"],
                notif["event_type"],
                notif["channel"],
                notif.get("recipient_email", ""),
                notif.get("recipient_mobile", ""),
                notif["subject"],
                notif["message"],
                notif["delivery_status"],
                1 if notif.get("is_simulated", True) else 0,
                created_at,
            ),
        )
        return {
            **notif,
            "notification_id": notif_id,
            "is_simulated": bool(notif.get("is_simulated", True)),
            "created_at": created_at,
        }

    def update_citizen_notification_status(
        self, notification_id: str, delivery_status: str, is_simulated: bool
    ) -> None:
        self._execute(
            "UPDATE citizen_notifications SET delivery_status = %s, is_simulated = %s WHERE notification_id = %s",
            (delivery_status, 1 if is_simulated else 0, notification_id),
        )

    def list_citizen_notifications(
        self,
        grievance_id: Optional[str] = None,
        allowed_departments: Optional[Sequence[str]] = None,
        limit: int = 100,
    ) -> List[Dict[str, Any]]:
        deny_all, dept_sql, dept_params = self._dept_scope_clause(allowed_departments)
        if deny_all:
            return []
        clauses: List[str] = []
        params: List[Any] = []
        if grievance_id:
            clauses.append("cn.grievance_id = %s")
            params.append(grievance_id)
        if dept_sql:
            clauses.append(dept_sql.replace("department_id", "g.department_id"))
            params.extend(dept_params)
        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        rows = self._fetchall(
            f"""
            SELECT cn.*, g.department_id, g.sensitive, g.identity_hiding
            FROM citizen_notifications cn
            JOIN grievances g ON cn.grievance_id = g.grievance_id
            {where_sql}
            ORDER BY cn.created_at DESC, cn.notification_id DESC
            LIMIT %s
            """,
            [*params, int(limit)],
        )
        out: List[Dict[str, Any]] = []
        for r in rows:
            d = dict(r)
            d["is_simulated"] = bool(d["is_simulated"])
            d["sensitive"] = bool(d.get("sensitive"))
            d["identity_hiding"] = bool(d.get("identity_hiding"))
            out.append(d)
        return out

    def save_citizen_otp(
        self,
        email: str,
        otp_hash: str,
        pending_name: str,
        pending_mobile: str,
        expires_at: int,
        pending_password_hash: str = "",
    ) -> None:
        now_iso = datetime.now(timezone.utc).isoformat()
        self._execute(
            """
            INSERT INTO citizen_otps (
                email, otp_hash, pending_name, pending_mobile, pending_password_hash, attempts, expires_at, created_at
            ) VALUES (%s,%s,%s,%s,%s,0,%s,%s)
            ON DUPLICATE KEY UPDATE
                otp_hash = VALUES(otp_hash),
                pending_name = VALUES(pending_name),
                pending_mobile = VALUES(pending_mobile),
                pending_password_hash = VALUES(pending_password_hash),
                attempts = 0,
                expires_at = VALUES(expires_at),
                created_at = VALUES(created_at)
            """,
            (email, otp_hash, pending_name, pending_mobile, pending_password_hash, int(expires_at), now_iso),
        )

    def get_citizen_otp(self, email: str) -> Optional[Dict[str, Any]]:
        return self._fetchone("SELECT * FROM citizen_otps WHERE email = %s", (email,))

    def increment_citizen_otp_attempts(self, email: str) -> None:
        self._execute("UPDATE citizen_otps SET attempts = attempts + 1 WHERE email = %s", (email,))

    def delete_citizen_otp(self, email: str) -> None:
        self._execute("DELETE FROM citizen_otps WHERE email = %s", (email,))

    def get_citizen_by_email(self, email: str) -> Optional[Dict[str, Any]]:
        row = self._fetchone("SELECT * FROM citizen_users WHERE email = %s", (email,))
        if row:
            row["email_verified"] = bool(row.get("email_verified"))
        return row

    def get_citizen_by_id(self, citizen_id: str) -> Optional[Dict[str, Any]]:
        row = self._fetchone("SELECT * FROM citizen_users WHERE citizen_id = %s", (citizen_id,))
        if row:
            row["email_verified"] = bool(row.get("email_verified"))
        return row

    def upsert_citizen_user(self, name: str, mobile: str, email: str) -> Dict[str, Any]:
        now_iso = datetime.now(timezone.utc).isoformat()
        existing = self.get_citizen_by_email(email)
        if existing:
            citizen_id = existing["citizen_id"]
            final_name = name.strip() or existing["name"]
            final_mobile = mobile.strip() if mobile.strip() else existing.get("mobile", "")
            self._execute(
                """
                UPDATE citizen_users
                SET name = %s, mobile = %s, email_verified = 1, last_login_at = %s, updated_at = %s
                WHERE citizen_id = %s
                """,
                (final_name, final_mobile, now_iso, now_iso, citizen_id),
            )
        else:
            citizen_id = self._next_atomic_id("citizen_users", "CIT")
            self._execute(
                """
                INSERT INTO citizen_users (
                    citizen_id, name, mobile, email, password_hash, email_verified, last_login_at, created_at, updated_at
                ) VALUES (%s,%s,%s,%s,'',1,%s,%s,%s)
                """,
                (citizen_id, name.strip(), mobile.strip(), email, now_iso, now_iso, now_iso),
            )
        return self.get_citizen_by_id(citizen_id) or {}

    def register_citizen_with_password(
        self, name: str, mobile: str, email: str, password_hash: str
    ) -> Tuple[Optional[Dict[str, Any]], bool]:
        """Create a citizen account with password, or return (None, True) if already registered with a password."""
        now_iso = datetime.now(timezone.utc).isoformat()
        existing = self.get_citizen_by_email(email)
        if existing:
            if str(existing.get("password_hash") or "").strip():
                return None, True
            citizen_id = existing["citizen_id"]
            final_name = name.strip() or existing["name"]
            final_mobile = mobile.strip() if mobile.strip() else existing.get("mobile", "")
            self._execute(
                """
                UPDATE citizen_users
                SET name = %s, mobile = %s, password_hash = %s, last_login_at = %s, updated_at = %s
                WHERE citizen_id = %s
                """,
                (final_name, final_mobile, password_hash, now_iso, now_iso, citizen_id),
            )
            return self.get_citizen_by_id(citizen_id) or {}, False

        citizen_id = self._next_atomic_id("citizen_users", "CIT")
        self._execute(
            """
            INSERT INTO citizen_users (
                citizen_id, name, mobile, email, password_hash, email_verified, last_login_at, created_at, updated_at
            ) VALUES (%s,%s,%s,%s,%s,1,%s,%s,%s)
            """,
            (citizen_id, name.strip(), mobile.strip(), email, password_hash, now_iso, now_iso, now_iso),
        )
        return self.get_citizen_by_id(citizen_id) or {}, False

    def touch_citizen_login(self, citizen_id: str) -> None:
        now_iso = datetime.now(timezone.utc).isoformat()
        self._execute(
            "UPDATE citizen_users SET last_login_at = %s, updated_at = %s WHERE citizen_id = %s",
            (now_iso, now_iso, citizen_id),
        )

    def update_citizen_profile(
        self,
        citizen_id: str,
        name: Optional[str] = None,
        mobile: Optional[str] = None,
        password_hash: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        updates: List[str] = ["updated_at = %s"]
        params: List[Any] = [datetime.now(timezone.utc).isoformat()]
        if name is not None and name.strip():
            updates.append("name = %s")
            params.append(name.strip())
        if mobile is not None:
            updates.append("mobile = %s")
            params.append(mobile.strip())
        if password_hash is not None and password_hash.strip():
            updates.append("password_hash = %s")
            params.append(password_hash.strip())
        params.append(citizen_id)
        self._execute(
            f"UPDATE citizen_users SET {', '.join(updates)} WHERE citizen_id = %s",
            params,
        )
        return self.get_citizen_by_id(citizen_id)

    def list_grievances_by_citizen_email(
        self, email: str, limit: int = 50, citizen_id: str = ""
    ) -> List[Dict[str, Any]]:
        clean_email = (email or "").strip()
        clean_cid = (citizen_id or "").strip()
        email_hash = hash_citizen_email(clean_email)
        clauses: List[str] = []
        params: List[Any] = []
        if clean_cid:
            clauses.append("citizen_user_id = %s")
            params.append(clean_cid)
        if email_hash:
            clauses.append("citizen_email_hash = %s")
            params.append(email_hash)
        if clean_email:
            clauses.append("LOWER(citizen_email) = LOWER(%s)")
            params.append(clean_email)
        if not clauses:
            return []
        where_sql = " OR ".join(clauses)
        params.append(int(limit))
        rows = self._fetchall(
            f"""
            SELECT * FROM grievances
            WHERE {where_sql}
            ORDER BY submission_date DESC, grievance_id DESC
            LIMIT %s
            """,
            tuple(params),
        )
        return [self._row_to_dict(r) for r in rows]

    def count_attachments_by_grievance_ids(self, grievance_ids: Sequence[str]) -> Dict[str, int]:
        """Return {grievance_id: count} for a batch of grievance IDs."""
        clean_ids = [gid for gid in grievance_ids if gid]
        if not clean_ids:
            return {}
        placeholders = ", ".join(["%s"] * len(clean_ids))
        rows = self._fetchall(
            f"""
            SELECT grievance_id, COUNT(*) AS cnt
            FROM grievance_attachments
            WHERE grievance_id IN ({placeholders})
            GROUP BY grievance_id
            """,
            tuple(clean_ids),
        )
        return {str(r["grievance_id"]): int(r["cnt"] or 0) for r in rows}

    def list_attachments_meta(self, grievance_id: str) -> List[Dict[str, Any]]:
        """List attachment metadata (excluding image_blob) for a grievance."""
        return self._fetchall(
            """
            SELECT attachment_id, grievance_id, file_name, mime_type, file_size,
                   capture_source, sha256_hash, created_at
            FROM grievance_attachments
            WHERE grievance_id = %s
            ORDER BY created_at ASC, attachment_id ASC
            """,
            (grievance_id,),
        )

    def create_attachment(
        self,
        grievance_id: str,
        file_name: str,
        mime_type: str,
        image_bytes: bytes,
        capture_source: str,
        sha256_hash: str,
    ) -> Dict[str, Any]:
        """Persist a validated, EXIF-stripped evidence image in MySQL LONGBLOB."""
        att_id = self.next_seq_id("grievance_attachments", "attachment_id", "ATT")
        created_at = datetime.now(timezone.utc).isoformat()
        self._execute(
            """
            INSERT INTO grievance_attachments (
                attachment_id, grievance_id, file_name, mime_type, file_size,
                capture_source, sha256_hash, image_blob, created_at
            ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)
            """,
            (
                att_id,
                grievance_id,
                file_name,
                mime_type,
                len(image_bytes),
                capture_source,
                sha256_hash,
                image_bytes,
                created_at,
            ),
        )
        return {
            "attachment_id": att_id,
            "grievance_id": grievance_id,
            "file_name": file_name,
            "mime_type": mime_type,
            "file_size": len(image_bytes),
            "capture_source": capture_source,
            "sha256_hash": sha256_hash,
            "created_at": created_at,
        }

    def get_attachment(self, grievance_id: str, attachment_id: str) -> Optional[Dict[str, Any]]:
        """Fetch attachment metadata and binary image_blob."""
        row = self._fetchone(
            """
            SELECT attachment_id, grievance_id, file_name, mime_type, file_size,
                   capture_source, sha256_hash, image_blob, created_at
            FROM grievance_attachments
            WHERE grievance_id = %s AND attachment_id = %s
            """,
            (grievance_id, attachment_id),
        )
        if not row:
            return None
        d = dict(row)
        d["image_blob"] = bytes(d["image_blob"])
        return d
