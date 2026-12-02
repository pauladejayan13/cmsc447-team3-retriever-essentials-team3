"""SCRUM-33/34 upload endpoint tests. Multipart file + mapping; all-or-nothing;
history read-back; dup detection; audit log."""
import io
import json

import pandas as pd
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select

from app.auth import User, UserDepartment, LoginSession, LoginAttempt, hasher
from app.database import SessionLocal
from app.main import app
from app.models import AuditLog, Department, Interaction, Program, Upload, hash_student_id


HEADERS = {"X-BNID-Request": "1"}
EMAIL = "uploader@example.test"
PASSWORD = "upload-user-password-33"


def count_upload_rows() -> int:
    with SessionLocal() as db:
        return db.scalar(select(func.count(Interaction.id)).where(Interaction.source == "upload")) or 0


@pytest.fixture
def client():
    with SessionLocal() as db:
        db.execute(delete(Upload))
        db.execute(delete(AuditLog))
        db.execute(delete(LoginSession))
        db.execute(delete(LoginAttempt))
        db.execute(delete(UserDepartment))
        db.execute(delete(User))
        from app import seed
        if not db.scalar(select(Department.id)):
            seed.run()
        # Contributor with the service department so writes land but admin-only
        # routes (SCRUM-253 delete) still 403 the way the negative tests expect.
        u = User(email=EMAIL, password_hash=hasher.hash(PASSWORD), role="contributor")
        db.add(u); db.flush()
        for d_id in db.scalars(select(Department.id).where(Department.kind == "service")).all():
            db.add(UserDepartment(user_id=u.id, department_id=d_id))
        db.commit()
    with TestClient(app) as browser:
        browser.post("/auth/login", json={"email": EMAIL, "password": PASSWORD}, headers=HEADERS)
        yield browser


def make_csv(rows: list[dict], columns: list[str] | None = None) -> bytes:
    cols = columns or list(rows[0].keys())
    buf = io.StringIO()
    buf.write(",".join(cols) + "\n")
    for r in rows:
        buf.write(",".join(str(r.get(c, "")) for c in cols) + "\n")
    return buf.getvalue().encode()


def default_rows(n: int = 2, start_day: int = 15, **overrides) -> list[dict]:
    rows = []
    for i in range(n):
        row = {"date": f"2026-09-{start_day + i:02d}", "program": "Pantry visit", "quantity": 6.5, "unit": "lbs"}
        row.update(overrides)
        rows.append(row)
    return rows


def default_mapping(columns: list[str]) -> str:
    # Identity mapping when columns already have the standard names.
    return json.dumps({c: c for c in columns})


def post_upload(client, dept_id, rows, file_name="data.csv", mapping=None, raw_bytes=None):
    if raw_bytes is not None:
        file_bytes = raw_bytes
        cols = []
    else:
        cols = list(rows[0].keys())
        file_bytes = make_csv(rows)
    mapping_json = mapping if mapping is not None else default_mapping(cols)
    content_type = "text/csv" if file_name.endswith(".csv") else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    return client.post(
        "/uploads",
        files={"file": (file_name, file_bytes, content_type)},
        data={"department_id": str(dept_id), "mapping": mapping_json},
        headers=HEADERS,
    )


def service_dept_id() -> int:
    with SessionLocal() as db:
        return db.scalar(select(Department.id).where(Department.kind == "service"))


# ---------------------------------------------------------------------------
# auth / csrf
# ---------------------------------------------------------------------------
def test_unauthenticated_upload_blocked():
    with TestClient(app) as browser:
        response = browser.post(
            "/uploads",
            files={"file": ("x.csv", b"date,program,quantity\n", "text/csv")},
            data={"department_id": "1", "mapping": "{}"},
            headers=HEADERS,
        )
    assert response.status_code == 401


def test_upload_requires_csrf_header(client):
    response = client.post(
        "/uploads",
        files={"file": ("x.csv", b"date,program,quantity\n2026-09-15,Pantry visit,6.5\n", "text/csv")},
        data={"department_id": str(service_dept_id()), "mapping": json.dumps({"date": "date", "program": "program", "quantity": "quantity"})},
    )
    assert response.status_code == 403


# ---------------------------------------------------------------------------
# preview
# ---------------------------------------------------------------------------
def test_preview_returns_columns_and_sample(client):
    rows = default_rows(n=3)
    response = client.post(
        "/uploads/preview",
        files={"file": ("sample.csv", make_csv(rows), "text/csv")},
        headers=HEADERS,
    )
    assert response.status_code == 200
    body = response.json()
    assert body["columns"] == ["date", "program", "quantity", "unit"]
    assert body["row_count"] == 3
    assert len(body["rows"]) == 3


def test_preview_rejects_unsupported_type(client):
    response = client.post(
        "/uploads/preview",
        files={"file": ("notes.pdf", b"%PDF-", "application/pdf")},
        headers=HEADERS,
    )
    assert response.status_code == 415


def test_preview_rejects_legacy_xls_with_clear_error(client):
    response = client.post(
        "/uploads/preview",
        files={"file": ("old.xls", b"legacy", "application/vnd.ms-excel")},
        headers=HEADERS,
    )
    assert response.status_code == 415
    assert ".xlsx" in response.json()["detail"]


# ---------------------------------------------------------------------------
# core create-upload path
# ---------------------------------------------------------------------------
def test_upload_inserts_rows_with_source_upload(client):
    dept_id = service_dept_id()
    before = count_upload_rows()
    response = post_upload(client, dept_id, default_rows(n=2))
    assert response.status_code == 200
    body = response.json()
    assert body["inserted"] == 2
    assert body["errors"] == []
    assert count_upload_rows() - before == 2


def test_upload_accepts_xlsx(client):
    dept_id = service_dept_id()
    rows = default_rows(n=2, start_day=20)
    df = pd.DataFrame(rows)
    buf = io.BytesIO()
    df.to_excel(buf, index=False, engine="openpyxl")
    before = count_upload_rows()
    response = post_upload(client, dept_id, rows, file_name="data.xlsx", raw_bytes=buf.getvalue())
    assert response.status_code == 200
    assert count_upload_rows() - before == 2


def test_upload_applies_column_mapping(client):
    """Stakeholder export names ('Visit Date', 'Item Type', 'Poundage') map to
    the standard keys via the mapping field."""
    dept_id = service_dept_id()
    rows = [
        {"Visit Date": "2026-09-25", "Item Type": "Pantry visit", "Poundage": 7.0, "Unit": "lbs"},
        {"Visit Date": "2026-09-26", "Item Type": "Pantry visit", "Poundage": 5.5, "Unit": "lbs"},
    ]
    mapping = json.dumps({"Visit Date": "date", "Item Type": "program", "Poundage": "quantity", "Unit": "unit"})
    before = count_upload_rows()
    response = post_upload(client, dept_id, rows, mapping=mapping)
    assert response.status_code == 200
    assert response.json()["inserted"] == 2
    assert count_upload_rows() - before == 2


def test_upload_hashes_student_ids_server_side(client):
    dept_id = service_dept_id()
    response = post_upload(client, dept_id, default_rows(n=1, student_id="AB12345"))
    assert response.status_code == 200
    expected = hash_student_id("AB12345")
    with SessionLocal() as db:
        row = db.scalars(
            select(Interaction).where(Interaction.source == "upload").order_by(Interaction.id.desc())
        ).first()
        assert row.student_hash == expected
        assert "AB12345" not in row.student_hash
        assert len(row.student_hash) == 64


def test_upload_auto_creates_missing_programs_within_department(client):
    novel = "SCRUM-33 fresh program"
    dept_id = service_dept_id()
    with SessionLocal() as db:
        db.execute(
            delete(Interaction).where(Interaction.program_id.in_(
                select(Program.id).where(Program.name == novel)
            ))
        )
        db.execute(delete(Program).where(Program.name == novel))
        db.commit()
    response = post_upload(client, dept_id, default_rows(n=1, program=novel, unit="items"))
    assert response.status_code == 200
    assert novel in response.json()["programs_created"]
    with SessionLocal() as db:
        created = db.scalar(
            select(Program).where(Program.department_id == dept_id, Program.name == novel)
        )
        assert created is not None
        assert created.unit == "items"


# ---------------------------------------------------------------------------
# validation failures
# ---------------------------------------------------------------------------
def test_upload_rejects_unknown_department(client):
    response = post_upload(client, 99999, default_rows(n=1))
    assert response.status_code == 422


def test_upload_rejects_missing_required_column(client):
    dept_id = service_dept_id()
    rows = [{"date": "2026-09-15", "program": "Pantry visit"}]  # no quantity
    response = post_upload(client, dept_id, rows)
    assert response.status_code == 422
    assert "quantity" in response.json()["detail"]


def test_upload_rejects_bad_date_with_per_row_errors(client):
    dept_id = service_dept_id()
    rows = default_rows(n=2)
    rows[1]["date"] = "not-a-date"
    before = count_upload_rows()
    response = post_upload(client, dept_id, rows)
    assert response.status_code == 422
    detail = response.json()["detail"]
    errors = detail["errors"] if isinstance(detail, dict) else detail
    assert any(e["row"] == 2 and e["field"] == "date" for e in errors)
    assert count_upload_rows() == before


def test_upload_rejects_negative_quantity_with_per_row_errors(client):
    dept_id = service_dept_id()
    rows = default_rows(n=1, quantity=-1.5)
    before = count_upload_rows()
    response = post_upload(client, dept_id, rows)
    assert response.status_code == 422
    detail = response.json()["detail"]
    errors = detail["errors"] if isinstance(detail, dict) else detail
    assert any(e["row"] == 1 and e["field"] == "quantity" for e in errors)
    assert count_upload_rows() == before


def test_upload_is_all_or_nothing_when_a_row_is_invalid(client):
    dept_id = service_dept_id()
    rows = default_rows(n=3)
    rows[1]["date"] = "garbage"
    before = count_upload_rows()
    response = post_upload(client, dept_id, rows)
    assert response.status_code == 422
    assert count_upload_rows() == before


# ---------------------------------------------------------------------------
# size and type gates
# ---------------------------------------------------------------------------
def test_upload_rejects_unsupported_file_type(client):
    dept_id = service_dept_id()
    response = client.post(
        "/uploads",
        files={"file": ("tiny.pdf", b"%PDF-1.4\n", "application/pdf")},
        data={"department_id": str(dept_id), "mapping": "{}"},
        headers=HEADERS,
    )
    assert response.status_code == 415


def test_upload_rejects_file_over_10mb(client):
    dept_id = service_dept_id()
    header = b"date,program,quantity\n"
    # Just over 10 MB of filler content.
    bulk = (b"2026-09-15,Pantry visit,1\n") * (10 * 1024 * 1024 // 26 + 1000)
    big = header + bulk
    assert len(big) > 10 * 1024 * 1024
    response = client.post(
        "/uploads",
        files={"file": ("big.csv", big, "text/csv")},
        data={"department_id": str(dept_id), "mapping": json.dumps({"date": "date", "program": "program", "quantity": "quantity"})},
        headers=HEADERS,
    )
    assert response.status_code == 413


# ---------------------------------------------------------------------------
# duplicate detection + audit
# ---------------------------------------------------------------------------
def test_upload_rejects_exact_duplicate_for_same_department_and_range(client):
    dept_id = service_dept_id()
    rows = default_rows(n=2, start_day=15)
    first = post_upload(client, dept_id, rows)
    assert first.status_code == 200
    second = post_upload(client, dept_id, rows)
    assert second.status_code == 409


def test_upload_writes_audit_log_entries(client):
    dept_id = service_dept_id()
    with SessionLocal() as db:
        before = db.scalar(select(func.count(AuditLog.id)).where(AuditLog.action == "upload")) or 0
    assert post_upload(client, dept_id, default_rows(n=1, start_day=20)).status_code == 200
    with SessionLocal() as db:
        after = db.scalar(select(func.count(AuditLog.id)).where(AuditLog.action == "upload")) or 0
    assert after == before + 1


def test_upload_writes_audit_log_on_rejection(client):
    dept_id = service_dept_id()
    with SessionLocal() as db:
        before = db.scalar(select(func.count(AuditLog.id)).where(AuditLog.action == "upload_rejected")) or 0
    rows = default_rows(n=1)
    rows[0]["quantity"] = -5
    post_upload(client, dept_id, rows)
    with SessionLocal() as db:
        after = db.scalar(select(func.count(AuditLog.id)).where(AuditLog.action == "upload_rejected")) or 0
    assert after == before + 1


# ---------------------------------------------------------------------------
# SCRUM-34: history
# ---------------------------------------------------------------------------
def test_uploads_history_lists_newest_first(client):
    dept_id = service_dept_id()
    with SessionLocal() as db:
        db.execute(delete(Upload))
        db.commit()
    assert post_upload(client, dept_id, default_rows(n=1, start_day=10), file_name="first.csv").status_code == 200
    assert post_upload(client, dept_id, default_rows(n=1, start_day=11), file_name="second.csv").status_code == 200

    response = client.get("/uploads")
    assert response.status_code == 200
    body = response.json()
    assert [u["file_name"] for u in body[:2]] == ["second.csv", "first.csv"]
    first = body[0]
    assert first["department"]
    assert first["uploader"] == EMAIL
    assert first["row_count"] == 1
    assert first["status"] == "accepted"
    assert "timestamp" in first


def test_uploads_history_requires_auth():
    with TestClient(app) as browser:
        assert browser.get("/uploads").status_code == 401


# ---------------------------------------------------------------------------
# SCRUM-253: admin delete upload
# ---------------------------------------------------------------------------
ADMIN_EMAIL = "admin@example.test"
ADMIN_PASSWORD = "admin-user-password-253"


@pytest.fixture
def admin_client():
    """Fresh DB state with one admin uploader signed in."""
    with SessionLocal() as db:
        db.execute(delete(Upload))
        db.execute(delete(Interaction).where(Interaction.source == "upload"))
        db.execute(delete(AuditLog))
        db.execute(delete(LoginSession))
        db.execute(delete(LoginAttempt))
        db.execute(delete(User))
        db.add(User(email=ADMIN_EMAIL, password_hash=hasher.hash(ADMIN_PASSWORD), is_admin=True))
        db.commit()
    with TestClient(app) as browser:
        browser.post("/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD}, headers=HEADERS)
        yield browser


def test_delete_upload_removes_rows_and_audit_logs(admin_client):
    dept_id = service_dept_id()
    response = post_upload(admin_client, dept_id, default_rows(n=3, start_day=1))
    assert response.status_code == 200
    with SessionLocal() as db:
        upload_id = db.scalar(select(Upload.id).order_by(Upload.id.desc()))
        rows_for_upload = db.scalar(
            select(func.count(Interaction.id)).where(Interaction.upload_id == upload_id)
        )
    assert rows_for_upload == 3

    result = admin_client.delete(f"/uploads/{upload_id}", headers=HEADERS)
    assert result.status_code == 200
    assert result.json() == {"deleted": True, "rows_removed": 3}

    with SessionLocal() as db:
        assert db.get(Upload, upload_id) is None
        remaining = db.scalar(
            select(func.count(Interaction.id)).where(Interaction.upload_id == upload_id)
        )
        assert remaining == 0
        audit = db.scalar(
            select(func.count(AuditLog.id)).where(AuditLog.action == "upload_deleted")
        )
        assert audit == 1


def test_delete_upload_requires_admin(client):
    """A signed-in but non-admin uploader cannot delete."""
    dept_id = service_dept_id()
    response = post_upload(client, dept_id, default_rows(n=1, start_day=7))
    assert response.status_code == 200
    with SessionLocal() as db:
        upload_id = db.scalar(select(Upload.id).order_by(Upload.id.desc()))
    result = client.delete(f"/uploads/{upload_id}", headers=HEADERS)
    assert result.status_code == 403
    with SessionLocal() as db:
        assert db.get(Upload, upload_id) is not None


def test_delete_upload_requires_csrf_header(admin_client):
    dept_id = service_dept_id()
    assert post_upload(admin_client, dept_id, default_rows(n=1, start_day=8)).status_code == 200
    with SessionLocal() as db:
        upload_id = db.scalar(select(Upload.id).order_by(Upload.id.desc()))
    assert admin_client.delete(f"/uploads/{upload_id}").status_code == 403


def test_delete_upload_unauthenticated_blocked():
    with TestClient(app) as anon:
        assert anon.delete("/uploads/1", headers=HEADERS).status_code == 401


def test_delete_upload_missing_returns_404(admin_client):
    assert admin_client.delete("/uploads/999999", headers=HEADERS).status_code == 404


def test_delete_upload_lets_same_file_be_re_uploaded(admin_client):
    """After deletion the duplicate fingerprint is gone, so a re-upload works."""
    dept_id = service_dept_id()
    rows = default_rows(n=2, start_day=18)
    first = post_upload(admin_client, dept_id, rows)
    assert first.status_code == 200
    with SessionLocal() as db:
        upload_id = db.scalar(select(Upload.id).order_by(Upload.id.desc()))
    # Re-upload before delete is refused.
    assert post_upload(admin_client, dept_id, rows).status_code == 409
    assert admin_client.delete(f"/uploads/{upload_id}", headers=HEADERS).status_code == 200
    # Re-upload after delete passes.
    assert post_upload(admin_client, dept_id, rows).status_code == 200
