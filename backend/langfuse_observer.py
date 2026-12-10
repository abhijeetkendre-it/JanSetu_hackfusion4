"""Langfuse Agent Workflow Observability Integration (PII-Safe, Non-Blocking)."""

from __future__ import annotations

import contextvars
import logging
import os
import re
import threading
from contextlib import ExitStack, contextmanager
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional

logger = logging.getLogger("jansetu.langfuse")

_ROOT_DIR = Path(__file__).resolve().parent.parent
_CLIENT_LOCK = threading.Lock()
_CLIENT_INSTANCE: Optional[Any] = None
_CLIENT_INIT_FAILED = False
_CACHED_PROJECT_INFO: Optional[Dict[str, Any]] = None
_ACTIVE_AGENT_DEPTH: contextvars.ContextVar[int] = contextvars.ContextVar(
    "jansetu_langfuse_agent_depth",
    default=0,
)

_PHONE_RE = re.compile(r"(?<!\d)(?:\+?91[-\s]?)?[6-9]\d{9}(?!\d)")
_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_AADHAAR_RE = re.compile(r"(?<!\d)\d{4}[-\s]?\d{4}[-\s]?\d{4}(?!\d)")
_PAN_RE = re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")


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


def redact_basic_pii(text: str) -> str:
    """Defensive PII scrubber so raw contact/ID strings are never exported to Langfuse."""
    if not text:
        return ""
    masked = _EMAIL_RE.sub("[EMAIL]", text)
    masked = _PHONE_RE.sub("[PHONE]", masked)
    masked = _AADHAAR_RE.sub("[AADHAAR]", masked)
    masked = _PAN_RE.sub("[PAN]", masked)
    return masked


def is_langfuse_enabled() -> bool:
    _load_dotenv_if_present()
    flag = os.environ.get("LANGFUSE_ENABLED", "").strip().lower()
    if flag in {"0", "false", "no", "off"}:
        return False
    pk = os.environ.get("LANGFUSE_PUBLIC_KEY", "").strip()
    sk = os.environ.get("LANGFUSE_SECRET_KEY", "").strip()
    if flag in {"1", "true", "yes", "on"}:
        return bool(pk and sk)
    return bool(pk and sk)


def get_langfuse_host() -> str:
    _load_dotenv_if_present()
    return (
        os.environ.get("LANGFUSE_BASE_URL", "").strip()
        or os.environ.get("LANGFUSE_HOST", "").strip()
        or "https://us.cloud.langfuse.com"
    )


def get_langfuse_client() -> Optional[Any]:
    """Return singleton Langfuse client when enabled and configured, else None."""
    global _CLIENT_INSTANCE, _CLIENT_INIT_FAILED
    if not is_langfuse_enabled():
        return None
    if _CLIENT_INSTANCE is not None:
        return _CLIENT_INSTANCE
    if _CLIENT_INIT_FAILED:
        return None

    with _CLIENT_LOCK:
        if _CLIENT_INSTANCE is not None:
            return _CLIENT_INSTANCE
        if _CLIENT_INIT_FAILED:
            return None
        try:
            from langfuse import Langfuse

            pk = os.environ.get("LANGFUSE_PUBLIC_KEY", "").strip()
            sk = os.environ.get("LANGFUSE_SECRET_KEY", "").strip()
            host = get_langfuse_host()
            env_name = os.environ.get("APP_ENV", "development").strip() or "development"
            os.environ.setdefault("LANGFUSE_HOST", host)
            os.environ.setdefault("LANGFUSE_BASE_URL", host)

            _CLIENT_INSTANCE = Langfuse(
                public_key=pk,
                secret_key=sk,
                base_url=host,
                host=host,
                environment=env_name,
                release="jansetu-v1",
                flush_at=10,
                flush_interval=1.0,
            )
            logger.info("Langfuse observability initialized (host=%s, env=%s)", host, env_name)
        except Exception as exc:
            _CLIENT_INIT_FAILED = True
            logger.warning("Failed to initialize Langfuse client: %s", exc)
            return None
        return _CLIENT_INSTANCE


def reset_langfuse_client_for_tests(client: Optional[Any] = None) -> None:
    """Allow unit tests to inject a fake client or reset cached client state."""
    global _CLIENT_INSTANCE, _CLIENT_INIT_FAILED, _CACHED_PROJECT_INFO
    with _CLIENT_LOCK:
        _CLIENT_INSTANCE = client
        _CLIENT_INIT_FAILED = False
        _CACHED_PROJECT_INFO = None


class _NoopObservation:
    """Fallback observation object used when Langfuse is disabled or unavailable."""

    trace_id: Optional[str] = None
    id: Optional[str] = None

    def update(self, **kwargs: Any) -> "_NoopObservation":
        return self

    def score(self, **kwargs: Any) -> None:
        return None

    def score_trace(self, **kwargs: Any) -> None:
        return None


@contextmanager
def observe_span(
    name: str,
    *,
    as_type: str = "span",
    input: Optional[Any] = None,
    output: Optional[Any] = None,
    metadata: Optional[Dict[str, Any]] = None,
    level: Optional[str] = None,
    status_message: Optional[str] = None,
    model: Optional[str] = None,
    model_parameters: Optional[Dict[str, Any]] = None,
    usage_details: Optional[Dict[str, int]] = None,
) -> Iterator[Any]:
    """Open a Langfuse observation span safely; degrades to a no-op if disabled/errored."""
    client = get_langfuse_client()
    if client is None:
        yield _NoopObservation()
        return

    kwargs: Dict[str, Any] = {
        "name": name,
        "as_type": as_type,
    }
    if input is not None:
        kwargs["input"] = input
    if output is not None:
        kwargs["output"] = output
    if metadata is not None:
        kwargs["metadata"] = metadata
    if level is not None:
        kwargs["level"] = level
    if status_message is not None:
        kwargs["status_message"] = status_message
    if model is not None:
        kwargs["model"] = model
    if model_parameters is not None:
        kwargs["model_parameters"] = model_parameters
    if usage_details is not None:
        kwargs["usage_details"] = usage_details

    try:
        cm = client.start_as_current_observation(**kwargs)
        span = cm.__enter__()
    except Exception as exc:
        logger.debug("Langfuse observe_span(%s) failed to start: %s", name, exc)
        yield _NoopObservation()
        return

    exc_info = (None, None, None)
    try:
        yield span
    except Exception as exc:
        exc_info = (type(exc), exc, exc.__traceback__)
        try:
            span.update(level="ERROR", status_message=str(exc)[:500])
        except Exception:
            pass
        raise
    finally:
        try:
            cm.__exit__(*exc_info)
        except Exception as exc:
            logger.debug("Langfuse observe_span(%s) failed to close: %s", name, exc)


@contextmanager
def start_agent_trace(
    trace_name: str,
    *,
    nested_name: Optional[str] = None,
    nested_as_type: str = "chain",
    user_id: Optional[str] = None,
    session_id: Optional[str] = None,
    tags: Optional[List[str]] = None,
    metadata: Optional[Dict[str, Any]] = None,
    input: Optional[Any] = None,
) -> Iterator[Any]:
    """Start a root Langfuse Agent trace, or nest as a child span if already inside a trace."""
    client = get_langfuse_client()
    if client is None:
        yield _NoopObservation()
        return

    active_depth = _ACTIVE_AGENT_DEPTH.get()
    if active_depth > 0:
        with observe_span(
            nested_name or trace_name,
            as_type=nested_as_type,
            input=input,
            metadata=metadata,
        ) as child_span:
            yield child_span
        return

    try:
        from langfuse import propagate_attributes
    except Exception:
        propagate_attributes = None

    clean_tags = [str(t)[:64] for t in (tags or []) if t]
    clean_meta = {
        str(k): str(v)[:180]
        for k, v in (metadata or {}).items()
        if v is not None and v != ""
    }

    token = _ACTIVE_AGENT_DEPTH.set(active_depth + 1)
    try:
        with observe_span(
            trace_name,
            as_type="agent",
            input=input,
            metadata=metadata,
        ) as root_span:
            with ExitStack() as stack:
                if propagate_attributes is not None:
                    prop_kwargs: Dict[str, Any] = {"trace_name": trace_name}
                    if user_id:
                        prop_kwargs["user_id"] = str(user_id)[:120]
                    if session_id:
                        prop_kwargs["session_id"] = str(session_id)[:120]
                    if clean_tags:
                        prop_kwargs["tags"] = clean_tags
                    if clean_meta:
                        prop_kwargs["metadata"] = clean_meta
                    try:
                        stack.enter_context(propagate_attributes(**prop_kwargs))
                    except Exception as exc:
                        logger.debug("Langfuse propagate_attributes(%s) error: %s", trace_name, exc)
                yield root_span
    finally:
        _ACTIVE_AGENT_DEPTH.reset(token)


def safe_score_trace(
    span: Any,
    *,
    name: str,
    value: float,
    comment: Optional[str] = None,
) -> None:
    """Attach a numeric score to the current Langfuse trace without failing the request."""
    if span is None or isinstance(span, _NoopObservation):
        return
    try:
        span.score_trace(name=name, value=float(value), comment=comment)
    except Exception as exc:
        logger.debug("Langfuse score_trace(%s) failed: %s", name, exc)


def flush_langfuse() -> None:
    client = get_langfuse_client()
    if client is None:
        return
    try:
        client.flush()
    except Exception as exc:
        logger.debug("Langfuse flush failed: %s", exc)


def shutdown_langfuse() -> None:
    global _CLIENT_INSTANCE
    client = _CLIENT_INSTANCE
    if client is None:
        return
    try:
        client.flush()
        client.shutdown()
    except Exception as exc:
        logger.debug("Langfuse shutdown failed: %s", exc)
    finally:
        _CLIENT_INSTANCE = None


def get_langfuse_status(check_connection: bool = False) -> Dict[str, Any]:
    """Return safe, secret-free Langfuse integration status for Observability UI."""
    global _CACHED_PROJECT_INFO
    _load_dotenv_if_present()
    enabled = is_langfuse_enabled()
    pk = os.environ.get("LANGFUSE_PUBLIC_KEY", "").strip()
    sk = os.environ.get("LANGFUSE_SECRET_KEY", "").strip()
    host = get_langfuse_host()
    env_name = os.environ.get("APP_ENV", "development").strip() or "development"
    pk_prefix = f"{pk[:11]}..." if len(pk) > 11 else ""

    status_obj: Dict[str, Any] = {
        "enabled": enabled,
        "configured": bool(pk and sk),
        "host": host,
        "environment": env_name,
        "public_key_preview": pk_prefix,
        "connected": None,
        "project_id": None,
        "project_name": None,
        "project_url": None,
    }

    if not enabled:
        status_obj["connected"] = False
        return status_obj

    if _CACHED_PROJECT_INFO is not None:
        status_obj.update(_CACHED_PROJECT_INFO)
        return status_obj

    if check_connection:
        client = get_langfuse_client()
        if client is not None:
            try:
                projects_resp = client.api.projects.get()
                projects = getattr(projects_resp, "data", None) or []
                proj = projects[0] if projects else None
                pid = getattr(proj, "id", None) if proj else None
                pname = getattr(proj, "name", None) if proj else None
                info = {
                    "connected": True,
                    "project_id": pid,
                    "project_name": pname,
                    "project_url": f"{host.rstrip('/')}/project/{pid}" if pid else host,
                }
                _CACHED_PROJECT_INFO = info
                status_obj.update(info)
            except Exception as exc:
                status_obj["connected"] = False
                status_obj["error"] = str(exc)[:200]
    return status_obj
