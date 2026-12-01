"""SCRUM-252: nudge uploaders whose department has fallen quiet.

Off by default (config.REMINDERS_ENABLED). When on, a daemon thread wakes once
per REMINDER_INTERVAL_HOURS and asks `send_reminders` to look at every
(department, uploader) pair: if the latest *accepted* Upload is older than
REMINDER_DAYS AND no ReminderLog row for that pair falls inside the window,
one email is sent and a ReminderLog row is written so the next wake won't
re-send.

Two backends: console (logs the message, used for dev + tests) and smtp
(stdlib smtplib + STARTTLS). No third-party deps.
"""
from __future__ import annotations

import argparse
import logging
import smtplib
import ssl
from dataclasses import dataclass
from datetime import datetime, timedelta
from email.message import EmailMessage
from typing import Iterable, Protocol

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import config
from .auth import User
from .database import SessionLocal
from .models import Department, ReminderLog, Upload

log = logging.getLogger(__name__)


@dataclass
class DueReminder:
    department_id: int
    department_name: str
    user_id: int
    user_email: str
    last_upload_at: datetime | None


class EmailBackend(Protocol):
    def send(self, to: str, subject: str, body: str) -> None: ...


class ConsoleBackend:
    """Logs the message instead of sending it. Dev + tests use this."""

    def __init__(self) -> None:
        self.sent: list[tuple[str, str, str]] = []

    def send(self, to: str, subject: str, body: str) -> None:
        self.sent.append((to, subject, body))
        log.info("[email:console] to=%s subject=%s", to, subject)


class SmtpBackend:
    """Stdlib smtplib + STARTTLS. Reads host / port / creds from config."""

    def send(self, to: str, subject: str, body: str) -> None:
        if not config.SMTP_HOST or not config.SMTP_PORT or not config.SMTP_FROM:
            raise RuntimeError("SMTP backend selected but SMTP_HOST/PORT/FROM are not set.")
        msg = EmailMessage()
        msg["From"] = config.SMTP_FROM
        msg["To"] = to
        msg["Subject"] = subject
        msg.set_content(body)
        context = ssl.create_default_context()
        with smtplib.SMTP(config.SMTP_HOST, config.SMTP_PORT, timeout=15) as server:
            server.starttls(context=context)
            if config.SMTP_USER:
                server.login(config.SMTP_USER, config.SMTP_PASSWORD)
            server.send_message(msg)


def _backend_from_config() -> EmailBackend:
    return SmtpBackend() if config.EMAIL_BACKEND == "smtp" else ConsoleBackend()


def find_due(db: Session, now: datetime) -> list[DueReminder]:
    """(department, uploader) pairs whose latest accepted upload is older than
    REMINDER_DAYS AND haven't been reminded within that window."""
    threshold = now - timedelta(days=config.REMINDER_DAYS)
    # Last accepted upload per (department, uploader).
    latest = (
        select(
            Upload.department_id,
            Upload.uploader_id,
            func.max(Upload.created_at).label("last_at"),
        )
        .where(Upload.status == "accepted")
        .group_by(Upload.department_id, Upload.uploader_id)
    ).subquery()
    stmt = (
        select(Department.id, Department.name, User.id, User.email, latest.c.last_at)
        .join(latest, latest.c.department_id == Department.id)
        .join(User, User.id == latest.c.uploader_id)
        .where(latest.c.last_at < threshold)
    )
    due: list[DueReminder] = []
    for dept_id, dept_name, user_id, user_email, last_at in db.execute(stmt).all():
        # Skip if we already reminded this pair during the current window.
        recent = db.scalar(
            select(func.count(ReminderLog.id)).where(
                ReminderLog.department_id == dept_id,
                ReminderLog.user_id == user_id,
                ReminderLog.sent_at >= threshold,
            )
        )
        if recent:
            continue
        due.append(DueReminder(dept_id, dept_name, user_id, user_email, last_at))
    return due


def send_reminders(db: Session, now: datetime, backend: EmailBackend, dry_run: bool = False) -> list[DueReminder]:
    """Send one email per due reminder. Returns the list that was actioned."""
    due = find_due(db, now)
    for r in due:
        subject = f"[BNID] {r.department_name} hasn't uploaded in {config.REMINDER_DAYS}+ days"
        body = (
            f"Hi,\n\nThe {r.department_name} dashboard hasn't received an upload "
            f"since {r.last_upload_at}. Please upload the latest export when you can.\n\n"
            f"— Basic Needs Impact dashboard"
        )
        if not dry_run:
            backend.send(r.user_email, subject, body)
            db.add(ReminderLog(department_id=r.department_id, user_id=r.user_id, sent_at=now))
    if not dry_run:
        db.commit()
    return due


def _run_scheduler(stop_event) -> None:
    """Daemon-thread loop. Exits when stop_event is set."""
    interval = max(1, config.REMINDER_INTERVAL_HOURS) * 3600
    backend = _backend_from_config()
    while not stop_event.is_set():
        try:
            with SessionLocal() as db:
                sent = send_reminders(db, datetime.utcnow(), backend)
            if sent:
                log.info("reminders: sent %d", len(sent))
        except Exception:  # pragma: no cover - log + keep running
            log.exception("reminders loop failed")
        stop_event.wait(interval)


def main() -> None:  # pragma: no cover - CLI wrapper
    parser = argparse.ArgumentParser(description="Send due uploader reminders once.")
    parser.add_argument("--dry-run", action="store_true", help="Preview only, send nothing.")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    backend = _backend_from_config()
    with SessionLocal() as db:
        due = send_reminders(db, datetime.utcnow(), backend, dry_run=args.dry_run)
    print(f"{'Would send' if args.dry_run else 'Sent'} {len(due)} reminder(s).")
    for r in due:
        print(f"  dept={r.department_name!r} uploader={r.user_email} last={r.last_upload_at}")


if __name__ == "__main__":  # pragma: no cover
    main()
