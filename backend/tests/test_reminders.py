"""SCRUM-252 reminder tests. Uses a fake backend; never contacts SMTP."""
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from app import config, reminders
from app.auth import User, LoginSession, LoginAttempt, hasher
from app.database import SessionLocal
from app.main import app
from app.models import AuditLog, Department, ReminderLog, Upload

HEADERS = {"X-BNID-Request": "1"}
PW = "reminders-test-password-252"


@pytest.fixture
def db_world():
    with SessionLocal() as db:
        from app import seed
        if not db.scalar(select(Department.id)):
            seed.run()
        db.execute(delete(ReminderLog))
        db.execute(delete(Upload))
        db.execute(delete(AuditLog))
        db.execute(delete(LoginSession))
        db.execute(delete(LoginAttempt))
        db.execute(delete(User))
        u = User(email="u@example.test", password_hash=hasher.hash(PW))
        admin = User(email="admin-r@example.test", password_hash=hasher.hash(PW), is_admin=True)
        db.add_all([u, admin])
        db.flush()
        dept_id = db.scalar(select(Department.id).where(Department.kind == "service"))
        # Stale upload, well past REMINDER_DAYS.
        old = Upload(
            department_id=dept_id, uploader_id=u.id, file_name="old.csv",
            row_count=1, status="accepted",
            fingerprint="f1",
            created_at=datetime.utcnow() - timedelta(days=config.REMINDER_DAYS + 5),
        )
        db.add(old)
        db.commit()
        yield {"user_id": u.id, "admin_id": admin.id, "dept_id": dept_id}


def test_find_due_flags_stale_uploader(db_world):
    with SessionLocal() as db:
        due = reminders.find_due(db, datetime.utcnow())
    assert len(due) == 1
    assert due[0].user_email == "u@example.test"


def test_send_reminders_uses_backend_and_logs(db_world):
    backend = reminders.ConsoleBackend()
    with SessionLocal() as db:
        sent = reminders.send_reminders(db, datetime.utcnow(), backend)
    assert len(sent) == 1
    assert len(backend.sent) == 1
    # Second call in the same window must not re-send.
    with SessionLocal() as db:
        again = reminders.send_reminders(db, datetime.utcnow(), backend)
    assert again == []
    assert len(backend.sent) == 1


def test_dry_run_sends_nothing_and_writes_no_log(db_world):
    backend = reminders.ConsoleBackend()
    with SessionLocal() as db:
        due = reminders.send_reminders(db, datetime.utcnow(), backend, dry_run=True)
        logs = db.scalars(select(ReminderLog)).all()
    assert len(due) == 1
    assert backend.sent == []
    assert logs == []


def test_fresh_upload_is_not_due(db_world):
    with SessionLocal() as db:
        # Replace the stale upload with a fresh one.
        db.execute(delete(Upload))
        fresh = Upload(
            department_id=db_world["dept_id"], uploader_id=db_world["user_id"],
            file_name="fresh.csv", row_count=1, status="accepted",
            fingerprint="f2", created_at=datetime.utcnow() - timedelta(days=1),
        )
        db.add(fresh)
        db.commit()
    with SessionLocal() as db:
        assert reminders.find_due(db, datetime.utcnow()) == []


def test_smtp_backend_is_never_contacted_when_backend_is_console(monkeypatch, db_world):
    """SmtpBackend.send would raise if we had SMTP misconfig — confirm we
    never reach it under the default EMAIL_BACKEND=console."""
    def boom(*a, **kw):
        raise AssertionError("SmtpBackend.send should not be reached in console mode")
    monkeypatch.setattr(reminders.SmtpBackend, "send", boom)
    backend = reminders._backend_from_config()
    assert isinstance(backend, reminders.ConsoleBackend)


def test_admin_endpoint_dry_run_requires_csrf_and_admin(db_world):
    anon = TestClient(app)
    assert anon.post("/reminders/run?dry_run=true", headers=HEADERS).status_code == 401
    non_admin = TestClient(app)
    non_admin.post("/auth/login", json={"email": "u@example.test", "password": PW}, headers=HEADERS)
    assert non_admin.post("/reminders/run?dry_run=true", headers=HEADERS).status_code == 403
    admin = TestClient(app)
    admin.post("/auth/login", json={"email": "admin-r@example.test", "password": PW}, headers=HEADERS)
    assert admin.post("/reminders/run?dry_run=true").status_code == 403    # missing CSRF
    r = admin.post("/reminders/run?dry_run=true", headers=HEADERS)
    assert r.status_code == 200 and r.json()["dry_run"] is True


def test_default_config_is_off():
    # Safety net: new deployments must not auto-enable reminders.
    assert config.REMINDERS_ENABLED is False
