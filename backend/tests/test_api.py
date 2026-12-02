"""
tests/test_api.py — first automated tests (run with:  pytest  inside backend/).

They use a throw-away SQLite database so they never touch Postgres, and they
seed it with the same fake-data script the app uses.
"""

import os

# Point the app at a temp SQLite file BEFORE importing it, so config.py picks it up.
os.environ["DATABASE_URL"] = "sqlite:///./test.db"

from fastapi.testclient import TestClient   # noqa: E402  (import after env var on purpose)

from app import seed                         # noqa: E402
from app.main import app                     # noqa: E402

client = TestClient(app)                     # fake browser that calls the API in-process


def setup_module(_):
    """pytest runs this once before the tests in this file: fill the test DB."""
    seed.run()
    from app.auth import User, hasher
    from app.database import SessionLocal
    from sqlalchemy import select
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == "metrics@example.test"))
        if not user:
            db.add(User(email="metrics@example.test", password_hash=hasher.hash("metrics-test-password"), is_admin=True))
            db.commit()
    response = client.post("/auth/login", json={"email": "metrics@example.test", "password": "metrics-test-password"}, headers={"X-BNID-Request": "1"})
    assert response.status_code == 200


def test_health():
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok"}


def test_departments_listed():
    names = [d["name"] for d in client.get("/departments").json()]
    assert "Retriever Essentials" in names


def test_summary_has_three_kpis():
    body = client.get("/metrics/summary").json()
    assert set(body) == {"interactions", "total_quantity", "students_served", "provenance"}
    assert isinstance(body["provenance"], dict)
    assert "interactions" in body["provenance"]
    assert "students_served" in body["provenance"]
    assert "food_distributed" in body["provenance"]
    assert "attendance" in body["provenance"]
    assert body["interactions"] > 0


def test_department_filter_reduces_counts():
    all_rows = client.get("/metrics/summary").json()["interactions"]
    dept = client.get("/departments").json()[0]["id"]
    some = client.get(f"/metrics/summary?department_id={dept}").json()["interactions"]
    assert 0 < some < all_rows


def test_small_cell_suppression():
    body = client.get(
        "/metrics/summary?start=2025-12-27&end=2025-12-27"
    ).json()

    assert body["students_served"] == "<5"
    assert body["provenance"]["students_served"] == []


def test_provenance_has_valid_structure():
    response = client.get("/metrics/summary")
    assert response.status_code == 200

    provenance = response.json()["provenance"]

    for metric in provenance.values():
        assert isinstance(metric, list)

        for source in metric:
            assert set(source) == {"department", "latest_upload"}
            assert isinstance(source["department"], str)
            assert (
                source["latest_upload"] is None
                or isinstance(source["latest_upload"], str)
            )


def test_provenance_respects_department_filter():
    dept = client.get("/departments").json()[0]

    response = client.get(
        f"/metrics/summary?department_id={dept['id']}"
    )
    assert response.status_code == 200

    sources = response.json()["provenance"]["interactions"]

    assert len(sources) == 1
    assert sources[0]["department"] == dept["name"]


def test_provenance_respects_date_filter():
    response = client.get(
        "/metrics/summary?start=2099-01-01&end=2099-01-01"
    )
    assert response.status_code == 200

    body = response.json()

    assert body["interactions"] == 0
    assert body["students_served"] == "<5"

    for sources in body["provenance"].values():
        assert sources == []


def test_trend_is_sorted_by_month():
    periods = [p["period"] for p in client.get("/metrics/trend").json()]
    assert periods == sorted(periods) and len(periods) >= 12


def test_programs_carry_units_and_value():
    rows = client.get("/metrics/programs").json()
    pantry = next(r for r in rows if r["program"] == "Pantry visit")
    assert pantry["unit"] == "lbs"
    assert pantry["estimated_value_usd"] > 0          # USDA $ estimate present for pounds
    visits = next(r for r in rows if r["unit"] == "visits")
    assert visits["estimated_value_usd"] is None      # ...and absent for non-food programs


# ---------------------------------------------------------------------------
# security tests — if any of these fail, a protection was removed by mistake
# ---------------------------------------------------------------------------
def test_security_headers_on_every_response():
    r = client.get("/health")
    assert r.headers["X-Content-Type-Options"] == "nosniff"
    assert r.headers["X-Frame-Options"] == "DENY"
    assert r.headers["Cache-Control"] == "no-store"
    assert "default-src 'none'" in r.headers["Content-Security-Policy"]


def test_rejects_bad_input():
    # negative / zero department ids are impossible → 422, not a 500 or an empty answer
    assert client.get("/metrics/summary?department_id=0").status_code == 422
    assert client.get("/metrics/summary?department_id=abc").status_code == 422
    # end before start is a client mistake → 422
    assert client.get("/metrics/summary?start=2026-09-01&end=2026-01-01").status_code == 422
    # garbage in the date box must not crash the server
    assert client.get("/metrics/trend?start=' OR 1=1 --").status_code == 422


def test_small_cell_suppression_never_leaks_tiny_counts():
    # every students_served value the API returns is either >= 5 or the string "<5"
    for row in client.get("/metrics/programs").json():
        v = row["students_served"]
        assert v == "<5" or (isinstance(v, int) and v >= 5)


def test_student_ids_are_never_stored_raw():
    from app.models import hash_student_id
    h = hash_student_id("AB12345")
    assert len(h) == 64 and "AB12345" not in h          # 64-char hex fingerprint
    assert h == hash_student_id(" ab12345 ")             # same student → same hash
    assert h != hash_student_id("AB12346")               # different student → different hash


def test_suppression_threshold():
    """Counts from 0 to 4 are hidden; counts of 5 or more are visible."""
    from app.main import suppress

    for count in range(5):
        assert suppress(count) == "<5"

    assert suppress(5) == 5
    assert suppress(10) == 10


# ---------------------------------------------------------------------------
# SCRUM-45: CSV export
# ---------------------------------------------------------------------------
def test_export_requires_auth():
    # Fresh anonymous TestClient — no cookies on this instance.
    from fastapi.testclient import TestClient
    with TestClient(app) as anon:
        assert anon.get("/export").status_code == 401


def test_export_returns_csv_with_filename_and_header():
    r = client.get("/export")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/csv")
    assert 'attachment; filename="bnid-export-' in r.headers["content-disposition"]
    first_line = r.text.splitlines()[0]
    assert first_line == "department,program,unit,interactions,total_quantity,students_served,estimated_value_usd"


def test_export_respects_department_filter():
    dept = client.get("/departments").json()[0]
    filtered = client.get(f"/export?department_id={dept['id']}").text.splitlines()[1:]
    assert len(filtered) > 0
    # Every data row names the selected department in column 1.
    for line in filtered:
        assert line.split(",")[0] == dept["name"]


def test_export_suppresses_small_cells():
    # A single Saturday produces zero rows → students_served column reads "<5"
    # wherever it appears. Use a very narrow range and check the column directly.
    rows = client.get("/export?start=2025-12-27&end=2025-12-27").text.splitlines()[1:]
    for line in rows:
        students = line.split(",")[5]
        assert students == "<5" or (students.isdigit() and int(students) >= 5)


def test_export_writes_audit_log():
    from app.models import AuditLog
    from app.database import SessionLocal
    from sqlalchemy import func as sfunc, select as sselect
    with SessionLocal() as db:
        before = db.scalar(sselect(sfunc.count(AuditLog.id)).where(AuditLog.action == "export")) or 0
    assert client.get("/export").status_code == 200
    with SessionLocal() as db:
        after = db.scalar(sselect(sfunc.count(AuditLog.id)).where(AuditLog.action == "export")) or 0
    assert after == before + 1


# ---------------------------------------------------------------------------
# SCRUM-244: manual aggregate entry
# ---------------------------------------------------------------------------
HEADERS = {"X-BNID-Request": "1"}


def _service_dept_id() -> int:
    from app.database import SessionLocal
    from sqlalchemy import select as sselect
    from app.models import Department
    with SessionLocal() as db:
        return db.scalar(sselect(Department.id).where(Department.kind == "service"))


def test_aggregate_entry_requires_auth():
    with TestClient(app) as anon:
        response = anon.post(
            "/interactions/aggregate",
            json={"department_id": 1, "program": "Fair", "unit": "attendees", "occurred_on": "2026-10-01", "quantity": 100},
            headers=HEADERS,
        )
        assert response.status_code == 401


def test_aggregate_entry_requires_csrf_header():
    response = client.post(
        "/interactions/aggregate",
        json={"department_id": _service_dept_id(), "program": "Fair", "unit": "attendees", "occurred_on": "2026-10-01", "quantity": 100},
    )
    assert response.status_code == 403


def test_aggregate_entry_inserts_single_interaction_and_audits():
    from app.models import AuditLog, Interaction, Program
    from app.database import SessionLocal
    from sqlalchemy import func as sfunc, select as sselect
    dept_id = _service_dept_id()
    program_name = "SCRUM-244 resource fair"
    with SessionLocal() as db:
        db.execute(sselect(Program).where(Program.name == program_name))  # no-op; keep style
        before_rows = db.scalar(sselect(sfunc.count(Interaction.id)).where(Interaction.source == "manual_aggregate")) or 0
        before_audit = db.scalar(sselect(sfunc.count(AuditLog.id)).where(AuditLog.action == "aggregate_entry")) or 0
    response = client.post(
        "/interactions/aggregate",
        json={
            "department_id": dept_id,
            "program": program_name,
            "unit": "attendees",
            "occurred_on": "2026-10-15",
            "quantity": 230,
            "note": "Welcome Week fair",
        },
        headers=HEADERS,
    )
    assert response.status_code == 200
    body = response.json()
    assert body["inserted"] == 1
    assert body["program_created"] is True
    assert body["unit"] == "attendees"
    with SessionLocal() as db:
        after_rows = db.scalar(sselect(sfunc.count(Interaction.id)).where(Interaction.source == "manual_aggregate")) or 0
        after_audit = db.scalar(sselect(sfunc.count(AuditLog.id)).where(AuditLog.action == "aggregate_entry")) or 0
        row = db.scalar(sselect(Interaction).where(Interaction.source == "manual_aggregate").order_by(Interaction.id.desc()))
    assert after_rows == before_rows + 1
    assert after_audit == before_audit + 1
    assert row.quantity == 230
    assert row.student_hash is None


def test_aggregate_entry_rejects_unknown_department():
    response = client.post(
        "/interactions/aggregate",
        json={"department_id": 999999, "program": "X", "unit": "visits", "occurred_on": "2026-10-15", "quantity": 1},
        headers=HEADERS,
    )
    assert response.status_code == 422


def test_aggregate_entry_rejects_non_positive_quantity():
    response = client.post(
        "/interactions/aggregate",
        json={"department_id": _service_dept_id(), "program": "X", "unit": "visits", "occurred_on": "2026-10-15", "quantity": 0},
        headers=HEADERS,
    )
    assert response.status_code == 422


def test_aggregate_entry_reuses_existing_program():
    """Submitting twice for the same (department, program) must not create a
    duplicate Program row — the second call reuses the first one."""
    from app.models import Program
    from app.database import SessionLocal
    from sqlalchemy import func as sfunc, select as sselect
    dept_id = _service_dept_id()
    program_name = "SCRUM-244 reused program"
    payload = {
        "department_id": dept_id,
        "program": program_name,
        "unit": "visits",
        "occurred_on": "2026-10-20",
        "quantity": 5,
    }
    first = client.post("/interactions/aggregate", json=payload, headers=HEADERS)
    assert first.status_code == 200 and first.json()["program_created"] is True
    second = client.post("/interactions/aggregate", json={**payload, "occurred_on": "2026-10-21"}, headers=HEADERS)
    assert second.status_code == 200 and second.json()["program_created"] is False
    with SessionLocal() as db:
        count = db.scalar(sselect(sfunc.count(Program.id)).where(
            Program.department_id == dept_id, Program.name == program_name
        ))
        assert count == 1
# ---------------------------------------------------------------------------
# SCRUM-134: Office/program comparison endpoint
# ---------------------------------------------------------------------------
def test_office_program_endpoint():
    response = client.get("/metrics/by-office-program")
    assert response.status_code == 200
    assert response.json() == client.get("/metrics/programs").json()


def test_office_program_department_filter():
    dept = client.get("/departments").json()[0]
    response = client.get(
        f"/metrics/by-office-program?department_id={dept['id']}"
    )
    assert response.status_code == 200
    rows = response.json()
    assert len(rows) > 0
    assert all(row["department"] == dept["name"] for row in rows)


def test_office_program_requires_auth():
    with TestClient(app) as anon:
        assert anon.get("/metrics/by-office-program").status_code == 401


def test_provenance_latest_upload():
    from datetime import date, datetime
    from sqlalchemy import select
    from app.auth import User
    from app.database import SessionLocal
    from app.models import Program, Interaction, Upload
    from app.main import metric_provenance

    with SessionLocal() as db:
        program = db.scalar(select(Program))
        user = db.scalar(select(User))

        for day, status in [(1, "accepted"), (2, "accepted"), (3, "rejected")]:
            upload = Upload(
                department_id=program.department_id,
                uploader_id=user.id,
                file_name=f"provenance-test-{day}.csv",
                row_count=1,
                status=status,
                fingerprint=f"provenance-test-{day}",
                created_at=datetime(2098, 1, day),
            )
            db.add(upload)
            db.flush()

            db.add(Interaction(
                department_id=program.department_id,
                program_id=program.id,
                occurred_on=date(2098, 1, 1),
                quantity=1,
                upload_id=upload.id,
                source="upload",
            ))

        db.flush()

        sources = metric_provenance(
            db,
            [Interaction.occurred_on == date(2098, 1, 1)],
        )

        assert len(sources) == 1
        assert sources[0]["latest_upload"] == "2098-01-02T00:00:00"

        db.rollback()



def test_provenance_department_privacy():
    from datetime import date
    from sqlalchemy import select
    from app.database import SessionLocal
    from app.models import Program, Interaction, hash_student_id
    from app.main import metric_provenance

    with SessionLocal() as db:
        first = db.scalar(select(Program))

        second = db.scalar(
            select(Program).where(
                Program.department_id != first.department_id
            )
        )

        for program, count in [(first, 6), (second, 3)]:
            for i in range(count):
                db.add(Interaction(
                    department_id=program.department_id,
                    program_id=program.id,
                    occurred_on=date(2098, 2, 1),
                    quantity=1,
                    student_hash=hash_student_id(
                        f"TEST-{program.id}-{i}"
                    ),
                    source="manual",
                ))

        db.flush()

        conds = [
            Interaction.occurred_on == date(2098, 2, 1)
        ]

        assert len(metric_provenance(db, conds)) == 2

        assert metric_provenance(
            db, conds, protect_students=True
        ) == []

        db.rollback()