"""SCRUM-29 / SCRUM-243: admin-only user management + SCRUM-46 audit log.

Every mutation here writes an AuditLog row so the audit page shows who changed
what and when. No endpoint echoes a password; the reset-password route returns
a one-time string that the admin pastes privately to the user.
"""
import secrets
import string
from datetime import date, datetime

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from .auth import User, UserDepartment, hasher, require_admin, require_browser_header
from .database import get_db
from .models import AuditLog, Department

router = APIRouter(prefix="/admin", tags=["Admin"])


# ---------------------------------------------------------------------------
# user administration (SCRUM-29 / SCRUM-243)
# ---------------------------------------------------------------------------
_ROLES = {"admin", "contributor", "viewer"}


class NewUser(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=12, max_length=128)
    role: str = Field(default="contributor")
    department_ids: list[int] = Field(default_factory=list)


class UpdateUser(BaseModel):
    role: str | None = None
    department_ids: list[int] | None = None
    is_active: bool | None = None


def _serialize(u: User, dept_ids: list[int]) -> dict:
    return {
        "id": u.id,
        "email": u.email,
        "role": u.role if u.role in _ROLES else ("admin" if u.is_admin else "contributor"),
        "is_active": bool(u.is_active),
        "department_ids": dept_ids,
    }


def _audit(db: Session, admin: User, action: str, detail: str) -> None:
    db.add(AuditLog(user_id=admin.id, action=action, detail=detail[:1000]))


@router.get("/users")
def list_users(db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> list[dict]:
    users = db.scalars(select(User).order_by(User.email)).all()
    # Resolve every user's departments in one query, then group in Python.
    pairs = db.execute(select(UserDepartment.user_id, UserDepartment.department_id)).all()
    by_user: dict[int, list[int]] = {}
    for uid, did in pairs:
        by_user.setdefault(uid, []).append(did)
    return [_serialize(u, by_user.get(u.id, [])) for u in users]


@router.post("/users", dependencies=[Depends(require_browser_header)])
def create_user(body: NewUser, db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> dict:
    email = body.email.strip().lower()
    if "@" not in email:
        raise HTTPException(422, "Enter a valid email address.")
    if body.role not in _ROLES:
        raise HTTPException(422, "Role must be admin, contributor, or viewer.")
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(409, "An account with that email already exists.")
    u = User(
        email=email,
        password_hash=hasher.hash(body.password),
        role=body.role,
        is_admin=(body.role == "admin"),
    )
    db.add(u); db.flush()
    for d_id in body.department_ids:
        if db.get(Department, d_id):
            db.add(UserDepartment(user_id=u.id, department_id=d_id))
    _audit(db, admin, "user_created", f"{email} role={body.role} depts={body.department_ids}")
    db.commit(); db.refresh(u)
    return _serialize(u, body.department_ids)


@router.patch("/users/{user_id}", dependencies=[Depends(require_browser_header)])
def update_user(user_id: int, body: UpdateUser, db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> dict:
    u = db.get(User, user_id)
    if not u:
        raise HTTPException(404, "User not found.")
    changes: list[str] = []
    if body.role is not None:
        if body.role not in _ROLES:
            raise HTTPException(422, "Role must be admin, contributor, or viewer.")
        if u.role != body.role:
            u.role = body.role
            u.is_admin = body.role == "admin"
            changes.append(f"role={body.role}")
    if body.is_active is not None and bool(u.is_active) != body.is_active:
        u.is_active = body.is_active
        changes.append(f"active={body.is_active}")
        if not body.is_active:
            # Deactivation kicks the user out immediately.
            from .auth import LoginSession
            db.execute(delete(LoginSession).where(LoginSession.user_id == u.id))
    new_depts: list[int] | None = None
    if body.department_ids is not None:
        db.execute(delete(UserDepartment).where(UserDepartment.user_id == u.id))
        for d_id in body.department_ids:
            if db.get(Department, d_id):
                db.add(UserDepartment(user_id=u.id, department_id=d_id))
        new_depts = body.department_ids
        changes.append(f"depts={body.department_ids}")
    if changes:
        _audit(db, admin, "user_updated", f"{u.email}: " + ", ".join(changes))
    db.commit(); db.refresh(u)
    if new_depts is None:
        new_depts = list(db.scalars(
            select(UserDepartment.department_id).where(UserDepartment.user_id == u.id)
        ).all())
    return _serialize(u, new_depts)


@router.post("/users/{user_id}/reset-password", dependencies=[Depends(require_browser_header)])
def reset_password(user_id: int, db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> dict:
    u = db.get(User, user_id)
    if not u:
        raise HTTPException(404, "User not found.")
    # 16-char alphanum temp; admin pastes it privately. Never logged.
    alphabet = string.ascii_letters + string.digits
    temp = "".join(secrets.choice(alphabet) for _ in range(16))
    u.password_hash = hasher.hash(temp)
    # Kick existing sessions so the next sign-in uses the new password.
    from .auth import LoginSession
    db.execute(delete(LoginSession).where(LoginSession.user_id == u.id))
    _audit(db, admin, "password_reset", f"{u.email}: temporary password issued")
    db.commit()
    return {"email": u.email, "temporary_password": temp}


# ---------------------------------------------------------------------------
# audit log (SCRUM-46)
# ---------------------------------------------------------------------------
PAGE_SIZE = 50
_ACTION_LABELS = {
    "user_created": "User created",
    "user_updated": "User updated",
    "password_reset": "Password reset",
    "upload": "Upload accepted",
    "upload_rejected": "Upload rejected",
    "upload_deleted": "Upload deleted",
    "export": "CSV export",
    "interaction_entry": "Hand-entered interaction",
    "aggregate_entry": "Hand-entered aggregate",
    "story_draft": "Story draft saved",
    "story_submitted": "Story submitted for review",
    "story_approved": "Story approved",
    "story_rejected": "Story rejected",
    "mapping_profile_created": "Mapping saved",
    "mapping_profile_updated": "Mapping updated",
    "mapping_profile_deleted": "Mapping deleted",
    "sheet_sync": "Google Sheets sync",
}


@router.get("/audit-log")
def audit_log(
    action: str | None = Query(default=None, max_length=60),
    user_id: int | None = Query(default=None, ge=1),
    start: date | None = Query(default=None),
    end:   date | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict:
    stmt = select(AuditLog, User.email).join(User, User.id == AuditLog.user_id, isouter=True)
    conds = []
    if action: conds.append(AuditLog.action == action)
    if user_id: conds.append(AuditLog.user_id == user_id)
    if start: conds.append(AuditLog.created_at >= start)
    if end:
        from datetime import timedelta
        conds.append(AuditLog.created_at < end + timedelta(days=1))
    if conds: stmt = stmt.where(*conds)
    total = db.scalar(select(func.count(AuditLog.id)).where(*conds)) or 0
    stmt = stmt.order_by(AuditLog.created_at.desc()).offset((page - 1) * PAGE_SIZE).limit(PAGE_SIZE)
    rows = db.execute(stmt).all()
    return {
        "page": page,
        "page_size": PAGE_SIZE,
        "total": total,
        "rows": [
            {
                "id": a.id,
                "action": a.action,
                "action_label": _ACTION_LABELS.get(a.action, a.action.replace("_", " ").title()),
                "user_email": email,
                "detail": a.detail,
                "created_at": a.created_at.isoformat() if a.created_at else None,
            }
            for a, email in rows
        ],
        "actions": sorted(_ACTION_LABELS.keys()),
    }
