"""Server-Side Authentication, Signed JWT Tokens, and Role-Based Access Control."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import os
import secrets
import tempfile
import threading
import time
from collections import OrderedDict, deque
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Deque, Dict, Optional, Set, Tuple

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

logger = logging.getLogger("jansetu.auth")

_EPHEMERAL_DEV_SECRET = secrets.token_urlsafe(32)
_DEV_KEY_FILE = Path(tempfile.gettempdir()) / "jansetu_dev_keys.json"
_PBKDF2_ITERATIONS = 200_000
_DEFAULT_TOKEN_TTL_SECONDS = 1800  # 30 minutes
_DEFAULT_REFRESH_TTL_SECONDS = 86400  # 24 hours
_ROOT_DIR = Path(__file__).resolve().parent.parent


def _load_dotenv_if_present() -> None:
    env_path = _ROOT_DIR / ".env"
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def _get_token_ttl_seconds() -> int:
    raw = os.environ.get("AUTH_TOKEN_TTL_SECONDS", "").strip()
    if not raw:
        return _DEFAULT_TOKEN_TTL_SECONDS
    ttl = int(raw)
    if ttl <= 0:
        raise ValueError("AUTH_TOKEN_TTL_SECONDS must be a positive integer.")
    return ttl


def _get_refresh_ttl_seconds() -> int:
    raw = os.environ.get("AUTH_REFRESH_TTL_SECONDS", "").strip()
    if not raw:
        return _DEFAULT_REFRESH_TTL_SECONDS
    ttl = int(raw)
    if ttl <= 0:
        raise ValueError("AUTH_REFRESH_TTL_SECONDS must be a positive integer.")
    return ttl


def extract_client_ip(request: Optional[Request]) -> str:
    """Resolve client IP safely across trusted reverse proxies (Apache ProxyPass)."""
    if request is None or request.client is None:
        return "unknown"
    peer_ip = request.client.host or "unknown"
    raw_trusted = os.environ.get("TRUSTED_PROXIES", "127.0.0.1,::1")
    trusted = {p.strip() for p in raw_trusted.split(",") if p.strip()}
    if peer_ip not in trusted:
        return peer_ip
    xff = request.headers.get("x-forwarded-for", "").strip()
    if not xff:
        return peer_ip
    # Walk right-to-left and pick the first non-trusted hop (prevents left-side XFF spoofing)
    hops = [h.strip() for h in xff.split(",") if h.strip()]
    for hop in reversed(hops):
        if hop not in trusted:
            return hop
    return hops[0] if hops else peer_ip

_BEARER_SCHEME = HTTPBearer(auto_error=False)

ROLE_PUBLIC = "PUBLIC"
ROLE_CITIZEN = "CITIZEN"
ROLE_HUMAN_OFFICER = "HUMAN_OFFICER"
ROLE_ADMIN = "ADMIN"
ROLE_AI_SYSTEM = "AI_SYSTEM"

OFFICER_ROLES: Set[str] = {ROLE_HUMAN_OFFICER, ROLE_ADMIN}


@dataclass(frozen=True)
class Principal:
    """Verified caller identity derived strictly from server-side credentials/JWT."""

    actor: str
    role: str
    is_ai_actor: bool = False
    authenticated: bool = False
    departments: Tuple[str, ...] = ()
    jti: str = ""
    exp: int = 0
    token_version: int = 1

    @property
    def is_officer(self) -> bool:
        return self.authenticated and self.role in OFFICER_ROLES and not self.is_ai_actor

    @property
    def is_citizen(self) -> bool:
        return self.authenticated and self.role == ROLE_CITIZEN and not self.is_ai_actor

    @property
    def is_admin(self) -> bool:
        return self.authenticated and self.role == ROLE_ADMIN and not self.is_ai_actor

    @property
    def has_global_dept_scope(self) -> bool:
        return self.is_officer and (self.is_admin or ("*" in self.departments))

    def can_access_department(self, department_id: str) -> bool:
        """Check whether an authenticated officer/admin is authorized for a department."""
        if not self.is_officer:
            return False
        if self.is_admin or "*" in self.departments:
            return True
        return bool(department_id and department_id in self.departments)

    def can_access_sensitive(self, department_id: str) -> bool:
        """Check whether an authenticated officer is authorized for a sensitive case's department."""
        return self.can_access_department(department_id)


PUBLIC_PRINCIPAL = Principal(
    actor="CITIZEN_PORTAL",
    role=ROLE_PUBLIC,
    is_ai_actor=False,
    authenticated=False,
    departments=(),
)


def is_production() -> bool:
    _load_dotenv_if_present()
    return os.environ.get("APP_ENV", "development").strip().lower() in {"prod", "production"}


def validate_auth_config() -> None:
    """Fail-fast startup check for production authentication and CORS configuration."""
    _load_dotenv_if_present()
    if is_production():
        secret = os.environ.get("AUTH_SECRET", "").strip()
        if len(secret) < 32 or secret.startswith("replace-with-"):
            raise RuntimeError(
                "AUTH_SECRET must be set (>= 32 random chars) when APP_ENV=production."
            )
        pii_key = os.environ.get("PII_ENCRYPTION_KEY", "").strip()
        if len(pii_key) < 32 or pii_key.startswith("replace-with-"):
            raise RuntimeError(
                "PII_ENCRYPTION_KEY must be set (>= 32 random chars, separate from AUTH_SECRET) when APP_ENV=production."
            )
        officer_pass = os.environ.get("OFFICER_PASSWORD", "").strip()
        admin_pass = os.environ.get("ADMIN_PASSWORD", "").strip()
        if not officer_pass or officer_pass.startswith("replace-with-"):
            raise RuntimeError("OFFICER_PASSWORD must be configured with a strong secret in production.")
        if not admin_pass or admin_pass.startswith("replace-with-"):
            raise RuntimeError("ADMIN_PASSWORD must be configured with a strong secret in production.")
        officer_u = os.environ.get("OFFICER_USERNAME", "officer").strip()
        dept_u = os.environ.get("DEPT_OFFICER_USERNAME", "pwd_officer").strip()
        admin_u = os.environ.get("ADMIN_USERNAME", "admin").strip()
        if len({officer_u, dept_u, admin_u}) < 3:
            raise RuntimeError("OFFICER_USERNAME, DEPT_OFFICER_USERNAME, and ADMIN_USERNAME must be distinct.")
        raw_origins = os.environ.get("ALLOWED_ORIGINS", "")
        if "*" in [o.strip() for o in raw_origins.split(",")]:
            raise RuntimeError("Wildcard '*' in ALLOWED_ORIGINS is forbidden in production.")


def _get_stable_dev_key(slot: str) -> str:
    """Persist a stable dev-only secret in temp storage so --reload restarts don't orphan PII vault rows."""
    try:
        data: Dict[str, str] = {}
        if _DEV_KEY_FILE.exists():
            data = json.loads(_DEV_KEY_FILE.read_text(encoding="utf-8"))
        if slot not in data or len(str(data[slot])) < 32:
            data[slot] = secrets.token_urlsafe(32)
            _DEV_KEY_FILE.write_text(json.dumps(data), encoding="utf-8")
        return str(data[slot])
    except Exception:
        return _EPHEMERAL_DEV_SECRET


def _get_auth_secret() -> bytes:
    _load_dotenv_if_present()
    secret = os.environ.get("AUTH_SECRET", "").strip()
    if secret:
        return secret.encode("utf-8")
    if is_production():
        raise RuntimeError("AUTH_SECRET environment variable must be set when APP_ENV=production.")
    return _get_stable_dev_key("auth_secret").encode("utf-8")


def _get_pii_vault_keys() -> Tuple[bytes, bytes]:
    """Derive independent encryption and authentication keys for the PII vault."""
    _load_dotenv_if_present()
    raw_key = os.environ.get("PII_ENCRYPTION_KEY", "").strip()
    if raw_key:
        master = raw_key.encode("utf-8")
    elif is_production():
        raise RuntimeError("PII_ENCRYPTION_KEY environment variable must be set when APP_ENV=production.")
    else:
        master = _get_stable_dev_key("pii_encryption_key").encode("utf-8")
    enc_key = hmac.new(master, b"jansetu:pii-vault:enc:v1", hashlib.sha256).digest()
    mac_key = hmac.new(master, b"jansetu:pii-vault:mac:v1", hashlib.sha256).digest()
    return enc_key, mac_key


def encrypt_pii_text(plaintext: str) -> str:
    """Encrypt raw original complaint text with Encrypt-then-MAC (HMAC-SHA256 CTR + HMAC-SHA256 tag)."""
    enc_key, mac_key = _get_pii_vault_keys()
    nonce = secrets.token_bytes(16)
    data = plaintext.encode("utf-8")
    stream = bytearray()
    counter = 0
    while len(stream) < len(data):
        block = hmac.new(enc_key, nonce + counter.to_bytes(4, "big"), hashlib.sha256).digest()
        stream.extend(block)
        counter += 1
    ciphertext = bytes(a ^ b for a, b in zip(data, stream[: len(data)]))
    tag = hmac.new(mac_key, b"v1" + nonce + ciphertext, hashlib.sha256).digest()
    return "v1." + _b64url_encode(nonce) + "." + _b64url_encode(ciphertext) + "." + _b64url_encode(tag)


def decrypt_pii_text(token: str) -> str:
    """Verify MAC and decrypt vaulted original complaint text."""
    parts = token.split(".")
    if len(parts) != 4 or parts[0] != "v1":
        raise ValueError("Invalid encrypted PII vault payload.")
    enc_key, mac_key = _get_pii_vault_keys()
    nonce = _b64url_decode(parts[1])
    ciphertext = _b64url_decode(parts[2])
    provided_tag = _b64url_decode(parts[3])
    expected_tag = hmac.new(mac_key, b"v1" + nonce + ciphertext, hashlib.sha256).digest()
    if not hmac.compare_digest(expected_tag, provided_tag):
        raise ValueError("Encrypted PII vault integrity check failed.")
    stream = bytearray()
    counter = 0
    while len(stream) < len(ciphertext):
        block = hmac.new(enc_key, nonce + counter.to_bytes(4, "big"), hashlib.sha256).digest()
        stream.extend(block)
        counter += 1
    plaintext = bytes(a ^ b for a, b in zip(ciphertext, stream[: len(ciphertext)]))
    return plaintext.decode("utf-8")


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + padding)


def hash_password(password: str, salt: Optional[str] = None) -> str:
    """Hash a password using PBKDF2-HMAC-SHA256 with a random 16-byte hex salt."""
    salt_hex = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt_hex.encode("utf-8"),
        _PBKDF2_ITERATIONS,
    ).hex()
    return f"pbkdf2_sha256${_PBKDF2_ITERATIONS}${salt_hex}${digest}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Verify a plaintext password against a stored PBKDF2 hash in constant time."""
    try:
        scheme, iter_s, salt_hex, expected_hex = stored_hash.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        iterations = int(iter_s)
    except ValueError:
        return False
    candidate_hex = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt_hex.encode("utf-8"),
        iterations,
    ).hex()
    return hmac.compare_digest(candidate_hex, expected_hex)


def _parse_departments(raw: str, default: Tuple[str, ...] = ("*",)) -> Tuple[str, ...]:
    items = tuple(p.strip() for p in raw.split(",") if p.strip())
    return items or default


def _load_user_directory() -> Dict[str, Dict[str, object]]:
    """Load configured officer/admin accounts with department scopes from environment."""
    _load_dotenv_if_present()
    is_prod = is_production()
    officer_user = os.environ.get("OFFICER_USERNAME", "officer").strip()
    officer_pass = os.environ.get("OFFICER_PASSWORD", "").strip()
    officer_depts = _parse_departments(os.environ.get("OFFICER_DEPARTMENTS", "*"))

    dept_user = os.environ.get("DEPT_OFFICER_USERNAME", "pwd_officer").strip()
    dept_pass = os.environ.get("DEPT_OFFICER_PASSWORD", "").strip()
    dept_scope = _parse_departments(os.environ.get("DEPT_OFFICER_DEPARTMENTS", "D001"), default=("D001",))

    admin_user = os.environ.get("ADMIN_USERNAME", "admin").strip()
    admin_pass = os.environ.get("ADMIN_PASSWORD", "").strip()

    users: Dict[str, Dict[str, object]] = {}

    if not officer_pass:
        if is_prod:
            logger.warning("OFFICER_PASSWORD not set in production; officer login disabled.")
        else:
            officer_pass = "officer-dev-pass"
            logger.warning("Using development fallback password for '%s'; set OFFICER_PASSWORD in production.", officer_user)
    if officer_pass:
        users[officer_user] = {
            "username": officer_user,
            "password_hash": hash_password(officer_pass),
            "role": ROLE_HUMAN_OFFICER,
            "actor": f"OFFICER:{officer_user}",
            "departments": officer_depts,
        }

    if not dept_pass and not is_prod:
        dept_pass = "pwd-dev-pass"
    if dept_pass:
        users[dept_user] = {
            "username": dept_user,
            "password_hash": hash_password(dept_pass),
            "role": ROLE_HUMAN_OFFICER,
            "actor": f"OFFICER:{dept_user}",
            "departments": dept_scope,
        }

    if not admin_pass:
        if not is_prod:
            admin_pass = "admin-dev-pass"
    if admin_pass:
        users[admin_user] = {
            "username": admin_user,
            "password_hash": hash_password(admin_pass),
            "role": ROLE_ADMIN,
            "actor": f"ADMIN:{admin_user}",
            "departments": ("*",),
        }

    return users


_USER_DIRECTORY: Optional[Dict[str, Dict[str, object]]] = None
_USER_STORE: Optional[Any] = None


def get_user_directory() -> Dict[str, Dict[str, object]]:
    global _USER_DIRECTORY
    if _USER_DIRECTORY is None:
        _USER_DIRECTORY = _load_user_directory()
    return _USER_DIRECTORY


def reset_user_directory_cache() -> None:
    """Allow tests or config reloads to refresh env-based credentials."""
    global _USER_DIRECTORY
    _USER_DIRECTORY = None
    if _USER_STORE is not None:
        _USER_STORE.seed_default_users(get_user_directory())


def authenticate_user(username: str, password: str) -> Optional[Principal]:
    """Verify username/password against MySQL users table (or env directory fallback)."""
    uname = username.strip()
    user: Optional[Dict[str, Any]] = None
    if _USER_STORE is not None:
        user = _USER_STORE.get_user_record(uname)
        if user is not None and not user.get("is_active", True):
            return None
    if user is None:
        user = get_user_directory().get(uname)
    if not user:
        return None
    if not verify_password(password, str(user["password_hash"])):
        return None
    return Principal(
        actor=str(user["actor"]),
        role=str(user["role"]),
        is_ai_actor=False,
        authenticated=True,
        departments=tuple(user["departments"]),  # type: ignore[arg-type]
        token_version=int(user.get("token_version", 1)),
    )


class LoginRateLimiter:
    """Thread-safe, multi-worker-capable sliding-window rate limiter with LRU memory fallback."""

    def __init__(
        self,
        max_attempts: int = 10,
        window_seconds: int = 60,
        max_keys: int = 10_000,
        key_prefix: str = "login:",
    ) -> None:
        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self.max_keys = max(1, max_keys)
        self.key_prefix = key_prefix
        self._hits: "OrderedDict[str, Deque[float]]" = OrderedDict()
        self._lock = threading.Lock()
        self._sql_store: Optional[Any] = None

    def attach_store(self, store: Any) -> None:
        self._sql_store = store

    def _prune_expired(self, cutoff: float) -> None:
        stale_keys = []
        for k, q in self._hits.items():
            while q and q[0] <= cutoff:
                q.popleft()
            if not q:
                stale_keys.append(k)
        for k in stale_keys:
            del self._hits[k]

    def is_limited(self, key: str) -> Optional[int]:
        """Check whether key has already exceeded max_attempts without recording a hit."""
        now = time.time()
        if self._sql_store is not None:
            return self._sql_store.count_and_record_rate_hit(
                f"{self.key_prefix}{key}", self.window_seconds, self.max_attempts, now, record=False
            )
        cutoff = now - self.window_seconds
        with self._lock:
            q = self._hits.get(key)
            if q is None:
                return None
            while q and q[0] <= cutoff:
                q.popleft()
            if not q:
                del self._hits[key]
                return None
            self._hits.move_to_end(key)
            if len(q) >= self.max_attempts:
                return max(1, int(self.window_seconds - (now - q[0])))
            return None

    def check_and_record(self, key: str) -> Optional[int]:
        """Return retry-after seconds if limit exceeded, else record hit and return None."""
        now = time.time()
        if self._sql_store is not None:
            return self._sql_store.count_and_record_rate_hit(
                f"{self.key_prefix}{key}", self.window_seconds, self.max_attempts, now, record=True
            )
        cutoff = now - self.window_seconds
        with self._lock:
            q = self._hits.get(key)
            if q is not None:
                while q and q[0] <= cutoff:
                    q.popleft()
                if not q:
                    del self._hits[key]
                    q = None
                else:
                    self._hits.move_to_end(key)

            if q is not None and len(q) >= self.max_attempts:
                return max(1, int(self.window_seconds - (now - q[0])))

            if q is None:
                if len(self._hits) >= self.max_keys:
                    self._prune_expired(cutoff)
                    while len(self._hits) >= self.max_keys:
                        self._hits.popitem(last=False)
                q = deque()
                self._hits[key] = q

            q.append(now)
            return None

    def clear_key(self, key: str) -> None:
        if self._sql_store is not None:
            self._sql_store.clear_rate_hits(f"{self.key_prefix}{key}")
        with self._lock:
            self._hits.pop(key, None)

    def active_key_count(self) -> int:
        with self._lock:
            return len(self._hits)

    def reset(self) -> None:
        if self._sql_store is not None:
            try:
                self._sql_store._execute(
                    "DELETE FROM rate_limit_hits WHERE rate_key LIKE %s",
                    (f"{self.key_prefix}%",),
                )
            except Exception:
                pass
        with self._lock:
            self._hits.clear()


login_rate_limiter = LoginRateLimiter(
    max_attempts=int(os.environ.get("LOGIN_RATE_LIMIT_MAX", "12")),
    window_seconds=int(os.environ.get("LOGIN_RATE_LIMIT_WINDOW_SEC", "60")),
    max_keys=int(os.environ.get("LOGIN_RATE_LIMIT_MAX_KEYS", "10000")),
    key_prefix="login:",
)

ip_login_rate_limiter = LoginRateLimiter(
    max_attempts=int(os.environ.get("IP_LOGIN_RATE_LIMIT_MAX", "30")),
    window_seconds=int(os.environ.get("LOGIN_RATE_LIMIT_WINDOW_SEC", "60")),
    max_keys=int(os.environ.get("LOGIN_RATE_LIMIT_MAX_KEYS", "10000")),
    key_prefix="login_ip:",
)

public_rate_limiter = LoginRateLimiter(
    max_attempts=int(os.environ.get("PUBLIC_RATE_LIMIT_MAX", "60")),
    window_seconds=int(os.environ.get("PUBLIC_RATE_LIMIT_WINDOW_SEC", "60")),
    max_keys=int(os.environ.get("PUBLIC_RATE_LIMIT_MAX_KEYS", "10000")),
    key_prefix="public:",
)


_REVOCATION_STORE: Optional[Any] = None
_MEM_REVOKED: "OrderedDict[str, int]" = OrderedDict()
_MEM_REVOKED_LOCK = threading.Lock()
_MEM_REVOKED_CAP = 20_000


def configure_revocation_store(store: Any) -> None:
    """Attach persistent SQL store for JTI revocation, rate limiting, and user directory."""
    global _REVOCATION_STORE, _USER_STORE
    _REVOCATION_STORE = store
    _USER_STORE = store
    login_rate_limiter.attach_store(store)
    ip_login_rate_limiter.attach_store(store)
    public_rate_limiter.attach_store(store)
    store.seed_default_users(get_user_directory())


def revoke_token_jti(jti: str, exp: int) -> None:
    """Revoke a JWT ID in both persistent store and local cache."""
    if not jti:
        return
    now = int(time.time())
    with _MEM_REVOKED_LOCK:
        _MEM_REVOKED[jti] = exp
        _MEM_REVOKED.move_to_end(jti)
        while len(_MEM_REVOKED) > _MEM_REVOKED_CAP:
            _MEM_REVOKED.popitem(last=False)
    if _REVOCATION_STORE is not None:
        _REVOCATION_STORE.revoke_token(jti, exp)
        # Opportunistically purge expired rows without blocking on failures
        try:
            _REVOCATION_STORE.purge_expired_revocations(now)
        except Exception:
            pass


def is_jti_revoked(jti: str) -> bool:
    if not jti:
        return False
    now = int(time.time())
    with _MEM_REVOKED_LOCK:
        exp = _MEM_REVOKED.get(jti)
        if exp is not None:
            if exp > now:
                return True
            del _MEM_REVOKED[jti]
    if _REVOCATION_STORE is not None:
        return bool(_REVOCATION_STORE.is_token_revoked(jti))
    return False


def clear_revocation_cache() -> None:
    with _MEM_REVOKED_LOCK:
        _MEM_REVOKED.clear()


def _mint_jwt(principal: Principal, token_type: str, ttl_seconds: int) -> str:
    now = int(time.time())
    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
        "sub": principal.actor,
        "role": principal.role,
        "is_ai_actor": bool(principal.is_ai_actor),
        "depts": list(principal.departments),
        "ver": int(principal.token_version),
        "typ": token_type,
        "jti": secrets.token_hex(16),
        "iat": now,
        "exp": now + ttl_seconds,
    }
    h_b64 = _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    p_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{h_b64}.{p_b64}".encode("ascii")
    sig = hmac.new(_get_auth_secret(), signing_input, hashlib.sha256).digest()
    return f"{h_b64}.{p_b64}.{_b64url_encode(sig)}"


def create_access_token(principal: Principal, ttl_seconds: Optional[int] = None) -> str:
    """Mint an HS256-signed short-lived access JWT (default 30 min)."""
    effective_ttl = _get_token_ttl_seconds() if ttl_seconds is None else int(ttl_seconds)
    return _mint_jwt(principal, token_type="access", ttl_seconds=effective_ttl)


def create_refresh_token(principal: Principal, ttl_seconds: Optional[int] = None) -> str:
    """Mint an HS256-signed refresh JWT (default 24h) for rotating sessions."""
    effective_ttl = _get_refresh_ttl_seconds() if ttl_seconds is None else int(ttl_seconds)
    return _mint_jwt(principal, token_type="refresh", ttl_seconds=effective_ttl)


def decode_token(token: str, expected_type: str = "access") -> Principal:
    """Validate HS256 signature, token type, expiration, and revocation status."""
    parts = token.split(".")
    if len(parts) != 3:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token format.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    h_b64, p_b64, s_b64 = parts
    signing_input = f"{h_b64}.{p_b64}".encode("ascii")
    expected_sig = hmac.new(_get_auth_secret(), signing_input, hashlib.sha256).digest()
    try:
        provided_sig = _b64url_decode(s_b64)
        header = json.loads(_b64url_decode(h_b64).decode("utf-8"))
        payload = json.loads(_b64url_decode(p_b64).decode("utf-8"))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Malformed authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    if header.get("alg") != "HS256" or not hmac.compare_digest(expected_sig, provided_sig):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid token signature.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    tok_type = str(payload.get("typ", "access"))
    if tok_type != expected_type:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid token type: expected '{expected_type}'.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    exp = payload.get("exp")
    if not isinstance(exp, int) or int(time.time()) >= exp:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication token has expired.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    jti = str(payload.get("jti", ""))
    if jti and is_jti_revoked(jti):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication token has been revoked.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    role = str(payload.get("role", ""))
    actor = str(payload.get("sub", ""))
    is_ai = bool(payload.get("is_ai_actor", False)) or (role == ROLE_AI_SYSTEM)
    raw_depts = payload.get("depts") or []
    depts = tuple(str(d) for d in raw_depts) if isinstance(raw_depts, list) else ()
    if not actor or role not in {ROLE_HUMAN_OFFICER, ROLE_ADMIN, ROLE_AI_SYSTEM, ROLE_CITIZEN}:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token missing valid principal claims.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    tok_ver = int(payload.get("ver", 1))
    if not is_ai and role in OFFICER_ROLES and _USER_STORE is not None and ":" in actor:
        uname = actor.split(":", 1)[1]
        user_rec = _USER_STORE.get_user_record(uname)
        if user_rec is not None:
            if not user_rec.get("is_active", True):
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="User account has been deactivated.",
                    headers={"WWW-Authenticate": "Bearer"},
                )
            if int(user_rec.get("token_version", 1)) != tok_ver:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Session invalidated due to account privilege or credential update.",
                    headers={"WWW-Authenticate": "Bearer"},
                )
            role = str(user_rec["role"])
            actor = str(user_rec["actor"])
            depts = tuple(user_rec["departments"])

    return Principal(
        actor=actor,
        role=role,
        is_ai_actor=is_ai,
        authenticated=True,
        departments=depts,
        jti=jti,
        exp=exp,
        token_version=tok_ver,
    )


def decode_access_token(token: str) -> Principal:
    """Validate HS256 access token and return a Principal."""
    return decode_token(token, expected_type="access")


def get_optional_principal(
    creds: Optional[HTTPAuthorizationCredentials] = Depends(_BEARER_SCHEME),
) -> Principal:
    """Return verified Principal if Bearer header is present, otherwise PUBLIC_PRINCIPAL."""
    if creds is None:
        return PUBLIC_PRINCIPAL
    return decode_access_token(creds.credentials)


def require_authenticated_actor(
    principal: Principal = Depends(get_optional_principal),
) -> Principal:
    """Require any valid Bearer JWT (human officer, admin, or AI service principal)."""
    if not principal.authenticated:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return principal


def require_citizen(
    principal: Principal = Depends(require_authenticated_actor),
) -> Principal:
    """Require an authenticated citizen principal."""
    if not principal.is_citizen:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Citizen account sign-in required.",
        )
    return principal


def require_officer(
    principal: Principal = Depends(require_authenticated_actor),
) -> Principal:
    """Require an authenticated human officer or admin (rejects AI service principals)."""
    if not principal.is_officer:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Human officer or admin privileges required.",
        )
    return principal


def require_admin(
    principal: Principal = Depends(require_officer),
) -> Principal:
    """Require an authenticated admin principal for sensitive PII approval decisions."""
    if not principal.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator privileges required.",
        )
    return principal


def require_supervisor_or_admin(
    principal: Principal = Depends(require_officer),
) -> Principal:
    """Require an authenticated admin or district-wide ('*') supervisor officer."""
    if not principal.has_global_dept_scope:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="District-wide supervisor or administrator privileges required.",
        )
    return principal
