"""SCRUM-42/43 story workflow tests: permissions, transitions, CSRF, audit."""
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select

from app.auth import User, UserDepartment, LoginSession, LoginAttempt, hasher
from app.database import SessionLocal
from app.main import app
from app.models import AuditLog, Department, Story

HEADERS = {"X-BNID-Request": "1"}
AUTHOR = "author@example.test"
ADMIN = "admin@example.test"
SECOND = "second@example.test"
PW = "stories-test-password-42"


def _service_dept_id() -> int:
    with SessionLocal() as db:
        from app import seed
        if not db.scalar(select(Department.id)):
            seed.run()
        return db.scalar(select(Department.id).where(Department.kind == "service"))


@pytest.fixture
def world():
    """Fresh users + logged-in clients for author, admin, second author."""
    with SessionLocal() as db:
        db.execute(delete(Story))
        db.execute(delete(LoginSession))
        db.execute(delete(LoginAttempt))
        db.execute(delete(UserDepartment))
        db.execute(delete(User))
        author = User(email=AUTHOR, password_hash=hasher.hash(PW), role="contributor")
        admin = User(email=ADMIN, password_hash=hasher.hash(PW), is_admin=True)
        second = User(email=SECOND, password_hash=hasher.hash(PW), role="contributor")
        db.add_all([author, admin, second]); db.flush()
        # Contributors get every department so they can draft; admin bypasses.
        for d_id in db.scalars(select(Department.id)).all():
            db.add(UserDepartment(user_id=author.id, department_id=d_id))
            db.add(UserDepartment(user_id=second.id, department_id=d_id))
        db.commit()
    author = TestClient(app)
    admin = TestClient(app)
    second = TestClient(app)
    author.post("/auth/login", json={"email": AUTHOR, "password": PW}, headers=HEADERS)
    admin.post("/auth/login", json={"email": ADMIN, "password": PW}, headers=HEADERS)
    second.post("/auth/login", json={"email": SECOND, "password": PW}, headers=HEADERS)
    yield {"author": author, "admin": admin, "second": second, "dept_id": _service_dept_id()}


def _draft(client, dept_id, **overrides) -> dict:
    body = {
        "department_id": dept_id,
        "title": "A win",
        "body": "Student used the pantry and got back on track.",
        "no_pii_confirmed": True,
    }
    body.update(overrides)
    r = client.post("/stories", json=body, headers=HEADERS)
    assert r.status_code == 200, r.text
    return r.json()


def test_create_requires_pii_checkbox(world):
    r = world["author"].post(
        "/stories",
        json={"department_id": world["dept_id"], "title": "t", "body": "b", "no_pii_confirmed": False},
        headers=HEADERS,
    )
    assert r.status_code == 422


def test_create_requires_csrf(world):
    r = world["author"].post(
        "/stories",
        json={"department_id": world["dept_id"], "title": "t", "body": "b", "no_pii_confirmed": True},
    )
    assert r.status_code == 403


def test_full_workflow_draft_submit_approve(world):
    story = _draft(world["author"], world["dept_id"])
    assert story["status"] == "draft"
    r = world["author"].post(f"/stories/{story['id']}/submit", headers=HEADERS)
    assert r.status_code == 200 and r.json()["status"] == "pending"
    r = world["admin"].post(f"/stories/{story['id']}/approve", headers=HEADERS)
    assert r.status_code == 200 and r.json()["status"] == "approved"


def test_reject_requires_note_and_allows_resubmit(world):
    story = _draft(world["author"], world["dept_id"])
    world["author"].post(f"/stories/{story['id']}/submit", headers=HEADERS)
    empty = world["admin"].post(f"/stories/{story['id']}/reject", json={"note": "  "}, headers=HEADERS)
    assert empty.status_code == 422
    rejected = world["admin"].post(f"/stories/{story['id']}/reject", json={"note": "Remove details"}, headers=HEADERS)
    assert rejected.status_code == 200 and rejected.json()["status"] == "rejected"
    # Author can resubmit after fixing it.
    resubmit = world["author"].post(f"/stories/{story['id']}/submit", headers=HEADERS)
    assert resubmit.status_code == 200 and resubmit.json()["status"] == "pending"


def test_invalid_transitions_are_409(world):
    story = _draft(world["author"], world["dept_id"])
    # Draft -> approve is not allowed.
    assert world["admin"].post(f"/stories/{story['id']}/approve", headers=HEADERS).status_code == 409


def test_non_admin_cannot_approve(world):
    story = _draft(world["author"], world["dept_id"])
    world["author"].post(f"/stories/{story['id']}/submit", headers=HEADERS)
    assert world["author"].post(f"/stories/{story['id']}/approve", headers=HEADERS).status_code == 403


def test_only_author_can_submit(world):
    story = _draft(world["author"], world["dept_id"])
    assert world["second"].post(f"/stories/{story['id']}/submit", headers=HEADERS).status_code == 403


def test_list_visibility(world):
    mine = _draft(world["author"], world["dept_id"])
    theirs = _draft(world["second"], world["dept_id"])
    # second submits + admin approves theirs so the author sees it as public
    world["second"].post(f"/stories/{theirs['id']}/submit", headers=HEADERS)
    world["admin"].post(f"/stories/{theirs['id']}/approve", headers=HEADERS)
    visible_ids = {s["id"] for s in world["author"].get("/stories").json()}
    assert mine["id"] in visible_ids and theirs["id"] in visible_ids
    # Author should NOT see second's draft (unapproved + not theirs).
    second_draft = _draft(world["second"], world["dept_id"], title="second's secret draft")
    visible = world["author"].get("/stories").json()
    assert second_draft["id"] not in {s["id"] for s in visible}
    # Admin sees everything.
    all_ids = {s["id"] for s in world["admin"].get("/stories").json()}
    assert second_draft["id"] in all_ids


def test_each_transition_writes_audit(world):
    before = _audit_count()
    story = _draft(world["author"], world["dept_id"])
    world["author"].post(f"/stories/{story['id']}/submit", headers=HEADERS)
    world["admin"].post(f"/stories/{story['id']}/approve", headers=HEADERS)
    assert _audit_count() - before >= 3


def _audit_count() -> int:
    with SessionLocal() as db:
        return db.scalar(select(func.count(AuditLog.id)).where(AuditLog.action.like("story_%"))) or 0
