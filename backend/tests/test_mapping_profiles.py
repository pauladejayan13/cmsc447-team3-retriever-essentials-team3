"""SCRUM-255 mapping profile tests: CRUD, validation, apply-on-upload."""
import io
import json
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from app.auth import User, UserDepartment, LoginSession, LoginAttempt, hasher
from app.database import SessionLocal
from app.main import app
from app.models import AuditLog, Department, MappingProfile, Upload

HEADERS = {"X-BNID-Request": "1"}
USER = "mapper@example.test"
OTHER = "other@example.test"
ADMIN_EMAIL = "mp-admin@example.test"
PW = "mapping-test-password-255"


def _service_dept_id() -> int:
    with SessionLocal() as db:
        from app import seed
        if not db.scalar(select(Department.id)):
            seed.run()
        return db.scalar(select(Department.id).where(Department.kind == "service"))


@pytest.fixture
def world():
    with SessionLocal() as db:
        db.execute(delete(MappingProfile))
        db.execute(delete(Upload))
        db.execute(delete(AuditLog))
        db.execute(delete(LoginSession))
        db.execute(delete(LoginAttempt))
        db.execute(delete(UserDepartment))
        db.execute(delete(User))
        me  = User(email=USER,  password_hash=hasher.hash(PW), role="contributor")
        other = User(email=OTHER, password_hash=hasher.hash(PW), role="contributor")
        admin = User(email=ADMIN_EMAIL, password_hash=hasher.hash(PW), is_admin=True)
        db.add_all([me, other, admin]); db.flush()
        for d_id in db.scalars(select(Department.id)).all():
            db.add(UserDepartment(user_id=me.id,    department_id=d_id))
            db.add(UserDepartment(user_id=other.id, department_id=d_id))
        db.commit()
    me = TestClient(app); other = TestClient(app); admin = TestClient(app)
    me.post("/auth/login", json={"email": USER, "password": PW}, headers=HEADERS)
    other.post("/auth/login", json={"email": OTHER, "password": PW}, headers=HEADERS)
    admin.post("/auth/login", json={"email": ADMIN_EMAIL, "password": PW}, headers=HEADERS)
    yield {"me": me, "other": other, "admin": admin, "dept_id": _service_dept_id()}


def _good_mapping() -> dict:
    return {"Visit Date": "date", "Item Type": "program", "Poundage": "quantity", "Unit": "unit"}


def test_create_and_list(world):
    r = world["me"].post(
        "/mapping-profiles",
        json={"department_id": world["dept_id"], "name": "PantrySoft weekly", "mapping": _good_mapping()},
        headers=HEADERS,
    )
    assert r.status_code == 200
    profile = r.json()
    assert profile["name"] == "PantrySoft weekly"
    assert profile["mapping"] == _good_mapping()
    listed = world["me"].get(f"/mapping-profiles?department_id={world['dept_id']}").json()
    assert any(p["id"] == profile["id"] for p in listed)


def test_rejects_missing_required_target(world):
    bad = {"Visit Date": "date", "Item Type": "program"}  # missing quantity
    r = world["me"].post(
        "/mapping-profiles",
        json={"department_id": world["dept_id"], "name": "Bad", "mapping": bad},
        headers=HEADERS,
    )
    assert r.status_code == 422


def test_rejects_unknown_target(world):
    bad = {**_good_mapping(), "Mystery": "not_a_target"}
    r = world["me"].post(
        "/mapping-profiles",
        json={"department_id": world["dept_id"], "name": "X", "mapping": bad},
        headers=HEADERS,
    )
    assert r.status_code == 422


def test_upsert_replaces_existing(world):
    v1 = _good_mapping()
    r1 = world["me"].post("/mapping-profiles", json={"department_id": world["dept_id"], "name": "P", "mapping": v1}, headers=HEADERS)
    pid = r1.json()["id"]
    v2 = {**v1, "Who": "student_id"}
    r2 = world["me"].post("/mapping-profiles", json={"department_id": world["dept_id"], "name": "P", "mapping": v2}, headers=HEADERS)
    assert r2.status_code == 200 and r2.json()["id"] == pid
    assert r2.json()["mapping"] == v2


def test_requires_csrf(world):
    r = world["me"].post(
        "/mapping-profiles",
        json={"department_id": world["dept_id"], "name": "P", "mapping": _good_mapping()},
    )
    assert r.status_code == 403


def test_delete_requires_creator_or_admin(world):
    created = world["me"].post(
        "/mapping-profiles",
        json={"department_id": world["dept_id"], "name": "owned", "mapping": _good_mapping()},
        headers=HEADERS,
    ).json()
    # Different user can't delete it.
    assert world["other"].delete(f"/mapping-profiles/{created['id']}", headers=HEADERS).status_code == 403
    # Admin can.
    assert world["admin"].delete(f"/mapping-profiles/{created['id']}", headers=HEADERS).status_code == 200


def test_saved_mapping_applied_to_upload(world):
    """Apply a saved mapping client-side (fetch it, send it with POST /uploads)
    and confirm it lets a stakeholder-shaped CSV land cleanly."""
    created = world["me"].post(
        "/mapping-profiles",
        json={"department_id": world["dept_id"], "name": "PantrySoft", "mapping": _good_mapping()},
        headers=HEADERS,
    ).json()
    mapping_json = json.dumps(created["mapping"])
    csv = (
        "Visit Date,Item Type,Poundage,Unit\n"
        "2026-09-15,Pantry visit,7.0,lbs\n"
        "2026-09-16,Pantry visit,5.5,lbs\n"
    ).encode()
    r = world["me"].post(
        "/uploads",
        files={"file": ("ps.csv", csv, "text/csv")},
        data={"department_id": str(world["dept_id"]), "mapping": mapping_json},
        headers=HEADERS,
    )
    assert r.status_code == 200
    assert r.json()["inserted"] == 2
