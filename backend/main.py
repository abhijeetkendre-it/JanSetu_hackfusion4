"""FastAPI Server for JanSetu - Grievance Portal (An Intelligent Redressal Ecosystem)."""

from __future__ import annotations

import hashlib
import hmac
import json
import math
import os
import re
import secrets
import time
from contextlib import asynccontextmanager
from datetime import date, datetime, timezone
from typing import Any, Dict, List, Literal, Optional

from fastapi import (
    BackgroundTasks,
    Depends,
    FastAPI,
    File,
    Form,
    Header,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from backend.agent_orchestrator import AgentOrchestrator
from backend.auth import (
    ROLE_CITIZEN,
    Principal,
    _get_auth_secret,
    authenticate_user,
    configure_revocation_store,
    create_access_token,
    create_refresh_token,
    decode_token,
    decrypt_pii_text,
    extract_client_ip,
    get_optional_principal,
    hash_password,
    ip_login_rate_limiter,
    is_production,
    login_rate_limiter,
    public_rate_limiter,
    require_admin,
    require_authenticated_actor,
    require_citizen,
    require_officer,
    require_supervisor_or_admin,
    revoke_token_jti,
    validate_auth_config,
    verify_password,
)
from backend.data_loader import DatasetCatalog, RuntimeStore
from backend.langfuse_observer import (
    get_langfuse_status,
    observe_span,
    redact_basic_pii,
    safe_score_trace,
    shutdown_langfuse,
    start_agent_trace,
)
from backend.notifications import send_citizen_otp_email, send_test_smtp_email
from backend.policy_gate import PolicyGateEngine

validate_auth_config()

_IS_PROD = is_production()


@asynccontextmanager
async def _lifespan(_: FastAPI) -> Any:
    yield
    shutdown_langfuse()


app = FastAPI(
    title="JanSetu - Grievance Portal API",
    version="1.0.0",
    description="Multilingual Agentic AI Grievance Officer with Vector RAG, Policy Gates, and Proactive SLA Monitoring.",
    docs_url=None if _IS_PROD else "/docs",
    redoc_url=None if _IS_PROD else "/redoc",
    openapi_url=None if _IS_PROD else "/openapi.json",
    lifespan=_lifespan,
)

_DEFAULT_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8080,http://127.0.0.1:8080"
_ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.environ.get("ALLOWED_ORIGINS", _DEFAULT_ORIGINS).split(",")
    if origin.strip() and origin.strip() != "*"
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Tracking-Token"],
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next: Any) -> Any:
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(self), geolocation=(self)")
    return response


def _enforce_public_rate_limit(request: Request, bucket: str) -> None:
    client_ip = extract_client_ip(request)
    retry_after = public_rate_limiter.check_and_record(f"{bucket}:{client_ip}")
    if retry_after is not None:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Rate limit exceeded. Please slow down and try again shortly.",
            headers={"Retry-After": str(retry_after)},
        )

catalog = DatasetCatalog()
store = RuntimeStore(catalog)
configure_revocation_store(store)
orchestrator = AgentOrchestrator(catalog, store)


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=100)
    password: str = Field(..., min_length=1, max_length=200)


class RefreshRequest(BaseModel):
    refresh_token: Optional[str] = Field(default=None, min_length=10, max_length=2048)


class LogoutRequest(BaseModel):
    refresh_token: Optional[str] = Field(default=None, max_length=2048)


class CitizenOtpRequest(BaseModel):
    name: str = Field(default="", max_length=120)
    mobile: str = Field(default="", max_length=24)
    email: str = Field(..., min_length=5, max_length=160)


class CitizenOtpVerifyRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=160)
    otp: str = Field(..., pattern=r"^\d{4}$")
    name: str = Field(default="", max_length=120)
    mobile: str = Field(default="", max_length=24)


class CitizenSignupRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    mobile: str = Field(default="", max_length=24)
    email: str = Field(..., min_length=5, max_length=160)
    password: str = Field(..., min_length=6, max_length=200)


class CitizenPasswordLoginRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=160)
    password: str = Field(..., min_length=1, max_length=200)


class CitizenProfileUpdateRequest(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    mobile: Optional[str] = Field(default=None, max_length=24)
    new_password: Optional[str] = Field(default=None, max_length=200)


class IntakeAnalyzeRequest(BaseModel):
    complaint_text: str = Field(..., min_length=3, max_length=5000)
    taluka: str = Field(default="", max_length=80)
    locality: str = Field(default="", max_length=120)
    category_id: str = Field(default="", max_length=16)
    channel: str = Field(default="Conversational Text", max_length=80)
    view_mode: str = Field(default="public", pattern="^(public|officer)$")
    citizen_name: str = Field(default="", max_length=120)
    citizen_mobile: str = Field(default="", max_length=24)
    citizen_email: str = Field(default="", max_length=160)
    hide_personal_details: bool = False
    location_lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    location_lng: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    location_accuracy_m: Optional[float] = Field(default=None, ge=0.0, le=100000.0)
    location_label: str = Field(default="", max_length=255)
    location_captured_at: str = Field(default="", max_length=48)
    location_source: Literal["", "GPS_LIVE", "MAP_PIN", "MANUAL_COORDS"] = ""


class GrievanceCreateRequest(BaseModel):
    complaint_text: str = Field(..., min_length=3, max_length=5000)
    taluka: str = Field(default="", max_length=80)
    locality: str = Field(default="", max_length=120)
    category_id: str = Field(default="", max_length=16)
    channel: str = Field(default="Conversational Text", max_length=80)
    confirm_routine_auto_ack: bool = False
    citizen_name: str = Field(default="", max_length=120)
    citizen_mobile: str = Field(default="", max_length=24)
    citizen_email: str = Field(default="", max_length=160)
    hide_personal_details: bool = False
    location_lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    location_lng: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    location_accuracy_m: Optional[float] = Field(default=None, ge=0.0, le=100000.0)
    location_label: str = Field(default="", max_length=255)
    location_captured_at: str = Field(default="", max_length=48)
    location_source: Literal["", "GPS_LIVE", "MAP_PIN", "MANUAL_COORDS"] = ""


class GrievanceLocationUpdateRequest(BaseModel):
    location_lat: float = Field(..., ge=-90.0, le=90.0)
    location_lng: float = Field(..., ge=-180.0, le=180.0)
    location_accuracy_m: Optional[float] = Field(default=None, ge=0.0, le=100000.0)
    location_label: str = Field(default="", max_length=255)
    location_captured_at: str = Field(default="", max_length=48)
    location_source: Literal["", "GPS_LIVE", "MAP_PIN", "MANUAL_COORDS"] = "GPS_LIVE"
    tracking_token: str = Field(default="", max_length=64)


class AssignRequest(BaseModel):
    department_id: str = Field(..., min_length=1, max_length=16)
    assigned_officer: str = Field(default="", max_length=160)
    reason: str = Field(default="", max_length=500)


class StatusUpdateRequest(BaseModel):
    status: str = Field(..., pattern="^(Submitted|In Progress|Resolved|Closed)$")
    resolution_text: str = Field(default="", max_length=2000)
    citizen_feedback: str = Field(default="", max_length=500)
    human_review_status: Literal[
        "",
        "NOT_REQUIRED",
        "PENDING_HUMAN_REVIEW",
        "IN_HUMAN_REVIEW",
        "APPROVED_BY_HUMAN_OFFICER",
    ] = ""
    confirm_routine_auto_ack: bool = False


class WorkOrderCreateRequest(BaseModel):
    grievance_id: str = Field(..., min_length=1, max_length=32)
    department_id: str = Field(default="", max_length=16)
    assignee: str = Field(default="", max_length=160)
    priority: str = Field(default="", max_length=24)
    summary: str = Field(default="", max_length=1000)


class RAGSearchRequest(BaseModel):
    query_text: str = Field(..., min_length=2, max_length=1000)
    category_id: Optional[str] = Field(default=None, max_length=16)
    taluka: Optional[str] = Field(default=None, max_length=80)
    top_k: int = Field(default=5, ge=1, le=20)
    public_mode: bool = False
    history_only: bool = True
    status_filter: Optional[str] = Field(default=None, max_length=32)


class PiiAccessRequestCreate(BaseModel):
    reason: str = Field(..., min_length=5, max_length=500)


class PiiAccessReviewRequest(BaseModel):
    decision: Literal["APPROVED", "REJECTED"]
    admin_note: str = Field(default="", max_length=500)


class CitizenFeedbackRequest(BaseModel):
    rating: Literal["Satisfied", "Partially Satisfied", "Needs Follow-Up"]
    comment: str = Field(default="", max_length=350)
    tracking_token: str = Field(default="", max_length=64)


class WorkOrderStatusRequest(BaseModel):
    status: Literal["DISPATCHED_MOCK", "AWAITING_HUMAN_OFFICER", "IN_PROGRESS", "COMPLETED", "CANCELLED"]


class AdminUserCreateRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=64, pattern="^[a-zA-Z0-9_.-]+$")
    password: str = Field(..., min_length=8, max_length=200)
    role: Literal["HUMAN_OFFICER", "ADMIN"] = "HUMAN_OFFICER"
    departments: List[str] = Field(default_factory=lambda: ["D001"])


class AdminUserUpdateRequest(BaseModel):
    is_active: Optional[bool] = None
    departments: Optional[List[str]] = None
    password: Optional[str] = Field(default=None, min_length=8, max_length=200)


class AdminTestEmailRequest(BaseModel):
    to_email: str = Field(..., min_length=5, max_length=160)


ALLOWED_STATUS_TRANSITIONS: Dict[str, set[str]] = {
    "Submitted": {"In Progress", "Resolved", "Closed"},
    "In Progress": {"Resolved", "Closed"},
    "Resolved": {"Closed"},
    "Closed": set(),
}


def _can_view_unredacted(principal: Principal, g: Dict[str, Any]) -> bool:
    return principal.can_access_department(g.get("department_id", ""))


def _scoped_departments(principal: Principal) -> Optional[tuple[str, ...]]:
    return None if principal.has_global_dept_scope else principal.departments


def _assert_department_access(principal: Principal, g: Dict[str, Any]) -> None:
    if not principal.can_access_department(g.get("department_id", "")):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Access denied: grievance {g.get('grievance_id')} is restricted to department {g.get('department_id')} or administrator.",
        )


REFRESH_COOKIE_NAME = "jansetu_refresh_token"


def _set_refresh_cookie(response: Response, refresh_token: str) -> None:
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=refresh_token,
        httponly=True,
        samesite="strict",
        secure=is_production(),
        path="/api/auth",
        max_age=int(os.environ.get("AUTH_REFRESH_TTL_SECONDS", "86400")),
    )


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(
        key=REFRESH_COOKIE_NAME,
        path="/api/auth",
        httponly=True,
        samesite="strict",
        secure=is_production(),
    )


_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _hash_citizen_otp(email: str, otp: str) -> str:
    return hmac.new(
        _get_auth_secret(),
        f"citizen-otp:{email.strip().lower()}:{otp.strip()}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def _build_user_payload(principal: Principal) -> Dict[str, Any]:
    payload: Dict[str, Any] = {
        "actor": principal.actor,
        "role": principal.role,
        "is_ai_actor": principal.is_ai_actor,
        "is_officer": principal.is_officer,
        "is_citizen": principal.is_citizen,
        "departments": list(principal.departments),
    }
    if principal.is_citizen and ":" in principal.actor:
        cit = store.get_citizen_by_id(principal.actor.split(":", 1)[1])
        if cit:
            payload["citizen_id"] = cit["citizen_id"]
            payload["name"] = cit["name"]
            payload["mobile"] = cit.get("mobile", "")
            payload["email"] = cit["email"]
    return payload


def _validate_location_fields(
    lat: Optional[float],
    lng: Optional[float],
    accuracy_m: Optional[float],
    label: str,
    captured_at: str,
    source: str,
) -> Dict[str, Any]:
    if (lat is None) != (lng is None):
        raise HTTPException(
            status_code=422,
            detail="Both latitude and longitude are required when sharing exact location.",
        )
    if lat is None or lng is None:
        return {
            "location_lat": None,
            "location_lng": None,
            "location_accuracy_m": None,
            "location_label": "",
            "location_captured_at": "",
            "location_source": "",
        }
    if not (math.isfinite(lat) and math.isfinite(lng)):
        raise HTTPException(status_code=422, detail="Invalid coordinates.")
    if accuracy_m is not None and not math.isfinite(accuracy_m):
        raise HTTPException(status_code=422, detail="Invalid location accuracy value.")
    return {
        "location_lat": round(float(lat), 7),
        "location_lng": round(float(lng), 7),
        "location_accuracy_m": round(float(accuracy_m), 1) if accuracy_m is not None else None,
        "location_label": label.strip()[:255],
        "location_captured_at": captured_at.strip() or datetime.now(timezone.utc).isoformat(),
        "location_source": source.strip() or "GPS_LIVE",
    }


MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024
MAX_ATTACHMENTS_PER_GRIEVANCE = 3


def _strip_jpeg_metadata(data: bytes) -> bytes:
    """Remove JPEG APP1..APP15 (EXIF/XMP/IPTC) and COM segments while keeping image scan data intact."""
    out = bytearray(b"\xff\xd8")
    i = 2
    n = len(data)
    while i < n:
        if data[i] != 0xFF:
            raise HTTPException(status_code=422, detail="Invalid JPEG structure.")
        while i < n and data[i] == 0xFF:
            i += 1
        if i >= n:
            break
        marker = data[i]
        i += 1
        if marker == 0xD9:
            out.extend(b"\xff\xd9")
            break
        if marker == 0xDA:
            out.extend(b"\xff\xda")
            out.extend(data[i:])
            break
        if marker == 0x00 or marker == 0x01 or (0xD0 <= marker <= 0xD7):
            out.extend((0xFF, marker))
            continue
        if i + 2 > n:
            raise HTTPException(status_code=422, detail="Truncated JPEG segment.")
        seg_len = int.from_bytes(data[i : i + 2], "big")
        if seg_len < 2 or i + seg_len > n:
            raise HTTPException(status_code=422, detail="Invalid JPEG segment length.")
        if not (0xE1 <= marker <= 0xEF or marker == 0xFE):
            out.extend((0xFF, marker))
            out.extend(data[i : i + seg_len])
        i += seg_len
    return bytes(out)


def _strip_png_metadata(data: bytes) -> bytes:
    """Remove PNG EXIF and text metadata chunks while keeping critical/display chunks intact."""
    out = bytearray(data[:8])
    i = 8
    n = len(data)
    drop_chunks = {b"eXIf", b"tEXt", b"zTXt", b"iTXt", b"tIME"}
    while i + 12 <= n:
        chunk_len = int.from_bytes(data[i : i + 4], "big")
        chunk_type = data[i + 4 : i + 8]
        chunk_end = i + 12 + chunk_len
        if chunk_end > n:
            raise HTTPException(status_code=422, detail="Invalid PNG chunk length.")
        if chunk_type not in drop_chunks:
            out.extend(data[i:chunk_end])
        i = chunk_end
        if chunk_type == b"IEND":
            break
    return bytes(out)


def _validate_and_sanitize_image(raw_bytes: bytes, raw_filename: str) -> tuple[bytes, str, str]:
    """Validate image magic bytes (JPEG/PNG/WEBP), strip EXIF metadata, and sanitize filename."""
    if not raw_bytes:
        raise HTTPException(status_code=422, detail="Uploaded image file is empty.")
    if len(raw_bytes) > MAX_ATTACHMENT_BYTES:
        raise HTTPException(
            status_code=413,
            detail="Image exceeds maximum allowed size of 3 MB after compression.",
        )

    clean_name = re.sub(r"[^a-zA-Z0-9._-]", "_", os.path.basename(raw_filename or "evidence.jpg"))[:120] or "evidence.jpg"
    if raw_bytes[:3] == b"\xff\xd8\xff":
        sanitized = _strip_jpeg_metadata(raw_bytes)
        if not clean_name.lower().endswith((".jpg", ".jpeg")):
            clean_name = f"{clean_name}.jpg"
        return sanitized, "image/jpeg", clean_name
    if raw_bytes[:8] == b"\x89PNG\r\n\x1a\n":
        sanitized = _strip_png_metadata(raw_bytes)
        if not clean_name.lower().endswith(".png"):
            clean_name = f"{clean_name}.png"
        return sanitized, "image/png", clean_name
    if len(raw_bytes) >= 12 and raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP":
        if not clean_name.lower().endswith(".webp"):
            clean_name = f"{clean_name}.webp"
        return raw_bytes, "image/webp", clean_name

    raise HTTPException(
        status_code=422,
        detail="Unsupported file format. Only JPEG, PNG, and WEBP images are allowed.",
    )


def _authorize_grievance_owner_or_officer(
    grievance_id: str,
    g: Dict[str, Any],
    principal: Principal,
    tracking_token: str = "",
) -> bool:
    """Authorize department officer/admin, owning citizen account, or valid tracking-token holder."""
    if principal.is_officer:
        _assert_department_access(principal, g)
        return True
    if principal.is_citizen and ":" in principal.actor:
        cit_id = principal.actor.split(":", 1)[1]
        cit = store.get_citizen_by_id(cit_id)
        if store.is_grievance_owned_by_citizen(grievance_id, cit_id, cit["email"] if cit else ""):
            return True
    if tracking_token.strip():
        has_tok, tok_ok = store.verify_tracking_token(grievance_id, tracking_token)
        if has_tok and tok_ok:
            return True
    return False


def _raise_if_limited(limiter: Any, key: str, detail: str) -> None:
    retry_after = limiter.is_limited(key)
    if retry_after is not None:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=detail,
            headers={"Retry-After": str(retry_after)},
        )


def _sanitize_draft(
    draft: Dict[str, Any], is_officer: bool, hide_personal_details: bool, is_sensitive: bool
) -> Dict[str, Any]:
    draft_clean = {**draft, "original_text": draft["pii_masked_text"]}
    if not is_officer or hide_personal_details or is_sensitive:
        draft_clean.pop("officer_masked_text", None)
        draft_clean.pop("officer_normalized_english", None)
    return draft_clean


_TRACKING_CODE_MSG_RE = re.compile(r"\s*Tracking code:\s*TRK-[A-Za-z0-9]+\.?", re.IGNORECASE)


def _redact_citizen_notifications(rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    return [
        {
            "notification_id": cn["notification_id"],
            "grievance_id": cn["grievance_id"],
            "event_type": cn["event_type"],
            "channel": cn["channel"],
            "subject": cn["subject"],
            "message": _TRACKING_CODE_MSG_RE.sub("", str(cn.get("message", ""))).strip(),
            "delivery_status": cn["delivery_status"],
            "is_simulated": cn["is_simulated"],
            "created_at": cn["created_at"],
        }
        for cn in rows
    ]


@app.post("/api/auth/login")
def login(req: LoginRequest, request: Request, response: Response) -> Dict[str, Any]:
    client_ip = extract_client_ip(request)
    _raise_if_limited(
        ip_login_rate_limiter,
        client_ip,
        "Too many login attempts from this network. Please try again later.",
    )
    rate_key = f"{client_ip}:{req.username.strip().lower()}"
    _raise_if_limited(
        login_rate_limiter,
        rate_key,
        "Too many login attempts. Please try again later.",
    )
    principal = authenticate_user(req.username, req.password)
    if not principal:
        ip_login_rate_limiter.check_and_record(client_ip)
        login_rate_limiter.check_and_record(rate_key)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    login_rate_limiter.clear_key(rate_key)
    access_token = create_access_token(principal)
    refresh_token = create_refresh_token(principal)
    _set_refresh_cookie(response, refresh_token)
    return {
        "access_token": access_token,
        "refresh_token": refresh_token,
        "token_type": "bearer",
        "user": _build_user_payload(principal),
    }


def _issue_citizen_session(citizen: Dict[str, Any], response: Response) -> Dict[str, Any]:
    principal = Principal(
        actor=f"CITIZEN:{citizen['citizen_id']}",
        role=ROLE_CITIZEN,
        is_ai_actor=False,
        authenticated=True,
        departments=(),
        token_version=1,
    )
    access_token = create_access_token(principal)
    refresh_token = create_refresh_token(principal)
    _set_refresh_cookie(response, refresh_token)
    return {
        "access_token": access_token,
        "refresh_token": refresh_token,
        "token_type": "bearer",
        "user": _build_user_payload(principal),
    }


def _issue_citizen_otp_challenge(
    client_ip: str,
    clean_email: str,
    clean_name: str,
    clean_mobile: str,
    pending_password_hash: str = "",
) -> Dict[str, Any]:
    rate_key = f"otp:{client_ip}:{clean_email}"
    _raise_if_limited(
        login_rate_limiter,
        rate_key,
        "Too many OTP requests for this email. Please wait a minute before requesting another code.",
    )
    login_rate_limiter.check_and_record(rate_key)

    otp_code = f"{secrets.randbelow(10000):04d}"
    expires_at = int(time.time()) + 300
    store.save_citizen_otp(
        email=clean_email,
        otp_hash=_hash_citizen_otp(clean_email, otp_code),
        pending_name=clean_name,
        pending_mobile=clean_mobile,
        expires_at=expires_at,
        pending_password_hash=pending_password_hash,
    )
    delivery_status, is_sim = send_citizen_otp_email(clean_email, otp_code, clean_name)
    if delivery_status == "SMTP_FAILED_LOGGED":
        raise HTTPException(
            status_code=502,
            detail="Unable to deliver verification email right now. Please check your email address or try again shortly.",
        )

    res: Dict[str, Any] = {
        "ok": True,
        "otp_required": True,
        "email": clean_email,
        "delivery_status": delivery_status,
        "expires_in_seconds": 300,
    }
    if is_sim and not is_production():
        res["dev_otp_preview"] = otp_code
    return res


@app.post("/api/citizen-auth/signup")
def citizen_signup(
    req: CitizenSignupRequest,
    request: Request,
) -> Dict[str, Any]:
    client_ip = extract_client_ip(request)
    _raise_if_limited(
        ip_login_rate_limiter,
        client_ip,
        "Too many attempts from this network. Please try again later.",
    )
    clean_name = req.name.strip()
    clean_email = req.email.strip().lower()
    clean_mobile = re.sub(r"[^\d+\-\s]", "", req.mobile).strip()
    if len(clean_name) < 2:
        raise HTTPException(status_code=400, detail="Please enter your full name.")
    if not _EMAIL_RE.match(clean_email):
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    if len(req.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters.")

    existing = store.get_citizen_by_email(clean_email)
    if existing and str(existing.get("password_hash") or "").strip():
        raise HTTPException(
            status_code=409,
            detail="An account with this email already exists. Please sign in with your password or OTP.",
        )

    return _issue_citizen_otp_challenge(
        client_ip=client_ip,
        clean_email=clean_email,
        clean_name=clean_name,
        clean_mobile=clean_mobile,
        pending_password_hash=hash_password(req.password),
    )


@app.post("/api/citizen-auth/login")
def citizen_password_login(
    req: CitizenPasswordLoginRequest,
    request: Request,
    response: Response,
) -> Dict[str, Any]:
    client_ip = extract_client_ip(request)
    _raise_if_limited(
        ip_login_rate_limiter,
        client_ip,
        "Too many login attempts from this network. Please try again later.",
    )
    clean_email = req.email.strip().lower()
    if not _EMAIL_RE.match(clean_email):
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")

    rate_key = f"cit_pwd:{client_ip}:{clean_email}"
    _raise_if_limited(
        login_rate_limiter,
        rate_key,
        "Too many login attempts. Please try again later.",
    )

    citizen = store.get_citizen_by_email(clean_email)
    stored_hash = str(citizen.get("password_hash") or "") if citizen else ""
    if not citizen or not stored_hash or not verify_password(req.password, stored_hash):
        ip_login_rate_limiter.check_and_record(client_ip)
        login_rate_limiter.check_and_record(rate_key)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password (or sign in using 4-digit OTP if no password is set).",
            headers={"WWW-Authenticate": "Bearer"},
        )

    login_rate_limiter.clear_key(rate_key)
    store.touch_citizen_login(citizen["citizen_id"])
    return _issue_citizen_session(citizen, response)


@app.post("/api/citizen-auth/request-otp")
def request_citizen_otp(req: CitizenOtpRequest, request: Request) -> Dict[str, Any]:
    client_ip = extract_client_ip(request)
    _raise_if_limited(
        ip_login_rate_limiter,
        client_ip,
        "Too many verification attempts from this network. Please wait and try again.",
    )
    clean_email = req.email.strip().lower()
    if not _EMAIL_RE.match(clean_email):
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    existing_cit = store.get_citizen_by_email(clean_email)
    clean_name = req.name.strip() or (existing_cit.get("name", "") if existing_cit else "") or "Citizen User"
    clean_mobile = re.sub(r"[^\d+\-\s]", "", req.mobile).strip() or (existing_cit.get("mobile", "") if existing_cit else "")
    return _issue_citizen_otp_challenge(
        client_ip=client_ip,
        clean_email=clean_email,
        clean_name=clean_name,
        clean_mobile=clean_mobile,
    )


@app.post("/api/citizen-auth/verify-otp")
def verify_citizen_otp(
    req: CitizenOtpVerifyRequest,
    request: Request,
    response: Response,
) -> Dict[str, Any]:
    client_ip = extract_client_ip(request)
    clean_email = req.email.strip().lower()
    if not _EMAIL_RE.match(clean_email):
        raise HTTPException(status_code=400, detail="Invalid email address.")
    rate_key = f"otp_verify:{client_ip}:{clean_email}"
    _raise_if_limited(
        login_rate_limiter,
        rate_key,
        "Too many failed OTP attempts. Please wait and request a new code.",
    )

    otp_row = store.get_citizen_otp(clean_email)
    if not otp_row:
        ip_login_rate_limiter.check_and_record(client_ip)
        login_rate_limiter.check_and_record(rate_key)
        raise HTTPException(status_code=401, detail="No active OTP found for this email. Please request a new code.")

    if int(otp_row.get("attempts") or 0) >= 5:
        store.delete_citizen_otp(clean_email)
        raise HTTPException(status_code=429, detail="Maximum OTP attempts exceeded. Please request a new 4-digit code.")

    if int(time.time()) > int(otp_row.get("expires_at") or 0):
        store.delete_citizen_otp(clean_email)
        raise HTTPException(status_code=401, detail="OTP has expired. Please request a new 4-digit code.")

    expected_hash = str(otp_row.get("otp_hash") or "")
    provided_hash = _hash_citizen_otp(clean_email, req.otp)
    if not hmac.compare_digest(expected_hash, provided_hash):
        store.increment_citizen_otp_attempts(clean_email)
        ip_login_rate_limiter.check_and_record(client_ip)
        login_rate_limiter.check_and_record(rate_key)
        raise HTTPException(status_code=401, detail="Invalid 4-digit OTP code.")

    store.delete_citizen_otp(clean_email)
    login_rate_limiter.clear_key(rate_key)

    final_name = req.name.strip() or str(otp_row.get("pending_name") or "").strip() or "Citizen User"
    final_mobile = re.sub(r"[^\d+\-\s]", "", req.mobile).strip() or str(otp_row.get("pending_mobile") or "").strip()
    pending_pwd_hash = str(otp_row.get("pending_password_hash") or "").strip()
    if pending_pwd_hash:
        citizen, already_exists = store.register_citizen_with_password(
            name=final_name,
            mobile=final_mobile,
            email=clean_email,
            password_hash=pending_pwd_hash,
        )
        if already_exists or citizen is None:
            raise HTTPException(
                status_code=409,
                detail="An account with this email already exists. Please sign in with your password.",
            )
    else:
        citizen = store.upsert_citizen_user(name=final_name, mobile=final_mobile, email=clean_email)
    return _issue_citizen_session(citizen, response)


@app.get("/api/citizen/my-grievances")
def get_my_citizen_grievances(
    principal: Principal = Depends(require_citizen),
) -> Dict[str, Any]:
    citizen_id = principal.actor.split(":", 1)[1] if ":" in principal.actor else ""
    cit = store.get_citizen_by_id(citizen_id)
    if not cit:
        return {"grievances": []}
    rows = store.list_grievances_by_citizen_email(cit["email"], citizen_id=citizen_id)
    att_counts = store.count_attachments_by_grievance_ids([g["grievance_id"] for g in rows])
    out = []
    for g in rows:
        item = PolicyGateEngine.redact_for_public(g)
        if g.get("location_lat") is not None and g.get("location_lng") is not None:
            item["location_lat"] = g["location_lat"]
            item["location_lng"] = g["location_lng"]
            item["location_accuracy_m"] = g.get("location_accuracy_m")
            item["location_label"] = g.get("location_label", "")
            item["location_captured_at"] = g.get("location_captured_at", "")
            item["location_source"] = g.get("location_source", "")
        item["attachment_count"] = att_counts.get(g["grievance_id"], 0)
        item["sla_info"] = orchestrator.sla.assess_grievance_sla(g)
        dept = catalog.department_by_id.get(g.get("department_id", ""), {})
        item["department_name"] = dept.get("department_name", g.get("department_id", ""))
        out.append(item)
    return {"grievances": out}


@app.patch("/api/citizen/profile")
def update_my_citizen_profile(
    req: CitizenProfileUpdateRequest,
    principal: Principal = Depends(require_citizen),
) -> Dict[str, Any]:
    citizen_id = principal.actor.split(":", 1)[1] if ":" in principal.actor else ""
    if not citizen_id:
        raise HTTPException(status_code=401, detail="Invalid citizen session.")
    clean_mobile = re.sub(r"[^\d+\-\s]", "", req.mobile).strip() if req.mobile is not None else None
    pwd_hash: Optional[str] = None
    if req.new_password is not None and req.new_password != "":
        if len(req.new_password) < 6:
            raise HTTPException(status_code=400, detail="New password must be at least 6 characters.")
        pwd_hash = hash_password(req.new_password)
    updated = store.update_citizen_profile(
        citizen_id=citizen_id,
        name=req.name,
        mobile=clean_mobile,
        password_hash=pwd_hash,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Citizen profile not found.")
    return {"user": _build_user_payload(principal)}


@app.post("/api/auth/refresh")
def refresh_session(
    request: Request,
    response: Response,
    req: Optional[RefreshRequest] = None,
) -> Dict[str, Any]:
    token_val = (req.refresh_token if req and req.refresh_token else None) or request.cookies.get(REFRESH_COOKIE_NAME)
    if not token_val:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token missing.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    principal = decode_token(token_val, expected_type="refresh")
    # Rotate refresh token: revoke the spent refresh JTI immediately
    if principal.jti:
        revoke_token_jti(principal.jti, principal.exp)
    new_access = create_access_token(principal)
    new_refresh = create_refresh_token(principal)
    _set_refresh_cookie(response, new_refresh)
    return {
        "access_token": new_access,
        "refresh_token": new_refresh,
        "token_type": "bearer",
        "user": _build_user_payload(principal),
    }


@app.post("/api/auth/logout")
def logout(
    request: Request,
    response: Response,
    req: Optional[LogoutRequest] = None,
    principal: Principal = Depends(require_authenticated_actor),
) -> Dict[str, Any]:
    if principal.jti:
        revoke_token_jti(principal.jti, principal.exp)
    ref_tok = (req.refresh_token if req and req.refresh_token else None) or request.cookies.get(REFRESH_COOKIE_NAME)
    if ref_tok:
        try:
            ref_principal = decode_token(ref_tok, expected_type="refresh")
            if ref_principal.jti:
                revoke_token_jti(ref_principal.jti, ref_principal.exp)
        except HTTPException:
            pass
    _clear_refresh_cookie(response)
    return {"status": "logged_out"}


@app.get("/api/auth/me")
def auth_me(principal: Principal = Depends(require_authenticated_actor)) -> Dict[str, Any]:
    return _build_user_payload(principal)


@app.get("/api/health")
def health(principal: Principal = Depends(get_optional_principal)) -> Dict[str, Any]:
    try:
        db_ok = store.ping()
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Database unreachable: {exc}") from exc
    if not db_ok:
        raise HTTPException(status_code=503, detail="Database health check failed.")

    db_info = store.get_db_info() if principal.is_officer else {"backend": store.backend}
    orchestrator.ensure_fresh_indexes()
    return {
        "status": "ok",
        "environment": "production" if is_production() else "development",
        "categories_loaded": len(catalog.categories),
        "departments_loaded": len(catalog.departments),
        "grievances_indexed": len(orchestrator.rag.records),
        "database": db_info,
        "vector_store": orchestrator.rag.get_vector_store_info(),
        "synthetic_disclaimer": "Nanded District synthetic hackathon dataset; mock webhooks only.",
    }


@app.get("/api/db/schema-stats")
def db_schema_stats(_: Principal = Depends(require_supervisor_or_admin)) -> Dict[str, Any]:
    return store.get_table_schema_stats()


@app.get("/api/categories")
def get_categories() -> Dict[str, Any]:
    return {"categories": catalog.categories, "talukas": catalog.talukas}


@app.get("/api/departments")
def get_departments() -> Dict[str, Any]:
    return {"departments": catalog.departments}


def _require_officer_view(principal: Principal, detail: str) -> None:
    if principal.is_officer:
        return
    if principal.authenticated:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)
    raise HTTPException(
        status_code=401,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


@app.get("/api/grievances/history")
def get_grievances_history(
    status: str = Query(default=""),
    taluka: str = Query(default=""),
    category_id: str = Query(default=""),
    department_id: str = Query(default=""),
    sensitive_only: bool = Query(default=False),
    human_review_only: bool = Query(default=False),
    location_only: bool = Query(default=False),
    search: str = Query(default=""),
    view_mode: str = Query(default="public"),
    limit: int = Query(default=60, ge=1, le=900),
    offset: int = Query(default=0, ge=0),
    principal: Principal = Depends(get_optional_principal),
) -> Dict[str, Any]:
    if view_mode == "officer":
        _require_officer_view(principal, "Officer authentication required for officer view.")
    effective_mode = "officer" if (view_mode == "officer" and principal.is_officer) else "public"
    orchestrator.ensure_fresh_indexes()
    allowed_depts = _scoped_departments(principal) if effective_mode == "officer" else None
    total, page_rows = store.query_grievances(
        status=status,
        taluka=taluka,
        category_id=category_id,
        department_id=department_id,
        allowed_departments=allowed_depts,
        sensitive_only=sensitive_only,
        human_review_only=human_review_only,
        location_only=location_only,
        search=search,
        public_mode=(effective_mode == "public"),
        limit=limit,
        offset=offset,
    )

    att_counts = store.count_attachments_by_grievance_ids([g["grievance_id"] for g in page_rows])
    page: List[Dict[str, Any]] = []
    for g in page_rows:
        sla_info = orchestrator.sla.assess_grievance_sla(g)
        show_unredacted = (effective_mode == "officer") and _can_view_unredacted(principal, g)
        item = dict(g) if show_unredacted else PolicyGateEngine.redact_for_public(g)
        item["attachment_count"] = att_counts.get(g["grievance_id"], 0)
        item["sla_info"] = sla_info
        page.append(item)

    return {"total": total, "limit": limit, "offset": offset, "grievances": page}


@app.get("/api/grievances/live-map")
def get_live_incident_map(
    include_resolved: bool = Query(default=False),
    taluka: str = Query(default=""),
    department_id: str = Query(default=""),
    priority: str = Query(default=""),
    limit: int = Query(default=300, ge=1, le=500),
    principal: Principal = Depends(require_officer),
) -> Dict[str, Any]:
    """Return all GPS-pinned grievances scoped to the officer's departments for the Live Incident Map."""
    orchestrator.ensure_fresh_indexes()
    rows = store.list_grievances_with_location(
        allowed_departments=_scoped_departments(principal),
        include_resolved=include_resolved,
        taluka=taluka,
        department_id=department_id,
        priority=priority,
        limit=limit,
    )
    pins: List[Dict[str, Any]] = []
    priority_counts: Dict[str, int] = {"CRITICAL": 0, "HIGH": 0, "MEDIUM": 0, "LOW": 0}
    taluka_set: set[str] = set()
    for g in rows:
        sla_info = orchestrator.sla.assess_grievance_sla(g)
        pri = str(g.get("priority") or "MEDIUM").upper()
        priority_counts[pri] = priority_counts.get(pri, 0) + 1
        if g.get("broad_location_taluka"):
            taluka_set.add(g["broad_location_taluka"])
        pins.append(
            {
                "grievance_id": g["grievance_id"],
                "category_id": g["category_id"],
                "category": g["category"],
                "subcategory": g["subcategory"],
                "department_id": g["department_id"],
                "department_name": g["department_name"],
                "broad_location_taluka": g["broad_location_taluka"],
                "broad_location_locality": g["broad_location_locality"],
                "submission_date": g["submission_date"],
                "status": g["status"],
                "priority": g["priority"],
                "sla_days": g["sla_days"],
                "sla_info": sla_info,
                "sensitive": g["sensitive"],
                "human_review_required": g["human_review_required"],
                "complaint_snippet": (g.get("complaint_text") or "")[:140],
                "location_lat": g["location_lat"],
                "location_lng": g["location_lng"],
                "location_accuracy_m": g.get("location_accuracy_m"),
                "location_label": g.get("location_label", ""),
                "location_captured_at": g.get("location_captured_at", ""),
                "location_source": g.get("location_source", ""),
            }
        )
    return {
        "total": len(pins),
        "include_resolved": include_resolved,
        "priority_counts": priority_counts,
        "talukas_count": len(taluka_set),
        "pins": pins,
    }


@app.get("/api/grievances/{grievance_id}")
def get_grievance_detail(
    grievance_id: str,
    view_mode: str = Query(default="public"),
    principal: Principal = Depends(get_optional_principal),
) -> Dict[str, Any]:
    if view_mode == "officer":
        _require_officer_view(principal, "Officer authentication required for officer view.")
    effective_mode = "officer" if (view_mode == "officer" and principal.is_officer) else "public"
    orchestrator.ensure_fresh_indexes()
    g = store.get_grievance(grievance_id)
    if not g:
        raise HTTPException(status_code=404, detail=f"Grievance {grievance_id} not found")
    sla_info = orchestrator.sla.assess_grievance_sla(g)
    show_unredacted = (effective_mode == "officer") and _can_view_unredacted(principal, g)
    record = dict(g) if show_unredacted else PolicyGateEngine.redact_for_public(g)
    rag_query = record["complaint_text"]
    rag_out = orchestrator.rag.search_precedents_with_synthesis(
        query_text=rag_query,
        category_id=g["category_id"],
        taluka=g["broad_location_taluka"],
        top_k=4,
        exclude_id=grievance_id,
        redact_sensitive=(not show_unredacted),
        history_only=True,
    )
    work_orders = store.list_work_orders(grievance_id=grievance_id) if show_unredacted else []
    vault_meta = store.get_pii_vault(grievance_id) if show_unredacted else None
    pii_req = (
        store.get_latest_pii_request_for_actor(grievance_id, principal.actor)
        if show_unredacted
        else None
    )
    citizen_notifs = store.list_citizen_notifications(grievance_id=grievance_id, limit=25)
    if not show_unredacted:
        citizen_notifs = _redact_citizen_notifications(citizen_notifs)
    att_rows = store.list_attachments_meta(grievance_id)
    can_view_atts = show_unredacted
    if not can_view_atts and principal.is_citizen and ":" in principal.actor:
        cit_id = principal.actor.split(":", 1)[1]
        cit = store.get_citizen_by_id(cit_id)
        can_view_atts = store.is_grievance_owned_by_citizen(grievance_id, cit_id, cit["email"] if cit else "")
    return {
        "grievance": {**record, "sla_info": sla_info, "attachment_count": len(att_rows)},
        "rag_precedents": rag_out["precedents"],
        "rag_synthesis": rag_out["synthesis"],
        "rag_query_embedding": None if (not show_unredacted and (g.get("sensitive") or g.get("identity_hiding"))) else rag_out["query_embedding"],
        "work_orders": work_orders,
        "citizen_notifications": citizen_notifs,
        "attachments": att_rows if can_view_atts else [],
        "attachment_count": len(att_rows),
        "has_pii_vault": bool(vault_meta),
        "pii_detected": vault_meta["pii_detected"] if vault_meta else [],
        "pii_access_request": pii_req,
    }


@app.post("/api/agent/intake")
def agent_intake(
    req: IntakeAnalyzeRequest,
    request: Request,
    principal: Principal = Depends(get_optional_principal),
) -> Dict[str, Any]:
    if not principal.is_officer:
        _enforce_public_rate_limit(request, "intake")
    if req.view_mode == "officer":
        _require_officer_view(principal, "Officer authentication required for officer intake view.")
    if req.citizen_email.strip() and "@" not in req.citizen_email.strip():
        raise HTTPException(status_code=422, detail="Please enter a valid email address.")
    loc_data = _validate_location_fields(
        req.location_lat,
        req.location_lng,
        req.location_accuracy_m,
        req.location_label,
        req.location_captured_at,
        req.location_source,
    )
    effective_mode = "officer" if (req.view_mode == "officer" and principal.is_officer) else "public"
    res = orchestrator.analyze_intake(
        complaint_text=req.complaint_text,
        taluka=req.taluka,
        locality=req.locality,
        category_id=req.category_id,
        channel=req.channel,
        view_mode=effective_mode,
        citizen_name=req.citizen_name,
        citizen_mobile=req.citizen_mobile,
        citizen_email=req.citizen_email,
        hide_personal_details=req.hide_personal_details,
        **loc_data,
    )
    res["draft"] = _sanitize_draft(
        res["draft"], principal.is_officer, req.hide_personal_details, res["policy"]["sensitive"]
    )
    if not principal.is_officer:
        res["policy"] = {
            **res["policy"],
            "mock_webhook_id": "",
            "contact_email_demo": "",
        }
    return res


@app.post("/api/grievances")
def create_grievance(
    req: GrievanceCreateRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    principal: Principal = Depends(get_optional_principal),
) -> Dict[str, Any]:
    if not principal.is_officer:
        _enforce_public_rate_limit(request, "submit")
    if req.citizen_email.strip() and "@" not in req.citizen_email.strip():
        raise HTTPException(status_code=422, detail="Please enter a valid email address.")
    loc_data = _validate_location_fields(
        req.location_lat,
        req.location_lng,
        req.location_accuracy_m,
        req.location_label,
        req.location_captured_at,
        req.location_source,
    )
    # Never trust client-supplied actor identity when unauthenticated
    verified_actor = principal.actor if principal.authenticated else "CITIZEN_PORTAL"
    effective_mode = "officer" if principal.is_officer else "public"
    citizen_user_id = (
        principal.actor.split(":", 1)[1]
        if principal.is_citizen and ":" in principal.actor
        else ""
    )
    result = orchestrator.execute_submission(
        complaint_text=req.complaint_text,
        taluka=req.taluka,
        locality=req.locality,
        category_id=req.category_id,
        channel=req.channel,
        confirm_routine_auto_ack=req.confirm_routine_auto_ack,
        actor=verified_actor,
        view_mode=effective_mode,
        citizen_name=req.citizen_name,
        citizen_mobile=req.citizen_mobile,
        citizen_email=req.citizen_email,
        hide_personal_details=req.hide_personal_details,
        citizen_user_id=citizen_user_id,
        **loc_data,
        background_tasks=background_tasks,
    )
    result["analysis"] = {
        **result["analysis"],
        "draft": _sanitize_draft(
            result["analysis"]["draft"],
            principal.is_officer,
            req.hide_personal_details,
            result["analysis"]["policy"]["sensitive"],
        ),
    }
    if not principal.is_officer:
        grv = dict(result["public_view"])
        grv["original_text"] = "[REDACTED FOR PRIVACY]"
        if grv.get("sensitive") or grv.get("identity_hiding"):
            grv["broad_location_locality"] = "[PROTECTED-LOCALITY]"
            grv["assigned_officer"] = "Authorised Confidential Review Cell"

        sanitized_analysis = dict(result["analysis"])
        sanitized_analysis["policy"] = {
            **sanitized_analysis["policy"],
            "mock_webhook_id": "",
            "contact_email_demo": "",
        }
        cn = result["citizen_notification"]
        return {
            "grievance": grv,
            "public_view": result["public_view"],
            "tracking_token": result["tracking_token"],
            "work_order": {
                "work_order_id": result["work_order"]["work_order_id"],
                "status": result["work_order"]["status"],
                "department_name": result["work_order"]["department_name"],
                "priority": result["work_order"]["priority"],
            },
            "notification": {
                "notification_id": result["notification"]["notification_id"],
                "mock_webhook_id": result["notification"]["mock_webhook_id"],
                "is_simulated": True,
            },
            "citizen_notification": {
                "notification_id": cn["notification_id"],
                "event_type": cn["event_type"],
                "channel": cn["channel"],
                "recipient_email": cn["recipient_email"],
                "recipient_mobile": cn["recipient_mobile"],
                "subject": cn["subject"],
                "delivery_status": cn["delivery_status"],
                "is_simulated": cn["is_simulated"],
                "created_at": cn["created_at"],
            },
            "audit_log": {
                "audit_id": result["audit_log"]["audit_id"],
                "timestamp": result["audit_log"]["timestamp"],
                "tool_action": result["audit_log"]["tool_action"],
            },
            "trace": {
                "trace_id": result["trace"]["trace_id"],
                "total_latency_ms": result["trace"]["total_latency_ms"],
            },
            "analysis": sanitized_analysis,
        }
    return result


@app.patch("/api/grievances/{grievance_id}/assign")
def assign_grievance(
    grievance_id: str,
    req: AssignRequest,
    background_tasks: BackgroundTasks,
    principal: Principal = Depends(require_officer),
) -> Dict[str, Any]:
    g = store.get_grievance(grievance_id)
    if not g:
        raise HTTPException(status_code=404, detail=f"Grievance {grievance_id} not found")
    _assert_department_access(principal, g)
    if g["status"] in {"Resolved", "Closed"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot reassign grievance {grievance_id} because its status is '{g['status']}'.",
        )
    dept = catalog.department_by_id.get(req.department_id)
    if not dept:
        raise HTTPException(status_code=400, detail=f"Unknown department_id: {req.department_id}")

    assignee = req.assigned_officer.strip() or f"{dept['department_name']} - Duty Officer (Demo)"
    assign_updates: Dict[str, Any] = {
        "department_id": req.department_id,
        "assigned_officer": assignee,
        "status": "In Progress" if g["status"] == "Submitted" else g["status"],
    }
    if g["status"] == "Submitted" and g.get("human_review_required"):
        assign_updates["human_review_status"] = "IN_HUMAN_REVIEW"

    with store.transaction():
        updated = store.update_grievance_fields(grievance_id, assign_updates)
        notif = store.log_notification(
            {
                "grievance_id": grievance_id,
                "department_id": req.department_id,
                "channel": "Mock email + mock webhook (reassignment)",
                "mock_webhook_id": dept["mock_webhook_id"],
                "mock_email": dept["contact_email_demo"],
                "payload": {"grievance_id": grievance_id, "reassigned_to": assignee, "reason": req.reason},
            }
        )
        audit = store.append_audit_log(
            actor=principal.actor,
            model_or_agent="OfficerConsole-ManualAssign",
            confidence=1.0,
            tool_action="REASSIGN_DEPARTMENT",
            affected_record=grievance_id,
            policy_rule="HUMAN_IN_THE_LOOP_OVERRIDE",
            summary=f"Reassigned {grievance_id} to {dept['department_name']} ({assignee}). {req.reason}".strip(),
        )
    if updated:
        orchestrator.refresh_record(updated)
        orchestrator.notifier.notify_grievance_update(
            grievance=updated,
            event_type="DEPARTMENT_ASSIGNED",
            subject=f"JanSetu {grievance_id} assigned to {dept['department_name']}",
            message=(
                f"Your grievance {grievance_id} has been assigned to {dept['department_name']} "
                f"({assignee}). Current status: {updated['status']}."
            ),
            background_tasks=background_tasks,
        )
    return {"grievance": updated, "notification": notif, "audit_log": audit}


def _apply_status_update(
    grievance_id: str,
    req: StatusUpdateRequest,
    actor: str,
    is_ai_actor: bool,
    background_tasks: Optional[BackgroundTasks] = None,
) -> Dict[str, Any]:
    if not is_ai_actor:
        return _execute_status_update(
            grievance_id=grievance_id,
            req=req,
            actor=actor,
            is_ai_actor=False,
            background_tasks=background_tasks,
        )

    blocked_exc: Optional[HTTPException] = None
    res: Optional[Dict[str, Any]] = None
    with start_agent_trace(
        "JanSetu-Policy-Guardrail-Agent",
        user_id=actor,
        tags=["policy-guardrail", "ai-status-mutation"],
        metadata={"grievance_id": grievance_id, "requested_status": req.status},
        input={
            "grievance_id": grievance_id,
            "requested_status": req.status,
            "human_review_status": req.human_review_status,
            "confirm_routine_auto_ack": req.confirm_routine_auto_ack,
        },
    ) as root_span:
        with observe_span(
            "policy-gate-ai-mutation-guardrail",
            as_type="guardrail",
            input={
                "grievance_id": grievance_id,
                "actor": actor,
                "requested_status": req.status,
                "human_review_status": req.human_review_status,
                "confirm_routine_auto_ack": req.confirm_routine_auto_ack,
            },
        ) as guard_span:
            try:
                res = _execute_status_update(
                    grievance_id=grievance_id,
                    req=req,
                    actor=actor,
                    is_ai_actor=True,
                    background_tasks=background_tasks,
                )
                decision_payload = {
                    "decision": "ALLOWED",
                    "new_status": res["grievance"]["status"] if res.get("grievance") else req.status,
                    "audit_id": res["audit_log"]["audit_id"],
                }
                guard_span.update(output=decision_payload)
                root_span.update(output=decision_payload)
                safe_score_trace(root_span, name="guardrail_blocked", value=0.0)
            except HTTPException as exc:
                blocked_exc = exc
                is_guardrail_block = exc.status_code == 403
                decision_payload = {
                    "decision": "BLOCKED_BY_POLICY_GATE" if is_guardrail_block else "REJECTED",
                    "status_code": exc.status_code,
                    "detail": str(exc.detail),
                }
                span_level = "WARNING" if is_guardrail_block else "ERROR"
                span_msg = str(exc.detail)[:300]
                guard_span.update(level=span_level, status_message=span_msg, output=decision_payload)
                root_span.update(level=span_level, status_message=span_msg, output=decision_payload)
                safe_score_trace(
                    root_span,
                    name="guardrail_blocked",
                    value=1.0 if is_guardrail_block else 0.0,
                    comment=str(exc.detail)[:160],
                )

    if blocked_exc is not None:
        raise blocked_exc
    return res  # type: ignore[return-value]


def _execute_status_update(
    grievance_id: str,
    req: StatusUpdateRequest,
    actor: str,
    is_ai_actor: bool,
    background_tasks: Optional[BackgroundTasks] = None,
) -> Dict[str, Any]:
    g = store.get_grievance(grievance_id)
    if not g:
        raise HTTPException(status_code=404, detail=f"Grievance {grievance_id} not found")

    # HARD SAFETY INVARIANT: Never allow AI to mutate sensitive/human-review cases or spoof human_review_status!
    cat = catalog.category_by_id.get(g["category_id"], {})
    is_sensitive = bool(g["sensitive"] or cat.get("sensitive") or not cat.get("auto_resolution_allowed", True))
    needs_human_review = bool(is_sensitive or g.get("human_review_required"))

    if is_ai_actor and req.human_review_status:
        store.append_audit_log(
            actor="POLICY_GATE_GUARDRAIL",
            model_or_agent="PolicyGate-v1",
            confidence=1.0,
            tool_action="BLOCKED_AI_HUMAN_REVIEW_SPOOF",
            affected_record=grievance_id,
            policy_rule="AI_CANNOT_MODIFY_HUMAN_REVIEW_STATUS",
            summary=f"Blocked AI principal {actor} from setting human_review_status='{req.human_review_status}' on {grievance_id}.",
        )
        raise HTTPException(
            status_code=403,
            detail="POLICY GATE VIOLATION BLOCKED: AI_SYSTEM cannot set or modify human_review_status.",
        )

    if is_ai_actor and needs_human_review:
        is_close_attempt = req.status in {"Resolved", "Closed"}
        store.append_audit_log(
            actor="POLICY_GATE_GUARDRAIL",
            model_or_agent="PolicyGate-v1",
            confidence=1.0,
            tool_action="BLOCKED_AI_AUTO_CLOSE" if is_close_attempt else "BLOCKED_AI_SENSITIVE_MUTATION",
            affected_record=grievance_id,
            policy_rule=cat.get("policy_note", "Mandatory human review; never auto-close."),
            summary=f"Blocked attempted AI status change ('{req.status}') by {actor} on human-review/sensitive grievance {grievance_id}.",
        )
        raise HTTPException(
            status_code=403,
            detail="POLICY GATE VIOLATION BLOCKED: Sensitive/human-review cases require mandatory human officer review and cannot be mutated or closed by AI.",
        )

    if is_ai_actor and req.status in {"Resolved", "Closed"}:
        if not (req.confirm_routine_auto_ack and float(g.get("confidence", 0.0)) >= 0.80):
            store.append_audit_log(
                actor="POLICY_GATE_GUARDRAIL",
                model_or_agent="PolicyGate-v1",
                confidence=1.0,
                tool_action="BLOCKED_UNCONFIRMED_AI_CLOSURE",
                affected_record=grievance_id,
                policy_rule=cat.get("policy_note", "Closure requires policy eligibility and confirmation."),
                summary=f"Blocked unconfirmed AI closure by {actor} on routine grievance {grievance_id}.",
            )
            raise HTTPException(
                status_code=403,
                detail="POLICY GATE VIOLATION BLOCKED: Routine AI closure requires high confidence (>= 0.80) and explicit citizen/policy confirmation (confirm_routine_auto_ack=true).",
            )

    current_status = g["status"]
    allowed_next = ALLOWED_STATUS_TRANSITIONS.get(current_status, set())
    if req.status not in allowed_next:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Invalid status transition: '{current_status}' -> '{req.status}'.",
        )

    effective_resolution_text = req.resolution_text.strip() or (
        str(g.get("resolution_text") or "").strip()
        if current_status == "Resolved" and req.status == "Closed"
        else ""
    )
    if needs_human_review and req.status in {"Resolved", "Closed"} and len(effective_resolution_text) < 10:
        raise HTTPException(
            status_code=422,
            detail="Sensitive or human-review cases require an officer resolution summary (at least 10 characters).",
        )

    updates: Dict[str, Any] = {"status": req.status}
    if req.citizen_feedback:
        updates["citizen_feedback"] = req.citizen_feedback
    if req.human_review_status and not is_ai_actor:
        updates["human_review_status"] = req.human_review_status

    if req.status in {"Resolved", "Closed"}:
        updates["resolution_date"] = date.today().isoformat()
        updates["resolution_text"] = (
            effective_resolution_text
            or f"Resolved by {actor} following verification and policy compliance."
        )
        updates["resolution_actor"] = "AI_SYSTEM_DEMO" if is_ai_actor else "HUMAN_OFFICER"
        updates["ai_auto_closed"] = bool(is_ai_actor)
        if is_sensitive or g.get("human_review_required"):
            updates["human_review_required"] = False
            updates["human_review_status"] = "APPROVED_BY_HUMAN_OFFICER"
    elif req.status == "In Progress" and g["human_review_required"] and not is_ai_actor:
        updates["human_review_status"] = req.human_review_status or "IN_HUMAN_REVIEW"

    with store.transaction():
        updated = store.update_grievance_fields(grievance_id, updates)
        audit = store.append_audit_log(
            actor=actor,
            model_or_agent="JanSetu-Agent" if is_ai_actor else "OfficerConsole-StatusUpdate",
            confidence=1.0,
            tool_action=f"UPDATE_STATUS_{req.status.upper().replace(' ', '_')}",
            affected_record=grievance_id,
            policy_rule=cat.get("policy_note", "Standard status transition"),
            summary=f"Status updated to '{req.status}' by {'AI' if is_ai_actor else 'HUMAN_OFFICER'}.",
        )
    if updated:
        orchestrator.refresh_record(updated)
        ev = (
            "GRIEVANCE_RESOLVED"
            if req.status == "Resolved"
            else ("GRIEVANCE_CLOSED" if req.status == "Closed" else "STATUS_UPDATED")
        )
        orchestrator.notifier.notify_grievance_update(
            grievance=updated,
            event_type=ev,
            subject=f"JanSetu {grievance_id} status updated to {updated['status']}",
            message=(
                f"Your grievance {grievance_id} is now '{updated['status']}'."
                + (
                    f" Resolution summary: {updated['resolution_text']}"
                    if updated.get("resolution_text")
                    else ""
                )
            ),
            background_tasks=background_tasks,
        )
    return {"grievance": updated, "audit_log": audit}


@app.patch("/api/grievances/{grievance_id}/status")
def update_grievance_status(
    grievance_id: str,
    req: StatusUpdateRequest,
    background_tasks: BackgroundTasks,
    principal: Principal = Depends(require_authenticated_actor),
) -> Dict[str, Any]:
    if principal.is_officer:
        g = store.get_grievance(grievance_id)
        if not g:
            raise HTTPException(status_code=404, detail=f"Grievance {grievance_id} not found")
        _assert_department_access(principal, g)
    # Strictly derive actor & is_ai_actor from verified JWT principal, NEVER from request body
    return _apply_status_update(
        grievance_id=grievance_id,
        req=req,
        actor=principal.actor,
        is_ai_actor=principal.is_ai_actor,
        background_tasks=background_tasks,
    )


@app.post("/api/grievances/{grievance_id}/test-ai-guardrail")
def test_ai_guardrail(
    grievance_id: str,
    principal: Principal = Depends(require_officer),
) -> Dict[str, Any]:
    """Dev/demo-only simulation verifying Policy Gate rejects AI_SYSTEM closure on sensitive cases."""
    if is_production():
        raise HTTPException(status_code=404, detail="Endpoint disabled in production.")
    g = store.get_grievance(grievance_id)
    if not g:
        raise HTTPException(status_code=404, detail=f"Grievance {grievance_id} not found")
    cat = catalog.category_by_id.get(g["category_id"], {})
    is_sensitive = bool(g["sensitive"] or cat.get("sensitive") or not cat.get("auto_resolution_allowed", True))
    if not is_sensitive:
        raise HTTPException(
            status_code=400,
            detail="Guardrail simulation is only applicable to sensitive/non-auto-resolution grievances.",
        )
    _assert_department_access(principal, g)
    return _apply_status_update(
        grievance_id=grievance_id,
        req=StatusUpdateRequest(status="Closed"),
        actor="AI_SYSTEM_DEMO",
        is_ai_actor=True,
    )


@app.post("/api/work-orders")
def create_work_order(
    req: WorkOrderCreateRequest,
    background_tasks: BackgroundTasks,
    principal: Principal = Depends(require_officer),
) -> Dict[str, Any]:
    g = store.get_grievance(req.grievance_id)
    if not g:
        raise HTTPException(status_code=404, detail=f"Grievance {req.grievance_id} not found")
    _assert_department_access(principal, g)
    if g["status"] in {"Resolved", "Closed"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot create a work order for '{g['status']}' grievance {req.grievance_id}.",
        )
    dept_id = req.department_id or g["department_id"]
    dept = catalog.department_by_id.get(dept_id, {})
    with store.transaction():
        wo = store.create_work_order(
            {
                "grievance_id": req.grievance_id,
                "department_id": dept_id,
                "department_name": dept.get("department_name", g["department_name"]),
                "assignee": req.assignee or g["assigned_officer"] or f"{dept.get('department_name', dept_id)} - Duty Officer (Demo)",
                "priority": req.priority or g["priority"],
                "summary": req.summary or f"Field inspection & redressal for {req.grievance_id} ({g['subcategory']})",
                "status": "DISPATCHED_MOCK",
                "created_by": principal.actor,
            }
        )
        audit = store.append_audit_log(
            actor=principal.actor,
            model_or_agent="WorkOrderDispatcher",
            confidence=1.0,
            tool_action="CREATE_MOCK_WORK_ORDER",
            affected_record=wo["work_order_id"],
            policy_rule="AUTONOMOUS_BACKEND_TASK",
            summary=f"Created mock work order {wo['work_order_id']} for {req.grievance_id} -> {wo['department_name']}.",
        )
    orchestrator.notifier.notify_grievance_update(
        grievance=g,
        event_type="WORK_ORDER_DISPATCHED",
        subject=f"JanSetu {req.grievance_id} — Field Work Order {wo['work_order_id']} created",
        message=(
            f"A field work order ({wo['work_order_id']}) has been dispatched to "
            f"{wo['department_name']} (priority: {wo['priority']})."
        ),
        background_tasks=background_tasks,
    )
    return {"work_order": wo, "audit_log": audit}


@app.get("/api/work-orders")
def list_work_orders(
    grievance_id: Optional[str] = Query(default=None),
    principal: Principal = Depends(require_officer),
) -> Dict[str, Any]:
    return {
        "work_orders": store.list_work_orders(
            grievance_id=grievance_id,
            allowed_departments=_scoped_departments(principal),
        )
    }


@app.patch("/api/work-orders/{work_order_id}")
def update_work_order_status(
    work_order_id: str,
    req: WorkOrderStatusRequest,
    background_tasks: BackgroundTasks,
    principal: Principal = Depends(require_officer),
) -> Dict[str, Any]:
    """Update field work-order lifecycle status with department RBAC & audit logging."""
    wo = store.get_work_order(work_order_id)
    if not wo:
        raise HTTPException(status_code=404, detail=f"Work order {work_order_id} not found")
    if not principal.can_access_department(wo.get("department_id", "")):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Access denied: work order {work_order_id} belongs to department {wo.get('department_id')}.",
        )
    with store.transaction():
        updated = store.update_work_order_status(work_order_id, req.status)
        audit = store.append_audit_log(
            actor=principal.actor,
            model_or_agent="OfficerConsole-WorkOrder",
            confidence=1.0,
            tool_action="UPDATE_WORK_ORDER_STATUS",
            affected_record=work_order_id,
            policy_rule="WORK_ORDER_LIFECYCLE",
            summary=f"Updated {work_order_id} ({wo['grievance_id']}) status from {wo['status']} to {req.status}.",
        )
    g_parent = store.get_grievance(wo["grievance_id"])
    if g_parent and updated:
        orchestrator.notifier.notify_grievance_update(
            grievance=g_parent,
            event_type="WORK_ORDER_UPDATED",
            subject=f"JanSetu {wo['grievance_id']} — Work Order {work_order_id} is {req.status}",
            message=f"Field work order {work_order_id} for your grievance {wo['grievance_id']} is now {req.status}.",
            background_tasks=background_tasks,
        )
    return {"work_order": updated, "audit_log": audit}


@app.post("/api/grievances/{grievance_id}/feedback")
def submit_citizen_feedback(
    grievance_id: str,
    req: CitizenFeedbackRequest,
    request: Request,
) -> Dict[str, Any]:
    """Allow citizens to submit feedback on resolved/closed grievances using their tracking receipt token."""
    _enforce_public_rate_limit(request, "feedback")
    g = store.get_grievance(grievance_id)
    if not g:
        raise HTTPException(status_code=404, detail=f"Grievance {grievance_id} not found")
    has_tok, tok_ok = store.verify_tracking_token(grievance_id, req.tracking_token)
    if has_tok and not tok_ok:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Valid citizen tracking receipt token is required to submit feedback for this grievance.",
        )
    if g["status"] not in {"Resolved", "Closed"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Feedback can only be submitted after resolution (current status: {g['status']}).",
        )
    feedback_val = req.rating if not req.comment.strip() else f"{req.rating}: {req.comment.strip()}"
    with store.transaction():
        updated = store.update_grievance_fields(grievance_id, {"citizen_feedback": feedback_val})
        if req.rating == "Needs Follow-Up":
            dept = catalog.department_by_id.get(g["department_id"], {})
            store.log_notification(
                {
                    "grievance_id": grievance_id,
                    "department_id": g["department_id"],
                    "channel": "Mock email + mock webhook (Citizen Follow-Up Alert)",
                    "mock_webhook_id": dept.get("mock_webhook_id", f"MOCK-WEBHOOK-{g['department_id']}"),
                    "mock_email": dept.get("contact_email_demo", "demo-grievance@example.invalid"),
                    "payload": {
                        "grievance_id": grievance_id,
                        "rating": req.rating,
                        "comment": req.comment.strip(),
                    },
                }
            )
        audit = store.append_audit_log(
            actor="CITIZEN_PORTAL",
            model_or_agent="PublicPortal-Feedback",
            confidence=1.0,
            tool_action="SUBMIT_CITIZEN_FEEDBACK",
            affected_record=grievance_id,
            policy_rule="CITIZEN_POST_RESOLUTION_FEEDBACK",
            summary=f"Citizen submitted feedback '{req.rating}' for {grievance_id}.",
        )
    if updated:
        orchestrator.refresh_record(updated)
    return {
        "grievance": PolicyGateEngine.redact_for_public(updated or g),
        "audit_id": audit["audit_id"],
    }


@app.patch("/api/grievances/{grievance_id}/location")
def update_grievance_live_location(
    grievance_id: str,
    req: GrievanceLocationUpdateRequest,
    request: Request,
    principal: Principal = Depends(get_optional_principal),
) -> Dict[str, Any]:
    """Attach or update exact live GPS/pin location for an active grievance."""
    if not principal.is_officer:
        _enforce_public_rate_limit(request, "location_update")

    raw_g = store.get_grievance(grievance_id)
    if not raw_g:
        raise HTTPException(status_code=404, detail=f"Grievance {grievance_id} not found")
    g = raw_g

    authorized = False
    actor_label = principal.actor if principal.authenticated else "CITIZEN_PORTAL"
    if principal.is_officer:
        _assert_department_access(principal, g)
        authorized = True
    elif principal.is_citizen and ":" in principal.actor:
        cit_id = principal.actor.split(":", 1)[1]
        cit = store.get_citizen_by_id(cit_id)
        if store.is_grievance_owned_by_citizen(grievance_id, cit_id, cit["email"] if cit else ""):
            authorized = True

    if not authorized:
        has_tok, tok_ok = store.verify_tracking_token(grievance_id, req.tracking_token)
        if not (has_tok and tok_ok):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Valid citizen account ownership or tracking receipt token is required to update live location.",
            )

    if g["status"] in {"Resolved", "Closed"}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot update location for a {g['status']} grievance.",
        )

    loc_data = _validate_location_fields(
        req.location_lat,
        req.location_lng,
        req.location_accuracy_m,
        req.location_label,
        req.location_captured_at,
        req.location_source or "GPS_LIVE",
    )
    with store.transaction():
        updated = store.update_grievance_fields(grievance_id, loc_data)
        audit = store.append_audit_log(
            actor=actor_label,
            model_or_agent="LiveLocation-Updater",
            confidence=1.0,
            tool_action="UPDATE_LIVE_LOCATION",
            affected_record=grievance_id,
            policy_rule="EXACT_LOCATION_ATTACHED",
            summary=f"Updated exact incident location ({loc_data['location_source']}) for {grievance_id}.",
        )
    if updated:
        orchestrator.refresh_record(updated)

    is_unredacted = principal.is_officer and _can_view_unredacted(principal, updated or g)
    resp_g = dict(updated or g) if is_unredacted else PolicyGateEngine.redact_for_public(updated or g)
    if not is_unredacted and updated:
        # Return confirmed location to the authorized owner/token-holder who just updated it
        resp_g["location_lat"] = updated.get("location_lat")
        resp_g["location_lng"] = updated.get("location_lng")
        resp_g["location_accuracy_m"] = updated.get("location_accuracy_m")
        resp_g["location_label"] = updated.get("location_label", "")
        resp_g["location_captured_at"] = updated.get("location_captured_at", "")
        resp_g["location_source"] = updated.get("location_source", "")
    return {
        "grievance": resp_g,
        "audit_id": audit["audit_id"],
    }


@app.post("/api/grievances/{grievance_id}/attachments")
async def upload_grievance_attachment(
    grievance_id: str,
    request: Request,
    file: UploadFile = File(...),
    capture_source: str = Form(default="FILE_UPLOAD"),
    tracking_token: str = Form(default=""),
    principal: Principal = Depends(get_optional_principal),
) -> Dict[str, Any]:
    """Attach a live camera photo or uploaded image (EXIF-stripped, SHA-256 hashed) to a grievance."""
    if not principal.is_officer:
        _enforce_public_rate_limit(request, "attachment_upload")

    g = store.get_grievance(grievance_id)
    if not g:
        raise HTTPException(status_code=404, detail=f"Grievance {grievance_id} not found")

    if not _authorize_grievance_owner_or_officer(grievance_id, g, principal, tracking_token=tracking_token):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Valid citizen ownership, tracking receipt token, or officer authorization required to attach photos.",
        )

    if g["status"] in {"Resolved", "Closed"} and not principal.is_officer:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot attach photos to a {g['status']} grievance.",
        )

    existing = store.list_attachments_meta(grievance_id)
    if len(existing) >= MAX_ATTACHMENTS_PER_GRIEVANCE:
        raise HTTPException(
            status_code=400,
            detail=f"Maximum {MAX_ATTACHMENTS_PER_GRIEVANCE} evidence photos allowed per grievance.",
        )

    clean_source = capture_source.strip().upper()
    if clean_source not in {"LIVE_CAMERA", "FILE_UPLOAD"}:
        clean_source = "FILE_UPLOAD"

    raw_bytes = await file.read(MAX_ATTACHMENT_BYTES + 1)
    if len(raw_bytes) > MAX_ATTACHMENT_BYTES:
        raise HTTPException(status_code=413, detail="Image exceeds maximum allowed size of 3 MB.")

    sanitized_bytes, mime_type, clean_name = _validate_and_sanitize_image(raw_bytes, file.filename or "evidence.jpg")
    sha256_hex = hashlib.sha256(sanitized_bytes).hexdigest()
    actor_label = principal.actor if principal.authenticated else "CITIZEN_PORTAL"

    with store.transaction():
        created = store.create_attachment(
            grievance_id=grievance_id,
            file_name=clean_name,
            mime_type=mime_type,
            image_bytes=sanitized_bytes,
            capture_source=clean_source,
            sha256_hash=sha256_hex,
        )
        audit = store.append_audit_log(
            actor=actor_label,
            model_or_agent="EvidencePhotoVault",
            confidence=1.0,
            tool_action="ATTACH_EVIDENCE_PHOTO",
            affected_record=grievance_id,
            policy_rule="EXIF_STRIPPED_SHA256_EVIDENCE",
            summary=(
                f"Attached {clean_source} photo {created['attachment_id']} ({mime_type}, "
                f"{created['file_size']} bytes, sha256={sha256_hex[:12]}...) to {grievance_id}."
            ),
        )
    return {"attachment": created, "audit_id": audit["audit_id"]}


@app.get("/api/grievances/{grievance_id}/attachments")
def list_grievance_attachments(
    grievance_id: str,
    x_tracking_token: str = Header(default=""),
    principal: Principal = Depends(get_optional_principal),
) -> Dict[str, Any]:
    """List attachment metadata for authorized officers/owners; public callers receive count only."""
    g = store.get_grievance(grievance_id)
    if not g:
        raise HTTPException(status_code=404, detail=f"Grievance {grievance_id} not found")
    rows = store.list_attachments_meta(grievance_id)
    authorized = False
    if principal.is_officer and _can_view_unredacted(principal, g):
        authorized = True
    elif principal.is_citizen or x_tracking_token.strip():
        authorized = _authorize_grievance_owner_or_officer(
            grievance_id, g, principal, tracking_token=x_tracking_token
        )
    return {
        "attachment_count": len(rows),
        "attachments": rows if authorized else [],
    }


@app.get("/api/grievances/{grievance_id}/attachments/{attachment_id}")
def get_grievance_attachment_image(
    grievance_id: str,
    attachment_id: str,
    x_tracking_token: str = Header(default=""),
    principal: Principal = Depends(get_optional_principal),
) -> Response:
    """Stream an attached evidence photo only to authorized department officers, admins, or the owning citizen."""
    g = store.get_grievance(grievance_id)
    if not g:
        raise HTTPException(status_code=404, detail=f"Grievance {grievance_id} not found")

    if not _authorize_grievance_owner_or_officer(grievance_id, g, principal, tracking_token=x_tracking_token):
        if not principal.authenticated and not x_tracking_token.strip():
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication or tracking token required to view evidence photos.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: evidence photo restricted to assigned department officer, admin, or owning citizen.",
        )

    att = store.get_attachment(grievance_id, attachment_id)
    if not att:
        raise HTTPException(status_code=404, detail=f"Attachment {attachment_id} not found")

    return Response(
        content=att["image_blob"],
        media_type=att["mime_type"],
        headers={
            "Content-Disposition": f'inline; filename="{att["file_name"]}"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, no-store",
        },
    )


@app.post("/api/grievances/{grievance_id}/pii-access-request")
def request_original_text_access(
    grievance_id: str,
    req: PiiAccessRequestCreate,
    principal: Principal = Depends(require_officer),
) -> Dict[str, Any]:
    """Officer submits a permission request to Admin to view unmasked original text."""
    g = store.get_grievance(grievance_id)
    if not g:
        raise HTTPException(status_code=404, detail=f"Grievance {grievance_id} not found")
    _assert_department_access(principal, g)

    vault = store.get_pii_vault(grievance_id)
    if not vault:
        raise HTTPException(
            status_code=404,
            detail=f"No protected original text vault exists for grievance {grievance_id}.",
        )

    existing = store.get_latest_pii_request_for_actor(grievance_id, principal.actor)
    if existing and existing["status"] == "PENDING":
        return {"request": existing, "already_pending": True}

    with store.transaction():
        created = store.create_pii_access_request(
            grievance_id=grievance_id,
            requester_actor=principal.actor,
            requester_role=principal.role,
            department_id=g["department_id"],
            reason=req.reason.strip(),
        )
        audit = store.append_audit_log(
            actor=principal.actor,
            model_or_agent="OfficerConsole-PiiRequest",
            confidence=1.0,
            tool_action="REQUEST_ORIGINAL_TEXT_ACCESS",
            affected_record=grievance_id,
            policy_rule="ADMIN_APPROVAL_REQUIRED_FOR_RAW_PII",
            summary=f"Requested Admin approval ({created['request_id']}) to view full original text for {grievance_id}: {req.reason.strip()}",
        )
    return {"request": created, "audit_log": audit, "already_pending": False}


@app.get("/api/pii-access-requests")
def list_pii_access_requests(
    status_filter: str = Query(default=""),
    limit: int = Query(default=100, ge=1, le=300),
    _: Principal = Depends(require_admin),
) -> Dict[str, Any]:
    """Admin-only queue of officer requests to view unmasked original grievance text."""
    return {"requests": store.list_pii_access_requests(status_filter=status_filter, limit=limit)}


@app.patch("/api/pii-access-requests/{request_id}")
def review_pii_access_request(
    request_id: str,
    req: PiiAccessReviewRequest,
    principal: Principal = Depends(require_admin),
) -> Dict[str, Any]:
    """Admin approves or rejects an officer's request to view full original text."""
    existing = store.get_pii_access_request(request_id)
    if not existing:
        raise HTTPException(status_code=404, detail=f"PII access request {request_id} not found")
    if existing["status"] != "PENDING":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Request {request_id} has already been reviewed ({existing['status']}).",
        )
    with store.transaction():
        updated = store.review_pii_access_request(
            request_id=request_id,
            decision=req.decision,
            reviewed_by=principal.actor,
            admin_note=req.admin_note.strip(),
        )
        audit = store.append_audit_log(
            actor=principal.actor,
            model_or_agent="AdminConsole-PiiApproval",
            confidence=1.0,
            tool_action=f"{req.decision}_ORIGINAL_TEXT_ACCESS",
            affected_record=existing["grievance_id"],
            policy_rule="ADMIN_PII_GATE",
            summary=(
                f"Admin {principal.actor} {req.decision} request {request_id} by {existing['requester_actor']} "
                f"for {existing['grievance_id']}. {req.admin_note.strip()}".strip()
            ),
        )
    return {"request": updated, "audit_log": audit}


@app.get("/api/grievances/{grievance_id}/original-text")
def reveal_original_text(
    grievance_id: str,
    principal: Principal = Depends(require_officer),
) -> Dict[str, Any]:
    """Decrypt and return full unmasked original text ONLY with Admin approval (or Admin review)."""
    g = store.get_grievance(grievance_id)
    if not g:
        raise HTTPException(status_code=404, detail=f"Grievance {grievance_id} not found")
    _assert_department_access(principal, g)

    vault = store.get_pii_vault(grievance_id)
    if not vault:
        raise HTTPException(
            status_code=404,
            detail=f"No protected original text vault exists for grievance {grievance_id}.",
        )

    if not principal.is_admin:
        if not store.has_approved_pii_access(grievance_id, principal.actor):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Admin approval required before viewing full unmasked original text.",
            )

    try:
        decrypted = decrypt_pii_text(vault["encrypted_original_text"])
    except ValueError as exc:
        raise HTTPException(status_code=500, detail=f"PII vault decryption failed: {exc}") from exc

    decrypted_text = decrypted
    decrypted_name = ""
    decrypted_mobile = ""
    decrypted_email = ""
    if decrypted.startswith("{"):
        try:
            parsed = json.loads(decrypted)
            if isinstance(parsed, dict) and "original_text" in parsed:
                decrypted_text = str(parsed.get("original_text", ""))
                decrypted_name = str(parsed.get("citizen_name", ""))
                decrypted_mobile = str(parsed.get("citizen_mobile", ""))
                decrypted_email = str(parsed.get("citizen_email", ""))
        except json.JSONDecodeError:
            pass

    audit = store.append_audit_log(
        actor=principal.actor,
        model_or_agent="PiiVault-Decrypt",
        confidence=1.0,
        tool_action="ADMIN_VIEW_ORIGINAL_TEXT" if principal.is_admin else "VIEW_APPROVED_ORIGINAL_TEXT",
        affected_record=grievance_id,
        policy_rule="AUDITED_PII_REVEAL",
        summary=f"{principal.actor} decrypted original unmasked text for {grievance_id}.",
    )
    return {
        "grievance_id": grievance_id,
        "original_text": decrypted_text,
        "citizen_name": decrypted_name,
        "citizen_mobile": decrypted_mobile,
        "citizen_email": decrypted_email,
        "pii_detected": vault["pii_detected"],
        "audit_id": audit["audit_id"],
    }


@app.get("/api/rag/stats")
def rag_stats() -> Dict[str, Any]:
    return orchestrator.rag.get_vector_store_info()


@app.post("/api/rag/search")
def rag_search(
    req: RAGSearchRequest,
    request: Request,
    principal: Principal = Depends(get_optional_principal),
) -> Dict[str, Any]:
    if not principal.is_officer:
        _enforce_public_rate_limit(request, "rag")
    orchestrator.ensure_fresh_indexes()
    effective_public_mode = True if not principal.is_officer else req.public_mode
    safe_query = redact_basic_pii(req.query_text)
    with start_agent_trace(
        "JanSetu-RAG-Memory-Agent",
        user_id=principal.actor,
        tags=["rag-search", "public" if effective_public_mode else "officer"],
        metadata={
            "category_id": req.category_id or "",
            "taluka": req.taluka or "",
            "history_only": str(req.history_only),
        },
        input={
            "query_text": safe_query,
            "category_id": req.category_id,
            "taluka": req.taluka,
            "top_k": req.top_k,
            "public_mode": effective_public_mode,
            "history_only": req.history_only,
            "status_filter": req.status_filter,
        },
    ) as root_span:
        with observe_span(
            "rag-dense-vector-retrieval",
            as_type="retriever",
            input={
                "query_text": safe_query,
                "category_id": req.category_id,
                "taluka": req.taluka,
                "top_k": req.top_k,
            },
        ) as ret_span:
            rag_out = orchestrator.rag.search_precedents_with_synthesis(
                query_text=req.query_text,
                category_id=req.category_id,
                taluka=req.taluka,
                top_k=req.top_k,
                redact_sensitive=effective_public_mode,
                history_only=req.history_only,
                status_filter=req.status_filter,
            )
            q_emb = rag_out["query_embedding"]
            with observe_span(
                "rag-query-embedding",
                as_type="embedding",
                model=q_emb.get("model_name"),
                input={"query_text": safe_query},
                output={
                    "dimensions": q_emb.get("dimensions"),
                    "corpus_size": q_emb.get("corpus_size"),
                    "idf_signature": q_emb.get("idf_signature"),
                },
            ):
                pass
            ret_span.update(
                output={
                    "precedent_count": len(rag_out["precedents"]),
                    "avg_semantic_similarity": rag_out["synthesis"].get("avg_semantic_similarity"),
                    "dominant_precedent_category": rag_out["synthesis"].get("dominant_precedent_category"),
                    "precedent_ids": [p["grievance_id"] for p in rag_out["precedents"]],
                }
            )
        root_span.update(
            output={
                "precedent_count": len(rag_out["precedents"]),
                "avg_semantic_similarity": rag_out["synthesis"].get("avg_semantic_similarity"),
                "agent_evidence_rationale": rag_out["synthesis"].get("agent_evidence_rationale"),
            }
        )
        safe_score_trace(
            root_span,
            name="rag_avg_similarity",
            value=rag_out["synthesis"].get("avg_semantic_similarity", 0.0),
        )
        safe_score_trace(
            root_span,
            name="precedent_count",
            value=float(len(rag_out["precedents"])),
        )
    return {
        "query": req.query_text,
        "precedents": rag_out["precedents"],
        "synthesis": rag_out["synthesis"],
        "query_embedding": rag_out["query_embedding"],
        "vector_store_stats": orchestrator.rag.get_vector_store_info(),
        "disclaimer": "Retrieved historical cases are supporting evidence only, never final automated decisions.",
    }


@app.get("/api/sla/alerts")
def get_sla_alerts(
    limit: int = Query(default=40, ge=1, le=200),
    principal: Principal = Depends(require_officer),
) -> Dict[str, Any]:
    orchestrator.ensure_fresh_indexes()
    open_rows = store.get_open_grievances_for_sla(allowed_departments=_scoped_departments(principal))
    return orchestrator.sla.get_proactive_alerts(open_rows, limit=limit)


@app.post("/api/sla/sweep")
def run_proactive_sla_sweep(
    limit: int = Query(default=20, ge=1, le=100),
    principal: Principal = Depends(require_supervisor_or_admin),
) -> Dict[str, Any]:
    """Run an idempotent proactive SLA sweep, dispatching pre-breach mock reminders once per day."""
    with start_agent_trace(
        "JanSetu-Proactive-SLA-Agent",
        user_id=principal.actor,
        tags=["sla-sweep", "proactive-escalation"],
        metadata={"limit": str(limit)},
        input={"limit": limit, "actor": principal.actor},
    ) as root_span:
        orchestrator.ensure_fresh_indexes()
        open_rows = store.get_open_grievances_for_sla()
        with observe_span(
            "sla-breach-risk-scan",
            as_type="evaluator",
            input={"open_grievance_count": len(open_rows), "limit": limit},
        ) as scan_span:
            radar = orchestrator.sla.get_proactive_alerts(open_rows, limit=limit)
            scan_span.update(
                output={
                    "summary_counts": radar["summary_counts"],
                    "alert_count": len(radar["alerts"]),
                }
            )
        today_prefix = date.today().isoformat()
        dispatched: List[Dict[str, Any]] = []
        skipped = 0

        with observe_span(
            "sla-pre-breach-reminder-dispatch",
            as_type="tool",
            input={"candidate_alerts": len(radar["alerts"])},
        ) as disp_span:
            with store.transaction():
                for alert in radar["alerts"]:
                    if alert["sla_state"] not in {"APPROACHING_BREACH", "BREACHED"}:
                        continue
                    gid = alert["grievance_id"]
                    if store.has_sla_notification_today(gid, today_prefix):
                        skipped += 1
                        continue
                    dept = catalog.department_by_id.get(alert["department_id"], {})
                    ntf = store.log_notification(
                        {
                            "grievance_id": gid,
                            "department_id": alert["department_id"],
                            "channel": "Mock email + mock webhook (Proactive SLA Sweep)",
                            "mock_webhook_id": dept.get("mock_webhook_id", f"MOCK-WEBHOOK-{alert['department_id']}"),
                            "mock_email": dept.get("contact_email_demo", "demo-grievance@example.invalid"),
                            "payload": {
                                "grievance_id": gid,
                                "sla_state": alert["sla_state"],
                                "due_date": alert["due_date"],
                                "delay_risk_score": alert["delay_risk_score"],
                                "recommended_action": alert["recommended_action"],
                            },
                        }
                    )
                    dispatched.append(ntf)

                audit = store.append_audit_log(
                    actor=principal.actor,
                    model_or_agent="SLAEngine-ProactiveSweeper",
                    confidence=1.0,
                    tool_action="RUN_PROACTIVE_SLA_SWEEP",
                    affected_record=f"{len(dispatched)}_GRIEVANCES",
                    policy_rule="PROACTIVE_PRE_BREACH_ESCALATION",
                    summary=f"SLA sweep dispatched {len(dispatched)} reminder(s), skipped {skipped} already notified today.",
                )
            disp_span.update(
                output={
                    "dispatched_count": len(dispatched),
                    "skipped_already_notified": skipped,
                    "audit_id": audit["audit_id"],
                }
            )

        root_span.update(
            output={
                "dispatched_count": len(dispatched),
                "skipped_already_notified": skipped,
                "summary_counts": radar["summary_counts"],
                "audit_id": audit["audit_id"],
            }
        )
        safe_score_trace(root_span, name="sla_dispatched_count", value=float(len(dispatched)))
        safe_score_trace(
            root_span,
            name="sla_breached_count",
            value=float(radar["summary_counts"].get("BREACHED", 0)),
        )
        safe_score_trace(
            root_span,
            name="sla_approaching_breach_count",
            value=float(radar["summary_counts"].get("APPROACHING_BREACH", 0)),
        )

    return {
        "dispatched_count": len(dispatched),
        "skipped_already_notified": skipped,
        "notifications": dispatched,
        "audit_log": audit,
        "summary_counts": radar["summary_counts"],
    }


@app.get("/api/analytics/overview")
def get_analytics_overview() -> Dict[str, Any]:
    orchestrator.ensure_fresh_indexes()
    agg = store.get_analytics_aggregates()
    open_rows = store.get_open_grievances_for_sla()
    sla_summary = orchestrator.sla.get_proactive_alerts(open_rows, limit=10)["summary_counts"]
    dept_snapshot = orchestrator.sla.get_department_stats_snapshot()

    by_dept: Dict[str, Dict[str, Any]] = {}
    for d in catalog.departments:
        stat = dept_snapshot.get(d["department_id"], {})
        by_dept[d["department_id"]] = {
            "department_id": d["department_id"],
            "department_name": d["department_name"],
            "total_cases": stat.get("total_cases", 0),
            "open_cases": stat.get("open_cases", 0),
            "historical_breach_rate": stat.get("historical_breach_rate", 0.0),
            "avg_resolution_days": stat.get("avg_resolution_days", 0.0),
        }

    dept_list = sorted(by_dept.values(), key=lambda x: -x["total_cases"])
    return {
        **agg,
        "sla_summary": sla_summary,
        "top_departments": dept_list[:10],
    }


@app.get("/api/audit-logs")
def get_audit_logs(
    limit: int = Query(default=100, ge=1, le=500),
    _: Principal = Depends(require_supervisor_or_admin),
) -> Dict[str, Any]:
    return {"audit_logs": store.list_audit_logs(limit=limit)}


@app.get("/api/audit-logs/verify")
def verify_audit_logs_chain(
    _: Principal = Depends(require_supervisor_or_admin),
) -> Dict[str, Any]:
    """Verify SHA-256 hash chain integrity across immutable audit logs."""
    return store.verify_audit_chain()


@app.get("/api/admin/users")
def admin_list_users(_: Principal = Depends(require_admin)) -> Dict[str, Any]:
    return {"users": store.list_users()}


@app.post("/api/admin/users")
def admin_upsert_user(
    req: AdminUserCreateRequest,
    principal: Principal = Depends(require_admin),
) -> Dict[str, Any]:
    depts = ["*"] if req.role == "ADMIN" else [d.strip() for d in req.departments if d.strip()]
    if not depts:
        raise HTTPException(status_code=400, detail="At least one department scope (or '*') is required.")
    for d in depts:
        if d != "*" and d not in catalog.department_by_id:
            raise HTTPException(status_code=400, detail=f"Unknown department_id: {d}")
    with store.transaction():
        user_rec = store.create_or_update_user(
            username=req.username.strip(),
            password_hash=hash_password(req.password),
            role=req.role,
            departments=depts,
            is_active=True,
        )
        audit = store.append_audit_log(
            actor=principal.actor,
            model_or_agent="AdminConsole-UserManager",
            confidence=1.0,
            tool_action="CREATE_OR_UPDATE_USER",
            affected_record=req.username.strip(),
            policy_rule="ADMIN_RBAC_DIRECTORY",
            summary=f"Admin {principal.actor} configured user '{req.username.strip()}' ({req.role}, depts={depts}).",
        )
    return {"user": user_rec, "audit_log": audit}


@app.patch("/api/admin/users/{username}")
def admin_update_user(
    username: str,
    req: AdminUserUpdateRequest,
    principal: Principal = Depends(require_admin),
) -> Dict[str, Any]:
    existing = store.get_user_record(username)
    if not existing:
        raise HTTPException(status_code=404, detail=f"User '{username}' not found")
    if req.is_active is False and principal.actor == existing["actor"]:
        raise HTTPException(status_code=409, detail="Cannot deactivate your own active admin session.")
    if req.departments is not None:
        for d in req.departments:
            if d != "*" and d not in catalog.department_by_id:
                raise HTTPException(status_code=400, detail=f"Unknown department_id: {d}")
    pw_hash = hash_password(req.password) if req.password else None
    with store.transaction():
        updated = store.update_user_fields(
            username=username,
            is_active=req.is_active,
            departments=req.departments,
            password_hash=pw_hash,
        )
        audit = store.append_audit_log(
            actor=principal.actor,
            model_or_agent="AdminConsole-UserManager",
            confidence=1.0,
            tool_action="UPDATE_USER_ACCESS",
            affected_record=username,
            policy_rule="ADMIN_RBAC_DIRECTORY",
            summary=f"Admin {principal.actor} updated user '{username}' (active={req.is_active}, depts={req.departments}).",
        )
    return {"user": updated, "audit_log": audit}


@app.post("/api/admin/test-email")
def admin_test_email(
    req: AdminTestEmailRequest,
    principal: Principal = Depends(require_admin),
) -> Dict[str, Any]:
    """Send a diagnostic SMTP test email to verify live email configuration."""
    target = req.to_email.strip()
    if "@" not in target:
        raise HTTPException(status_code=422, detail="Valid recipient email address required.")
    res = send_test_smtp_email(target)
    audit = store.append_audit_log(
        actor=principal.actor,
        model_or_agent="AdminConsole-SmtpTest",
        confidence=1.0,
        tool_action="TEST_SMTP_EMAIL",
        affected_record=target,
        policy_rule="ADMIN_SMTP_DIAGNOSTIC",
        summary=f"SMTP test to {target} -> {res['delivery_status']}.",
    )
    return {**res, "audit_log": audit}


@app.get("/api/notifications")
def get_notifications(
    limit: int = Query(default=60, ge=1, le=200),
    principal: Principal = Depends(require_officer),
) -> Dict[str, Any]:
    return {
        "notifications": store.list_notifications(
            limit=limit,
            allowed_departments=_scoped_departments(principal),
        )
    }


@app.get("/api/grievances/{grievance_id}/notifications")
def get_grievance_citizen_notifications(
    grievance_id: str,
    principal: Principal = Depends(get_optional_principal),
) -> Dict[str, Any]:
    """Return citizen status-update notifications for a tracked grievance (privacy-redacted for public)."""
    g = store.get_grievance(grievance_id)
    if not g:
        raise HTTPException(status_code=404, detail=f"Grievance {grievance_id} not found")
    show_unredacted = principal.is_officer and _can_view_unredacted(principal, g)
    rows = store.list_citizen_notifications(grievance_id=grievance_id, limit=50)
    if not show_unredacted:
        rows = _redact_citizen_notifications(rows)
    return {"notifications": rows}


@app.get("/api/citizen-notifications")
def list_all_citizen_notifications(
    limit: int = Query(default=60, ge=1, le=200),
    principal: Principal = Depends(require_officer),
) -> Dict[str, Any]:
    """List recent citizen-facing email/SMS/in-app notifications scoped by department RBAC."""
    return {
        "notifications": store.list_citizen_notifications(
            allowed_departments=_scoped_departments(principal),
            limit=limit,
        )
    }


@app.get("/api/traces")
def get_traces(
    limit: int = Query(default=25, ge=1, le=100),
    _: Principal = Depends(require_supervisor_or_admin),
) -> Dict[str, Any]:
    return {"traces": store.list_traces(limit=limit)}


@app.get("/api/observability/langfuse")
def get_langfuse_observability(
    check: bool = Query(default=False),
    _: Principal = Depends(require_officer),
) -> Dict[str, Any]:
    return get_langfuse_status(check_connection=check)

