"""Citizen Notification Delivery & Persistence Service (SMTP / SMTP_SSL + HTML + Vault Lookup)."""

from __future__ import annotations

import html
import json
import logging
import os
import re
import smtplib
from email.message import EmailMessage
from typing import Any, Dict, Optional, Tuple

from fastapi import BackgroundTasks

from backend.auth import decrypt_pii_text
from backend.nlp_engine import MultilingualNLPEngine

logger = logging.getLogger("jansetu.notifications")


def _build_email_message(
    from_addr: str,
    to_email: str,
    subject: str,
    plain_body: str,
    grievance_id: str,
    status_label: str,
) -> EmailMessage:
    msg = EmailMessage()
    clean_subject = re.sub(r"[\r\n]+", " ", subject).strip() or "JanSetu Update"
    msg["Subject"] = clean_subject
    msg["From"] = from_addr
    msg["To"] = to_email
    msg.set_content(plain_body)

    esc_subj = html.escape(clean_subject)
    esc_body = html.escape(plain_body)
    esc_gid = html.escape(grievance_id)
    esc_status = html.escape(status_label)
    html_body = f"""<!doctype html>
<html>
  <body style="font-family: Arial, sans-serif; background:#f8fafc; color:#0f172a; padding:20px;">
    <div style="max-width:580px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:10px; padding:20px;">
      <div style="font-size:13px; font-weight:700; color:#4f46e5; margin-bottom:8px;">
        JanSetu — Citizen Grievance Update
      </div>
      <h2 style="font-size:17px; margin:0 0 10px 0;">{esc_subj}</h2>
      <div style="margin-bottom:12px; font-size:13px;">
        <strong>Grievance ID:</strong> <code>{esc_gid}</code> &nbsp;|&nbsp;
        <strong>Status:</strong> <span style="font-weight:700;">{esc_status}</span>
      </div>
      <p style="font-size:14px; line-height:1.55; color:#334155; margin:0 0 16px 0;">{esc_body}</p>
      <div style="font-size:12px; color:#64748b; border-top:1px solid #e2e8f0; padding-top:10px;">
        Track status anytime on the JanSetu Grievance Portal using your Grievance ID.
      </div>
    </div>
  </body>
</html>"""
    msg.add_alternative(html_body, subtype="html")
    return msg


def _send_smtp_email_detailed(
    to_email: str,
    subject: str,
    body: str,
    grievance_id: str = "",
    status_label: str = "",
) -> Tuple[str, bool, str]:
    host = os.environ.get("SMTP_HOST", "").strip()
    if not host:
        return "SIMULATED_EMAIL", True, ""

    raw_port = os.environ.get("SMTP_PORT", "").strip()
    port = int(raw_port) if raw_port else 587
    user = os.environ.get("SMTP_USER", "").strip()
    password = os.environ.get("SMTP_PASSWORD", "").strip()
    if host.lower().endswith("gmail.com"):
        password = password.replace(" ", "")
    from_addr = os.environ.get("SMTP_FROM", "").strip() or user or "jansetu-alerts@example.invalid"
    use_tls = os.environ.get("SMTP_USE_TLS", "true").strip().lower() in {"true", "1", "yes"}
    use_ssl = os.environ.get("SMTP_USE_SSL", "false").strip().lower() in {"true", "1", "yes"} or port == 465

    msg = _build_email_message(from_addr, to_email, subject, body, grievance_id, status_label)

    try:
        if use_ssl:
            with smtplib.SMTP_SSL(host, port, timeout=8) as server:
                if user and password:
                    server.login(user, password)
                server.send_message(msg)
        else:
            with smtplib.SMTP(host, port, timeout=8) as server:
                if use_tls:
                    server.starttls()
                if user and password:
                    server.login(user, password)
                server.send_message(msg)
        return "SENT_SMTP", False, ""
    except Exception as exc:
        logger.warning("SMTP delivery failed for %s: %s", to_email, exc)
        return "SMTP_FAILED_LOGGED", False, str(exc)


def _send_smtp_email(
    to_email: str,
    subject: str,
    body: str,
    grievance_id: str = "",
    status_label: str = "",
) -> Tuple[str, bool]:
    delivery_status, is_sim, _err = _send_smtp_email_detailed(
        to_email, subject, body, grievance_id=grievance_id, status_label=status_label
    )
    return delivery_status, is_sim


def send_citizen_otp_email(to_email: str, otp_code: str, recipient_name: str = "") -> Tuple[str, bool]:
    """Send a 4-digit OTP verification email via live SMTP (or simulated in dev/test)."""
    greeting = f"Hello {recipient_name}," if recipient_name.strip() else "Hello,"
    subject = f"JanSetu — Your 4-Digit Verification Code ({otp_code})"
    body = (
        f"{greeting}\n\n"
        f"Your 4-digit JanSetu Grievance Portal sign-in code is: {otp_code}\n"
        f"This code expires in 5 minutes. Do not share it with anyone.\n\n"
        f"If you did not request this code, you can safely ignore this email."
    )
    return _send_smtp_email(
        to_email=to_email,
        subject=subject,
        body=body,
        grievance_id="CITIZEN-OTP",
        status_label="OTP VERIFICATION",
    )


def send_test_smtp_email(to_email: str) -> Dict[str, Any]:
    """Send a diagnostic SMTP test email and return delivery status + error details if any."""
    host = os.environ.get("SMTP_HOST", "").strip()
    raw_port = os.environ.get("SMTP_PORT", "").strip()
    port = int(raw_port) if raw_port else 587
    from_addr = os.environ.get("SMTP_FROM", "").strip() or os.environ.get("SMTP_USER", "").strip()
    delivery_status, is_sim, err = _send_smtp_email_detailed(
        to_email=to_email,
        subject="JanSetu — SMTP Email Configuration Test",
        body=(
            "This is a verification email from JanSetu confirming that live SMTP "
            "citizen notifications are active and working."
        ),
        grievance_id="SMTP-TEST",
        status_label="VERIFIED",
    )
    return {
        "to_email": to_email,
        "smtp_host": host or "(not configured - simulation mode)",
        "smtp_port": port,
        "smtp_from": from_addr,
        "delivery_status": delivery_status,
        "is_simulated": is_sim,
        "error": err,
    }


class CitizenNotificationService:
    """Dispatches and logs citizen-facing status updates across Email, SMS (simulated), and In-App feed."""

    def __init__(self, store: Any) -> None:
        self.store = store

    def _resolve_vault_contacts(self, grievance_id: str) -> Tuple[str, str]:
        """Decrypt citizen email/mobile strictly server-side for sending updates on protected cases."""
        vault = self.store.get_pii_vault(grievance_id)
        if not vault:
            return "", ""
        try:
            decrypted = decrypt_pii_text(vault["encrypted_original_text"])
            if decrypted.startswith("{"):
                parsed = json.loads(decrypted)
                if isinstance(parsed, dict):
                    return (
                        str(parsed.get("citizen_email", "")).strip(),
                        str(parsed.get("citizen_mobile", "")).strip(),
                    )
        except Exception as exc:
            logger.warning("Could not read vault contacts for %s notification: %s", grievance_id, exc)
        return "", ""

    def _deliver_smtp_async(
        self,
        notification_id: str,
        to_email: str,
        subject: str,
        safe_message: str,
        grievance_id: str,
        status_label: str,
        has_mobile: bool,
    ) -> None:
        delivery_status, is_sim = _send_smtp_email(
            to_email, subject, safe_message, grievance_id=grievance_id, status_label=status_label
        )
        if has_mobile and delivery_status == "SENT_SMTP":
            delivery_status = "SENT_SMTP+SIMULATED_SMS"
        self.store.update_citizen_notification_status(notification_id, delivery_status, is_sim)

    def notify_grievance_update(
        self,
        grievance: Dict[str, Any],
        event_type: str,
        subject: str,
        message: str,
        raw_email: str = "",
        raw_mobile: str = "",
        background_tasks: Optional[BackgroundTasks] = None,
    ) -> Dict[str, Any]:
        gid = grievance["grievance_id"]
        is_protected = bool(
            grievance.get("sensitive")
            or grievance.get("identity_hiding")
            or grievance.get("hide_personal_details")
        )

        email_for_delivery = raw_email.strip()
        mobile_for_delivery = raw_mobile.strip()

        if not email_for_delivery or not mobile_for_delivery:
            if is_protected:
                # Even when hidden from officers, decrypt vaulted contact strictly server-side to notify citizen
                v_email, v_mobile = self._resolve_vault_contacts(gid)
                if not email_for_delivery:
                    email_for_delivery = v_email
                if not mobile_for_delivery:
                    mobile_for_delivery = v_mobile
            else:
                if not email_for_delivery:
                    email_for_delivery = str(grievance.get("citizen_email", "")).strip()
                if not mobile_for_delivery:
                    mobile_for_delivery = str(grievance.get("citizen_mobile", "")).strip()

        # Stored recipient fields in citizen_notifications are always masked for privacy
        stored_email = (
            MultilingualNLPEngine.mask_email_address(email_for_delivery)
            if email_for_delivery
            else str(grievance.get("citizen_email", "")).strip()
        )
        stored_mobile = (
            MultilingualNLPEngine.mask_mobile_number(mobile_for_delivery)
            if mobile_for_delivery
            else str(grievance.get("citizen_mobile", "")).strip()
        )

        channels = []
        if email_for_delivery or stored_email:
            channels.append("EMAIL")
        if mobile_for_delivery or stored_mobile:
            channels.append("SMS")
        if not channels:
            channels.append("IN_APP")
        channel_str = "+".join(channels)

        # Compute privacy-safe message BEFORE sending externally
        if grievance.get("sensitive") or grievance.get("identity_hiding"):
            safe_message = (
                f"Update on protected grievance {gid}: status is now '{grievance.get('status')}'. "
                "Details are shielded for your privacy; check the citizen portal with your Grievance ID."
            )
        else:
            safe_message = message

        smtp_configured = bool(os.environ.get("SMTP_HOST", "").strip())
        has_valid_email = bool(email_for_delivery and "@" in email_for_delivery)

        if has_valid_email and smtp_configured and background_tasks is not None:
            record = self.store.create_citizen_notification(
                {
                    "grievance_id": gid,
                    "event_type": event_type,
                    "channel": channel_str,
                    "recipient_email": stored_email,
                    "recipient_mobile": stored_mobile,
                    "subject": subject,
                    "message": safe_message,
                    "delivery_status": "QUEUED_SMTP",
                    "is_simulated": False,
                }
            )
            background_tasks.add_task(
                self._deliver_smtp_async,
                record["notification_id"],
                email_for_delivery,
                subject,
                safe_message,
                gid,
                str(grievance.get("status", "")),
                bool(stored_mobile),
            )
            return record

        if has_valid_email:
            delivery_status, is_sim = _send_smtp_email(
                email_for_delivery,
                subject,
                safe_message,
                grievance_id=gid,
                status_label=str(grievance.get("status", "")),
            )
            if stored_mobile and delivery_status == "SENT_SMTP":
                delivery_status = "SENT_SMTP+SIMULATED_SMS"
        elif stored_mobile:
            delivery_status, is_sim = "SIMULATED_SMS", True
        else:
            delivery_status, is_sim = "IN_APP_LOGGED", True

        return self.store.create_citizen_notification(
            {
                "grievance_id": gid,
                "event_type": event_type,
                "channel": channel_str,
                "recipient_email": stored_email,
                "recipient_mobile": stored_mobile,
                "subject": subject,
                "message": safe_message,
                "delivery_status": delivery_status,
                "is_simulated": is_sim,
            }
        )
