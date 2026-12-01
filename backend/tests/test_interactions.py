"""SCRUM-32 single-entry interaction tests.

Reuses the login+clean pattern from test_uploads.py. Confirms student IDs are
hashed before storage and never appear in the audit log, and that the future-
date and bad-department edge cases get a 422."""
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select

from app.auth import User, LoginSession, LoginAttempt, hasher
from app.database import SessionLocal
from app.main import app
from app.models import AuditLog, Department, Interaction, Program, Upload, hash_student_id


HEADERS = {"X-BNID-Request": "1"}
EMAIL = "recorder@example.test"
PASSWORD = "record-user-password-32"


@pytest.fixture
def client():
    with SessionLocal() as db:
        db.execute(delete(Upload))
        db.execute(delete(AuditLog))
        db.execute(delete(LoginSession))
        db.execute(delete(LoginAttempt))
        db.execute(delete(User))
        db.add(User(email=EMAIL, password_hash=hasher.hash(PASSWORD), is_admin=True))
        db.commit()
    with TestClient(app) as browser:
        browser.post("/auth/login", json={"email": EMAIL, "password": PASSWORD}, headers=HEADERS)
        yield browser


def _service_dept_id() -> int:
    with SessionLocal() as db:
        from app import seed
        if not db.scalar(select(Department.id)):
            seed.run()
        return db.scalar(select(Department.id).where(Department.kind == "service"))


def _payload(**overrides):
    base = {
        "department_id": _service_dept_id(),
        "program": "Pantry visit",
        "unit": "lbs",
        "occurred_on": "2026-09-15",
        "quantity": 6.5,
    }
    base.update(overrides)
    return base


def test_requires_auth():
    with TestClient(app) as anon:
        assert anon.post("/interactions", json=_payload(), headers=HEADERS).status_code == 401


def test_requires_csrf_header(client):
    assert client.post("/interactions", json=_payload()).status_code == 403


def test_inserts_one_row_with_source_manual(client):
    before = _manual_count()
    r = client.post("/interactions", json=_payload(), headers=HEADERS)
    assert r.status_code == 200
    assert r.json()["inserted"] == 1
    assert _manual_count() - before == 1


def test_student_id_is_hashed_and_never_in_audit(client):
    r = client.post("/interactions", json=_payload(student_id="AB12345"), headers=HEADERS)
    assert r.status_code == 200
    with SessionLocal() as db:
        row = db.scalar(select(Interaction).where(Interaction.source == "manual").order_by(Interaction.id.desc()))
        assert row.student_hash == hash_student_id("AB12345")
        audits = db.scalars(select(AuditLog).where(AuditLog.action == "interaction_entry")).all()
    for a in audits:
        assert "AB12345" not in a.detail


def test_auto_creates_missing_program(client):
    with SessionLocal() as db:
        dept_id = _service_dept_id()
        db.execute(delete(Interaction).where(Interaction.program_id.in_(select(Program.id).where(Program.name == "SCRUM-32 new"))))
        db.execute(delete(Program).where(Program.name == "SCRUM-32 new"))
        db.commit()
    r = client.post("/interactions", json=_payload(program="SCRUM-32 new", unit="items"), headers=HEADERS)
    assert r.status_code == 200
    assert r.json()["program_created"] is True
    with SessionLocal() as db:
        assert db.scalar(select(Program).where(Program.department_id == dept_id, Program.name == "SCRUM-32 new")).unit == "items"


def test_rejects_future_date(client):
    r = client.post("/interactions", json=_payload(occurred_on="2099-01-01"), headers=HEADERS)
    assert r.status_code == 422


def test_rejects_zero_or_negative_quantity(client):
    assert client.post("/interactions", json=_payload(quantity=0), headers=HEADERS).status_code == 422
    assert client.post("/interactions", json=_payload(quantity=-1), headers=HEADERS).status_code == 422


def test_rejects_unknown_department(client):
    assert client.post("/interactions", json=_payload(department_id=99999), headers=HEADERS).status_code == 422


def _manual_count() -> int:
    with SessionLocal() as db:
        return db.scalar(select(func.count(Interaction.id)).where(Interaction.source == "manual")) or 0
