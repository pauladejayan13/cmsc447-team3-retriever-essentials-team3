"""SCRUM-59 Sheets sync tests. Monkeypatches fetch_sheet_csv; no network call."""
import json
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from app import config, sheets
from app.auth import User, LoginSession, LoginAttempt, hasher
from app.database import SessionLocal
from app.main import app
from app.models import AuditLog, Department, Interaction, MappingProfile, Upload

HEADERS = {"X-BNID-Request": "1"}
PW = "sheets-test-password-59"
ADMIN = "sheets-admin@example.test"
NOT = "sheets-user@example.test"

FAKE_CSV = (
    b"date,program,quantity,unit\n"
    b"2026-09-15,Pantry visit,6.5,lbs\n"
    b"2026-09-16,Pantry visit,5.0,lbs\n"
)


def _service_dept_id() -> int:
    with SessionLocal() as db:
        from app import seed
        if not db.scalar(select(Department.id)):
            seed.run()
        return db.scalar(select(Department.id).where(Department.kind == "service"))


@pytest.fixture
def world(monkeypatch):
    with SessionLocal() as db:
        db.execute(delete(MappingProfile))
        db.execute(delete(Upload))
        db.execute(delete(AuditLog))
        db.execute(delete(LoginSession))
        db.execute(delete(LoginAttempt))
        db.execute(delete(User))
        db.add_all([
            User(email=ADMIN, password_hash=hasher.hash(PW), is_admin=True),
            User(email=NOT, password_hash=hasher.hash(PW)),
        ])
        db.commit()
    admin = TestClient(app); user = TestClient(app)
    admin.post("/auth/login", json={"email": ADMIN, "password": PW}, headers=HEADERS)
    user.post("/auth/login", json={"email": NOT, "password": PW}, headers=HEADERS)
    monkeypatch.setattr(sheets, "fetch_sheet_csv", lambda sid, gid: FAKE_CSV)
    yield {"admin": admin, "user": user, "dept_id": _service_dept_id()}


SHEET_ID = "1A2b3C4d5E6f7G8h9I0jK1lM2nO3pQ4rS5tU6vW7xY8zA"
GID = "0"


def test_disabled_by_default_returns_503(world, monkeypatch):
    monkeypatch.setattr(config, "SHEETS_SYNC_ENABLED", False)
    body = {"department_id": world["dept_id"], "sheet_id": SHEET_ID, "gid": GID,
            "mapping": {"date": "date", "program": "program", "quantity": "quantity"}}
    r = world["admin"].post("/sheets/sync", json=body, headers=HEADERS)
    assert r.status_code == 503


def test_requires_admin(world, monkeypatch):
    monkeypatch.setattr(config, "SHEETS_SYNC_ENABLED", True)
    body = {"department_id": world["dept_id"], "sheet_id": SHEET_ID, "gid": GID,
            "mapping": {"date": "date", "program": "program", "quantity": "quantity"}}
    assert world["user"].post("/sheets/sync", json=body, headers=HEADERS).status_code == 403


def test_requires_csrf(world, monkeypatch):
    monkeypatch.setattr(config, "SHEETS_SYNC_ENABLED", True)
    body = {"department_id": world["dept_id"], "sheet_id": SHEET_ID, "gid": GID,
            "mapping": {"date": "date", "program": "program", "quantity": "quantity"}}
    assert world["admin"].post("/sheets/sync", json=body).status_code == 403


def test_happy_path_ingests_rows(world, monkeypatch):
    monkeypatch.setattr(config, "SHEETS_SYNC_ENABLED", True)
    body = {"department_id": world["dept_id"], "sheet_id": SHEET_ID, "gid": GID,
            "mapping": {"date": "date", "program": "program", "quantity": "quantity", "unit": "unit"}}
    r = world["admin"].post("/sheets/sync", json=body, headers=HEADERS)
    assert r.status_code == 200, r.text
    assert r.json()["inserted"] == 2
    with SessionLocal() as db:
        # Audit row recorded under the sheets action.
        actions = [a.action for a in db.scalars(select(AuditLog)).all()]
    assert "sheet_sync" in actions


def test_rejects_bad_sheet_id(world, monkeypatch):
    monkeypatch.setattr(config, "SHEETS_SYNC_ENABLED", True)
    # Un-monkeypatch fetch_sheet_csv so the validator runs for real.
    monkeypatch.setattr(sheets, "fetch_sheet_csv", sheets.fetch_sheet_csv.__wrapped__ if hasattr(sheets.fetch_sheet_csv, "__wrapped__") else sheets.fetch_sheet_csv)
    body = {"department_id": world["dept_id"], "sheet_id": "too-short", "gid": GID,
            "mapping": {"date": "date", "program": "program", "quantity": "quantity"}}
    r = world["admin"].post("/sheets/sync", json=body, headers=HEADERS)
    # Pydantic Field min_length=20 rejects before fetch is reached.
    assert r.status_code == 422


def test_uses_saved_mapping_profile(world, monkeypatch):
    monkeypatch.setattr(config, "SHEETS_SYNC_ENABLED", True)
    # Save a profile using the standard keys so it matches the fake CSV.
    with SessionLocal() as db:
        profile = MappingProfile(
            department_id=world["dept_id"],
            name="identity",
            mapping=json.dumps({"date": "date", "program": "program", "quantity": "quantity", "unit": "unit"}),
            created_by=db.scalar(select(User.id).where(User.email == ADMIN)),
        )
        db.add(profile); db.commit(); db.refresh(profile)
        pid = profile.id
    body = {"department_id": world["dept_id"], "sheet_id": SHEET_ID, "gid": GID, "profile_id": pid}
    r = world["admin"].post("/sheets/sync", json=body, headers=HEADERS)
    assert r.status_code == 200
    assert r.json()["inserted"] == 2
