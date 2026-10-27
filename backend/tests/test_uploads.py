"""SCRUM-33 upload endpoint. Posts stay all-or-nothing; student IDs hashed on
the server; new programs auto-create inside the posted department."""
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select

from app.auth import User, LoginSession, LoginAttempt, hasher
from app.database import SessionLocal
from app.main import app
from app.models import Department, Interaction, Program, hash_student_id


def count_upload_rows() -> int:
    with SessionLocal() as db:
        return db.scalar(select(func.count(Interaction.id)).where(Interaction.source == "upload")) or 0

HEADERS = {"X-BNID-Request": "1"}
EMAIL = "uploader@example.test"
PASSWORD = "upload-user-password-33"


@pytest.fixture
def client():
    # Clean upload-adjacent state so each test starts from a known DB. Keeps
    # the existing dashboard seed intact for test_api.py.
    with SessionLocal() as db:
        db.execute(delete(LoginSession))
        db.execute(delete(LoginAttempt))
        db.execute(delete(User))
        db.add(User(email=EMAIL, password_hash=hasher.hash(PASSWORD)))
        db.commit()
    with TestClient(app) as browser:
        browser.post("/auth/login", json={"email": EMAIL, "password": PASSWORD}, headers=HEADERS)
        yield browser


def valid_row(**overrides):
    base = {"date": "2026-09-15", "program": "Pantry visit", "quantity": 6.5, "unit": "lbs"}
    base.update(overrides)
    return base


def test_unauthenticated_upload_blocked():
    with TestClient(app) as browser:
        response = browser.post("/uploads", json={"department_id": 1, "rows": [valid_row()]}, headers=HEADERS)
    assert response.status_code == 401


def test_upload_requires_csrf_header(client):
    response = client.post("/uploads", json={"department_id": 1, "rows": [valid_row()]})
    assert response.status_code == 403


def test_upload_inserts_rows_with_source_upload(client):
    with SessionLocal() as db:
        dept_id = db.scalar(select(Department.id).where(Department.kind == "service"))
    before = count_upload_rows()
    response = client.post(
        "/uploads",
        json={"department_id": dept_id, "rows": [valid_row(), valid_row(quantity=4.0, date="2026-09-16")]},
        headers=HEADERS,
    )
    assert response.status_code == 200
    assert response.json()["inserted"] == 2
    assert count_upload_rows() - before == 2


def test_upload_hashes_student_ids_server_side(client):
    with SessionLocal() as db:
        dept_id = db.scalar(select(Department.id).where(Department.kind == "service"))
    response = client.post(
        "/uploads",
        json={"department_id": dept_id, "rows": [valid_row(student_id="AB12345")]},
        headers=HEADERS,
    )
    assert response.status_code == 200
    expected_hash = hash_student_id("AB12345")
    with SessionLocal() as db:
        row = db.scalars(
            select(Interaction).where(Interaction.source == "upload").order_by(Interaction.id.desc())
        ).first()
        assert row.student_hash == expected_hash
        assert row.student_hash != "AB12345"
        assert len(row.student_hash) == 64  # SHA-256 hex


def test_upload_auto_creates_missing_programs_within_department(client):
    novel_program = "SCRUM-33 fresh program"
    with SessionLocal() as db:
        dept_id = db.scalar(select(Department.id).where(Department.kind == "service"))
        # Idempotent cleanup: previous test runs may have persisted this program.
        db.execute(
            delete(Interaction).where(Interaction.program_id.in_(
                select(Program.id).where(Program.name == novel_program)
            ))
        )
        db.execute(delete(Program).where(Program.name == novel_program))
        db.commit()
    response = client.post(
        "/uploads",
        json={"department_id": dept_id, "rows": [valid_row(program=novel_program, unit="items")]},
        headers=HEADERS,
    )
    assert response.status_code == 200
    assert novel_program in response.json()["programs_created"]
    with SessionLocal() as db:
        created = db.scalar(
            select(Program).where(Program.department_id == dept_id, Program.name == novel_program)
        )
        assert created is not None
        assert created.unit == "items"


def test_upload_reuses_existing_program_without_duplicate(client):
    with SessionLocal() as db:
        row = db.execute(
            select(Program.id, Program.name, Program.department_id)
            .join(Department, Department.id == Program.department_id)
            .where(Department.kind == "service")
            .limit(1)
        ).first()
        existing_name = row.name
        dept_id = row.department_id
    response = client.post(
        "/uploads",
        json={"department_id": dept_id, "rows": [valid_row(program=existing_name)]},
        headers=HEADERS,
    )
    assert response.status_code == 200
    assert response.json()["programs_created"] == []
    with SessionLocal() as db:
        matching_count = db.scalar(
            select(func.count(Program.id)).where(
                Program.department_id == dept_id, Program.name == existing_name
            )
        )
        assert matching_count == 1


def test_upload_rejects_unknown_department(client):
    response = client.post(
        "/uploads",
        json={"department_id": 99999, "rows": [valid_row()]},
        headers=HEADERS,
    )
    assert response.status_code == 422


def test_upload_rejects_bad_date(client):
    with SessionLocal() as db:
        dept_id = db.scalar(select(Department.id))
    response = client.post(
        "/uploads",
        json={"department_id": dept_id, "rows": [valid_row(date="not-a-date")]},
        headers=HEADERS,
    )
    assert response.status_code == 422


def test_upload_rejects_negative_quantity(client):
    with SessionLocal() as db:
        dept_id = db.scalar(select(Department.id))
    response = client.post(
        "/uploads",
        json={"department_id": dept_id, "rows": [valid_row(quantity=-1.5)]},
        headers=HEADERS,
    )
    assert response.status_code == 422


def test_upload_is_all_or_nothing_when_a_row_is_invalid(client):
    with SessionLocal() as db:
        dept_id = db.scalar(select(Department.id).where(Department.kind == "service"))
    before = count_upload_rows()
    response = client.post(
        "/uploads",
        json={
            "department_id": dept_id,
            "rows": [valid_row(), valid_row(date="garbage"), valid_row()],
        },
        headers=HEADERS,
    )
    assert response.status_code == 422
    # Nothing from the bad batch should have landed.
    assert count_upload_rows() == before


def test_upload_row_limit_enforced(client):
    with SessionLocal() as db:
        dept_id = db.scalar(select(Department.id))
    oversize = [valid_row()] * 10_001
    response = client.post(
        "/uploads",
        json={"department_id": dept_id, "rows": oversize},
        headers=HEADERS,
    )
    assert response.status_code == 422
