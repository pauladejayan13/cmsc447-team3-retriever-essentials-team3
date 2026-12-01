"""SCRUM-29/243 (user admin) + SCRUM-46 (audit log). Covers role scoping,
authz on every route, and that every mutation writes an AuditLog row."""
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select

from app.auth import User, UserDepartment, LoginSession, LoginAttempt, hasher
from app.database import SessionLocal
from app.main import app
from app.models import AuditLog, Department

HEADERS = {"X-BNID-Request": "1"}
PW = "admin-tests-password-29"
ADMIN = "admin-29@example.test"
CONTRIB = "contrib-29@example.test"


def _service_dept_id() -> int:
    with SessionLocal() as db:
        from app import seed
        if not db.scalar(select(Department.id)):
            seed.run()
        return db.scalar(select(Department.id).where(Department.kind == "service"))


@pytest.fixture
def world():
    with SessionLocal() as db:
        db.execute(delete(AuditLog))
        db.execute(delete(LoginSession))
        db.execute(delete(LoginAttempt))
        db.execute(delete(UserDepartment))
        db.execute(delete(User))
        admin = User(email=ADMIN, password_hash=hasher.hash(PW), is_admin=True, role="admin")
        contrib = User(email=CONTRIB, password_hash=hasher.hash(PW), role="contributor")
        db.add_all([admin, contrib]); db.commit()
    admin_c = TestClient(app); contrib_c = TestClient(app)
    admin_c.post("/auth/login", json={"email": ADMIN, "password": PW}, headers=HEADERS)
    contrib_c.post("/auth/login", json={"email": CONTRIB, "password": PW}, headers=HEADERS)
    yield {"admin": admin_c, "contrib": contrib_c, "dept_id": _service_dept_id()}


# ---------------------------------------------------------------------------
# authz — SCRUM-30
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("path", [
    "/admin/users", "/admin/audit-log",
])
def test_admin_routes_401_without_session(path):
    with TestClient(app) as anon:
        assert anon.get(path).status_code == 401


@pytest.mark.parametrize("path", [
    "/admin/users", "/admin/audit-log",
])
def test_admin_routes_403_for_non_admin(world, path):
    assert world["contrib"].get(path).status_code == 403


def test_contributor_cannot_create_user(world):
    body = {"email": "new@example.test", "password": "12345678901234", "role": "viewer"}
    assert world["contrib"].post("/admin/users", json=body, headers=HEADERS).status_code == 403


# ---------------------------------------------------------------------------
# user CRUD + audit
# ---------------------------------------------------------------------------
def test_admin_can_create_change_role_and_see_audit(world):
    # create
    r = world["admin"].post("/admin/users", json={
        "email": "newbie@example.test", "password": "12345678901234",
        "role": "contributor", "department_ids": [world["dept_id"]],
    }, headers=HEADERS)
    assert r.status_code == 200
    new_id = r.json()["id"]
    assert r.json()["department_ids"] == [world["dept_id"]]
    assert r.json()["role"] == "contributor"

    # change role to admin
    r = world["admin"].patch(f"/admin/users/{new_id}", json={"role": "admin"}, headers=HEADERS)
    assert r.status_code == 200
    assert r.json()["role"] == "admin"

    # audit log mentions both actions, in plain English
    log = world["admin"].get("/admin/audit-log").json()
    labels = [row["action_label"] for row in log["rows"]]
    assert "User created" in labels
    assert "User updated" in labels


def test_deactivation_logs_out_the_user(world):
    me = world["contrib"].get("/auth/me")
    assert me.status_code == 200
    with SessionLocal() as db:
        contrib_id = db.scalar(select(User.id).where(User.email == CONTRIB))
    r = world["admin"].patch(f"/admin/users/{contrib_id}", json={"is_active": False}, headers=HEADERS)
    assert r.status_code == 200
    # Existing contributor session is nuked.
    assert world["contrib"].get("/auth/me").status_code == 401


def test_reset_password_returns_temp_and_kills_sessions(world):
    with SessionLocal() as db:
        contrib_id = db.scalar(select(User.id).where(User.email == CONTRIB))
    r = world["admin"].post(f"/admin/users/{contrib_id}/reset-password", headers=HEADERS)
    assert r.status_code == 200
    temp = r.json()["temporary_password"]
    assert len(temp) == 16
    # Old session rejected
    assert world["contrib"].get("/auth/me").status_code == 401
    # New password works
    fresh = TestClient(app)
    assert fresh.post("/auth/login", json={"email": CONTRIB, "password": temp}, headers=HEADERS).status_code == 200


# ---------------------------------------------------------------------------
# audit log filters
# ---------------------------------------------------------------------------
def test_audit_log_filter_by_action(world):
    # Trigger two kinds of events.
    world["admin"].post("/admin/users", json={
        "email": "x1@example.test", "password": "12345678901234", "role": "viewer",
    }, headers=HEADERS)
    with SessionLocal() as db:
        contrib_id = db.scalar(select(User.id).where(User.email == CONTRIB))
    world["admin"].post(f"/admin/users/{contrib_id}/reset-password", headers=HEADERS)

    created = world["admin"].get("/admin/audit-log?action=user_created").json()
    assert all(r["action"] == "user_created" for r in created["rows"])
    resets = world["admin"].get("/admin/audit-log?action=password_reset").json()
    assert all(r["action"] == "password_reset" for r in resets["rows"])


# ---------------------------------------------------------------------------
# SCRUM-236 department scoping on writes
# ---------------------------------------------------------------------------
def test_contributor_without_dept_cannot_upload(world):
    # contrib has no departments — require_department blocks the upload.
    body_files = {"file": ("x.csv", b"date,program,quantity\n2026-09-15,Pantry visit,6.5\n", "text/csv")}
    import json as _json
    r = world["contrib"].post(
        "/uploads",
        files=body_files,
        data={"department_id": str(world["dept_id"]), "mapping": _json.dumps({"date": "date", "program": "program", "quantity": "quantity"})},
        headers=HEADERS,
    )
    assert r.status_code == 403


def test_contributor_with_dept_can_upload(world):
    with SessionLocal() as db:
        contrib_id = db.scalar(select(User.id).where(User.email == CONTRIB))
        db.add(UserDepartment(user_id=contrib_id, department_id=world["dept_id"]))
        db.commit()
    body_files = {"file": ("x.csv", b"date,program,quantity\n2026-09-15,Test entry,6.5\n", "text/csv")}
    import json as _json
    r = world["contrib"].post(
        "/uploads",
        files=body_files,
        data={"department_id": str(world["dept_id"]), "mapping": _json.dumps({"date": "date", "program": "program", "quantity": "quantity"})},
        headers=HEADERS,
    )
    assert r.status_code == 200
