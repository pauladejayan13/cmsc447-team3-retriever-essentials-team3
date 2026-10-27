"""SCRUM-33: real uploads. Append-with-source-tag strategy.

Rows arrive as JSON (already parsed + column-mapped by the browser), get
validated with Pydantic, student IDs are hashed server-side with the project
secret (never stored raw), new programs are auto-created inside the department,
and interactions land with source="upload" so they can be filtered or rolled
back separately from the seed.

Transactional: if any row fails validation, nothing commits.
"""
from datetime import date
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .auth import current_user, require_browser_header
from .database import get_db
from .models import Department, Interaction, Program, hash_student_id

# Hard cap on rows per request. Protects memory and keeps a single upload
# from monopolising the database. Raise if a legit department needs more.
MAX_ROWS = 10_000

router = APIRouter(prefix="/uploads", tags=["Uploads"])


class UploadRow(BaseModel):
    date: date
    program: str = Field(min_length=1, max_length=120)
    quantity: float = Field(ge=0)
    unit: Optional[str] = Field(default=None, max_length=20)
    student_id: Optional[str] = Field(default=None, max_length=50)
    population: Optional[str] = Field(default=None, max_length=50)


class UploadRequest(BaseModel):
    department_id: int = Field(ge=1)
    rows: List[UploadRow] = Field(min_length=1, max_length=MAX_ROWS)


class UploadResult(BaseModel):
    inserted: int
    programs_created: List[str]


@router.post("", dependencies=[Depends(require_browser_header), Depends(current_user)], response_model=UploadResult)
def create_upload(body: UploadRequest, db: Session = Depends(get_db)) -> UploadResult:
    dept = db.get(Department, body.department_id)
    if not dept:
        raise HTTPException(422, "Unknown department.")

    # First pass: unique program names in this upload with the unit the user
    # declared for them (first occurrence wins; departments don't normally
    # change units mid-file).
    declared_units: dict[str, str] = {}
    for row in body.rows:
        name = row.program.strip()
        if name and name not in declared_units:
            declared_units[name] = (row.unit or "visits").strip() or "visits"

    # Find existing or create new Program per department. Scope is department,
    # so "Pantry visit" under Retriever Essentials and "Pantry visit" under
    # Veteran Student Services are two separate programs.
    program_ids: dict[str, int] = {}
    programs_created: List[str] = []
    for name, unit in declared_units.items():
        existing = db.scalar(
            select(Program).where(Program.department_id == dept.id, Program.name == name)
        )
        if existing:
            program_ids[name] = existing.id
        else:
            new_program = Program(department_id=dept.id, name=name, unit=unit)
            db.add(new_program)
            db.flush()  # populate .id without committing
            program_ids[name] = new_program.id
            programs_created.append(name)

    # Second pass: insert interactions. Student IDs are hashed here so raw
    # campus IDs never persist (NFR-2 / FERPA).
    for row in body.rows:
        name = row.program.strip()
        student_hash = (
            hash_student_id(row.student_id.strip())
            if row.student_id and row.student_id.strip()
            else None
        )
        db.add(Interaction(
            department_id=dept.id,
            program_id=program_ids[name],
            occurred_on=row.date,
            quantity=row.quantity,
            student_hash=student_hash,
            source="upload",
        ))

    db.commit()
    return UploadResult(inserted=len(body.rows), programs_created=programs_created)
