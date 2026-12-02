"""SCRUM-240 + SCRUM-256: population_tag persistence + /metrics/populations.

Reuses the login+clean pattern from test_interactions.py. Admin writer so we
don't fight department scoping; that path is covered in test_interactions.py.
"""
from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from app.auth import LoginAttempt, LoginSession, User, hasher
from app.database import SessionLocal
from app.main import app
from app.models import AuditLog, Department, Interaction, Program, Upload


HEADERS = {"X-BNID-Request": "1"}
EMAIL = "pops@example.test"
PASSWORD = "populations-user-password-240"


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


def test_tag_list_endpoint(client):
    r = client.get("/metrics/populations/tags")
    assert r.status_code == 200
    tags = [row["tag"] for row in r.json()]
    assert "veteran" in tags and "grad" in tags and "first_gen" in tags


def test_record_with_valid_population_persists_it(client):
    payload = {
        "department_id": _service_dept_id(),
        "program": "Pantry visit",
        "unit": "lbs",
        "occurred_on": "2026-09-15",
        "quantity": 2.0,
        "student_id": "AB10101",
        "population_tag": "veteran",
    }
    r = client.post("/interactions", json=payload, headers=HEADERS)
    assert r.status_code == 200, r.text
    with SessionLocal() as db:
        row = db.scalar(select(Interaction).order_by(Interaction.id.desc()))
        assert row.population_tag == "veteran"


def test_record_rejects_unknown_population_tag(client):
    payload = {
        "department_id": _service_dept_id(),
        "program": "Pantry visit",
        "unit": "lbs",
        "occurred_on": "2026-09-15",
        "quantity": 1.0,
        "population_tag": "freshman",  # not in POPULATION_TAGS
    }
    r = client.post("/interactions", json=payload, headers=HEADERS)
    assert r.status_code == 422
    assert "Unknown population" in r.text


def test_populations_summary_lists_each_tag(client):
    r = client.get("/metrics/populations")
    assert r.status_code == 200
    body = r.json()
    tags = [row["tag"] for row in body["tags"]]
    assert "veteran" in tags
    # Seed creates many interactions with population_tag; veteran headcount
    # should either be an int ≥ 0 or the suppression string "<5".
    for row in body["tags"]:
        assert "headcount" in row and "interactions" in row


def test_populations_detail_breakdown_by_department(client):
    # Insert a handful of rows under one tag so suppression definitely passes.
    dept_id = _service_dept_id()
    with SessionLocal() as db:
        prog = db.scalar(select(Program).where(Program.department_id == dept_id))
        for n in range(7):
            db.add(Interaction(
                department_id=dept_id,
                program_id=prog.id,
                occurred_on=date(2026, 9, 10),
                quantity=1.0,
                student_hash=f"vet{n:03d}" + "0" * 50,
                source="manual",
                population_tag="veteran",
            ))
        db.commit()

    r = client.get("/metrics/populations?tag=veteran")
    assert r.status_code == 200
    body = r.json()
    assert body["tag"] == "veteran"
    assert body["label"] == "Veteran students"
    # Can't assume exact count because seed data varies; just check structure.
    assert "by_department" in body
    assert all("department" in r and "interactions" in r for r in body["by_department"])


def test_populations_small_cell_suppression(client):
    # Only 2 distinct students with "international" tag — headcount must suppress.
    dept_id = _service_dept_id()
    with SessionLocal() as db:
        db.execute(delete(Interaction).where(Interaction.population_tag == "international"))
        prog = db.scalar(select(Program).where(Program.department_id == dept_id))
        for n in range(2):
            db.add(Interaction(
                department_id=dept_id,
                program_id=prog.id,
                occurred_on=date(2026, 9, 11),
                quantity=1.0,
                student_hash=f"intl{n}" + "0" * 50,
                source="manual",
                population_tag="international",
            ))
        db.commit()

    r = client.get("/metrics/populations?tag=international")
    assert r.status_code == 200
    body = r.json()
    assert body["headcount"] == "<5"


def test_populations_detail_rejects_unknown_tag(client):
    r = client.get("/metrics/populations?tag=nope")
    assert r.status_code == 422


# ---- SCRUM-47/256 hotfix: blank cells + hyphen/space tag normalization ----

def test_record_normalises_hyphenated_population_tag(client):
    """SCRUM-256: 'First-gen' and 'first gen' must both land as 'first_gen'."""
    for raw in ["First-gen", "first gen", "FIRST_GEN", "first_gen"]:
        payload = {
            "department_id": _service_dept_id(),
            "program": "Pantry visit",
            "unit": "lbs",
            "occurred_on": "2026-09-15",
            "quantity": 1.0,
            "population_tag": raw,
        }
        r = client.post("/interactions", json=payload, headers=HEADERS)
        assert r.status_code == 200, (raw, r.text)
    with SessionLocal() as db:
        rows = db.scalars(select(Interaction).order_by(Interaction.id.desc()).limit(4)).all()
        assert all(r.population_tag == "first_gen" for r in rows), [r.population_tag for r in rows]


def test_upload_blank_optional_cells_and_hyphenated_population_succeed(client):
    """SCRUM-47/256: a sheet with blank student_id, blank population, AND a
    'First-gen' / 'first gen' population in the mix must ingest; both values
    land as 'first_gen', blank rows land as NULL."""
    import io, json as _json
    csv_bytes = (
        "date,program,quantity,unit,student_id,population\n"
        "2026-09-01,Pantry,1,lbs,,\n"                       # all optional blank
        "2026-09-02,Pantry,2,lbs,AB10001,First-gen\n"       # hyphenated
        "2026-09-03,Pantry,3,lbs,AB10002,first gen\n"       # space-separated
        "2026-09-04,Pantry,4,lbs,AB10003,\n"                # blank population only
    ).encode("utf-8")
    mapping = {
        "date": "date", "program": "program", "quantity": "quantity",
        "unit": "unit", "student_id": "student_id", "population": "population",
    }
    r = client.post(
        "/uploads",
        data={"department_id": _service_dept_id(), "mapping": _json.dumps(mapping)},
        files={"file": ("mixed.csv", io.BytesIO(csv_bytes), "text/csv")},
        headers=HEADERS,
    )
    assert r.status_code == 200, r.text
    assert r.json()["inserted"] == 4

    with SessionLocal() as db:
        rows = db.scalars(
            select(Interaction).order_by(Interaction.id.desc()).limit(4)
        ).all()
        tags = sorted((row.population_tag or "") for row in rows)
        # Two first_gen rows + two blank rows.
        assert tags == ["", "", "first_gen", "first_gen"], tags
