"""SCRUM-255: save-and-reuse column mapping profiles per department.

Stakeholders keep uploading the same shape — "Visit Date", "Item Type",
"Poundage" — so once an uploader maps those to the standard keys we offer
them a one-click "Apply" the next time. The mapping itself is just a
{source_column: target_key} dict stored as JSON text.
"""
import json
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .auth import User, current_user, require_browser_header, require_department, require_write
from .database import get_db
from .models import AuditLog, Department, MappingProfile
from .uploads import REQUIRED_COLUMNS, VALID_TARGETS

router = APIRouter(prefix="/mapping-profiles", tags=["MappingProfiles"])

MAX_KEYS = 50


class ProfileUpsert(BaseModel):
    department_id: int = Field(ge=1)
    name: str = Field(min_length=1, max_length=80)
    mapping: dict[str, str] = Field(min_length=1, max_length=MAX_KEYS)


def _serialize(p: MappingProfile) -> dict:
    return {
        "id": p.id,
        "department_id": p.department_id,
        "name": p.name,
        "mapping": json.loads(p.mapping),
        "created_by": p.created_by,
        "created_at": p.created_at.isoformat() if isinstance(p.created_at, datetime) else str(p.created_at),
    }


def _validate_mapping(mapping: dict[str, str]) -> None:
    if len(mapping) > MAX_KEYS:
        raise HTTPException(422, f"Mapping has too many columns (max {MAX_KEYS}).")
    targets = [t for t in mapping.values() if t]
    bad = [t for t in targets if t not in VALID_TARGETS]
    if bad:
        raise HTTPException(422, f"Unknown mapping target(s): {', '.join(sorted(set(bad)))}.")
    missing = [c for c in REQUIRED_COLUMNS if c not in targets]
    if missing:
        raise HTTPException(422, f"Mapping is missing required target(s): {', '.join(missing)}.")


@router.get("")
def list_profiles(
    department_id: int | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> list[dict]:
    stmt = select(MappingProfile).order_by(MappingProfile.name)
    if department_id is not None:
        stmt = stmt.where(MappingProfile.department_id == department_id)
    return [_serialize(p) for p in db.scalars(stmt).all()]


@router.post("", dependencies=[Depends(require_browser_header)])
def upsert_profile(
    body: ProfileUpsert,
    db: Session = Depends(get_db),
    user: User = Depends(require_write),
) -> dict:
    if not db.get(Department, body.department_id):
        raise HTTPException(422, "Unknown department.")
    require_department(db, user, body.department_id)
    _validate_mapping(body.mapping)
    existing = db.scalar(
        select(MappingProfile).where(
            MappingProfile.department_id == body.department_id,
            MappingProfile.name == body.name.strip(),
        )
    )
    payload = json.dumps(body.mapping)
    if existing:
        existing.mapping = payload
        db.add(AuditLog(user_id=user.id, action="mapping_profile_updated", detail=f"profile {existing.id} ({existing.name}) dept={body.department_id}"))
        db.commit()
        db.refresh(existing)
        return _serialize(existing)
    created = MappingProfile(
        department_id=body.department_id,
        name=body.name.strip(),
        mapping=payload,
        created_by=user.id,
    )
    db.add(created)
    db.flush()
    db.add(AuditLog(user_id=user.id, action="mapping_profile_created", detail=f"profile {created.id} ({created.name}) dept={body.department_id}"))
    db.commit()
    db.refresh(created)
    return _serialize(created)


@router.delete("/{profile_id}", dependencies=[Depends(require_browser_header)])
def delete_profile(
    profile_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict:
    profile = db.get(MappingProfile, profile_id)
    if not profile:
        raise HTTPException(404, "Mapping profile not found.")
    if profile.created_by != user.id and not user.is_admin:
        raise HTTPException(403, "Only the creator or an admin can delete this profile.")
    pid, pname = profile.id, profile.name
    db.delete(profile)
    db.add(AuditLog(user_id=user.id, action="mapping_profile_deleted", detail=f"profile {pid} ({pname})"))
    db.commit()
    return {"deleted": True, "id": pid}
