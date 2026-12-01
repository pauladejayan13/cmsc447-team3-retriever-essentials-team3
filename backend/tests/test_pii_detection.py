"""SCRUM-47: upload PII detection.

Patterns tested with FAKE data only — nothing in here is a real person.
Each case feeds a tiny DataFrame through _detect_pii and asserts the
column/kind are flagged. The ingest path is also exercised end-to-end so
we can see the server returns 422 + a plain-English message instead of
writing a row.
"""
import io

import pandas as pd
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from app.auth import LoginAttempt, LoginSession, User, hasher
from app.database import SessionLocal
from app.main import app
from app.models import AuditLog, Department, Upload
from app.uploads import _detect_pii


HEADERS = {"X-BNID-Request": "1"}
EMAIL = "pii-uploader@example.test"
PASSWORD = "pii-upload-password-47"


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


# ---- unit-level pattern checks --------------------------------------------

def test_detects_email_in_non_id_column():
    df = pd.DataFrame([{"date": "2026-09-01", "program": "Pantry", "quantity": "1", "notes": "fake.student@umbc.edu"}])
    findings = _detect_pii(df)
    assert any(f["column"] == "notes" and f["kind"] == "email address" for f in findings)


def test_detects_ssn_like_value():
    df = pd.DataFrame([{"date": "2026-09-01", "program": "Pantry", "quantity": "1", "notes": "123-45-6789"}])
    findings = _detect_pii(df)
    assert any(f["kind"] == "SSN-like value" for f in findings)


def test_detects_phone_number():
    df = pd.DataFrame([{"date": "2026-09-01", "program": "Pantry", "quantity": "1", "contact": "+1 (410) 555-0199"}])
    findings = _detect_pii(df)
    assert any(f["kind"] == "phone number" for f in findings)


def test_detects_campus_id_in_non_id_column():
    # "AB12345" in a non-student_id column — the upload template allows ID
    # only in `student_id`, which gets hashed.
    df = pd.DataFrame([{"date": "2026-09-01", "program": "Pantry", "quantity": "1", "location": "AB12345"}])
    findings = _detect_pii(df)
    assert any("campus-ID-like" in f["kind"] for f in findings)


def test_detects_name_like_text():
    df = pd.DataFrame([{"date": "2026-09-01", "program": "Pantry", "quantity": "1", "staff": "Jane Doe"}])
    findings = _detect_pii(df)
    assert any(f["kind"] == "name-like text" for f in findings)


def test_clean_sheet_has_no_findings():
    df = pd.DataFrame([
        {"date": "2026-09-01", "program": "Pantry", "quantity": "1", "unit": "lbs"},
        {"date": "2026-09-02", "program": "Market", "quantity": "2", "unit": "lbs"},
    ])
    assert _detect_pii(df) == []


def test_sample_is_masked_not_full_match():
    df = pd.DataFrame([{"date": "2026-09-01", "program": "Pantry", "quantity": "1", "notes": "fake.student@umbc.edu"}])
    findings = _detect_pii(df)
    assert findings
    for f in findings:
        assert "umbc.edu" not in f["sample"]  # full address must NOT leak


# ---- end-to-end: POST /uploads is rejected with a PII payload -------------

def test_upload_with_pii_is_rejected_with_422(client):
    csv_bytes = (
        "date,program,quantity,unit,notes\n"
        "2026-09-01,Pantry,1,lbs,fake.student@umbc.edu\n"
        "2026-09-02,Pantry,2,lbs,clean note\n"
    ).encode("utf-8")
    mapping = {"date": "date", "program": "program", "quantity": "quantity", "unit": "unit", "notes": "clients"}
    import json as _json
    r = client.post(
        "/uploads",
        data={"department_id": _service_dept_id(), "mapping": _json.dumps(mapping)},
        files={"file": ("test.csv", io.BytesIO(csv_bytes), "text/csv")},
        headers=HEADERS,
    )
    assert r.status_code == 422, r.text
    body = r.json()
    # FastAPI wraps HTTPException(status, dict) as {"detail": dict}.
    detail = body.get("detail", body)
    assert "pii" in detail or "personal info" in (detail.get("message", "") if isinstance(detail, dict) else "")


def test_upload_rejection_is_audited(client):
    with SessionLocal() as db:
        before = db.scalar(select(AuditLog).where(AuditLog.action == "upload_rejected"))
    csv_bytes = (
        "date,program,quantity,unit,notes\n"
        "2026-09-01,Pantry,1,lbs,fake.student@umbc.edu\n"
    ).encode("utf-8")
    mapping = {"date": "date", "program": "program", "quantity": "quantity", "unit": "unit", "notes": "clients"}
    import json as _json
    client.post(
        "/uploads",
        data={"department_id": _service_dept_id(), "mapping": _json.dumps(mapping)},
        files={"file": ("test.csv", io.BytesIO(csv_bytes), "text/csv")},
        headers=HEADERS,
    )
    with SessionLocal() as db:
        rows = db.scalars(select(AuditLog).where(AuditLog.action == "upload_rejected")).all()
        # Fresh "PII in columns ..." entry landed.
        assert any("PII in columns" in r.detail for r in rows)
