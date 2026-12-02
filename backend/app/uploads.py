"""SCRUM-33: CSV/XLSX file uploads with server-side pandas validation.

Flow: the browser POSTs a multipart file to /uploads/preview, gets column
names + the first 10 rows back, and uses that to render the mapping UI
(stakeholders' exports use names like "Visit Date" / "Poundage"). The real
POST /uploads submits the file again together with department_id and a
JSON mapping (source column -> standard key). The server renames columns,
validates required ones, loops rows to build a per-row error list, and
only commits if every row passes (all-or-nothing, one transaction).

Student IDs are hashed server-side with the project secret and never stored
raw. Each accepted upload records a fingerprint so an identical re-upload
for the same department + date range is rejected. Accepted and rejected
uploads both land in AuditLog.
"""
import hashlib
import io
import json
import re
from datetime import date, datetime
from typing import Any, Optional

import pandas as pd
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field, ValidationError, field_validator
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .auth import User, current_user, require_admin, require_browser_header, require_department, require_write
from .database import get_db
from .models import AuditLog, Department, Interaction, POPULATION_TAGS, Program, Upload, hash_student_id

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_ROWS = 10_000
MAX_ERRORS_RETURNED = 200
ALLOWED_EXT = (".csv", ".xlsx")
REQUIRED_COLUMNS = ("date", "program", "quantity")
# Target keys the frontend mapping screen offers. Only date/program/quantity
# are required; the rest are accepted so PantrySoft/myUMBC extras don't block
# an upload. "clients" and "location" are accepted but not persisted yet.
VALID_TARGETS = {"date", "program", "quantity", "unit", "student_id", "population", "clients", "location"}

router = APIRouter(prefix="/uploads", tags=["Uploads"])


class _Row(BaseModel):
    """Per-row validation. Pydantic coerces the cell strings pandas gives us
    into typed values and raises if a cell is non-parseable or out of range."""

    date: date
    program: str = Field(min_length=1, max_length=120)
    quantity: float = Field(ge=0)
    unit: Optional[str] = Field(default=None, max_length=20)
    student_id: Optional[str] = Field(default=None, max_length=50)
    population: Optional[str] = Field(default=None, max_length=30)

    @field_validator("population", mode="before")
    @classmethod
    def _coerce_population(cls, v: Any) -> Any:
        """SCRUM-256: fixed-list demographic tag, no free text ever reaches the DB."""
        if v is None or v == "" or (isinstance(v, float) and v != v):  # v != v -> NaN (blank cell)
            return None
        # Accept "First-gen" / "first gen" as "first_gen".
        cleaned = str(v).strip().lower().replace("-", "_").replace(" ", "_")
        if not cleaned or cleaned in {"nan", "none"}:
            return None
        if cleaned not in POPULATION_TAGS:
            raise ValueError(f"population must be one of {', '.join(POPULATION_TAGS)}")
        return cleaned


# SCRUM-47 — PII patterns rejected before any row is validated or stored.
# Each pattern is a (name, compiled regex, columns_to_skip). The student_id
# column is skipped for every pattern because that column is the one legitimate
# place to put a campus ID (and it gets hashed before storage anyway).
_EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+", re.I)
_PHONE_RE = re.compile(r"(?:\+?1[\s.\-]?)?\(?\d{3}\)?[\s.\-]?\d{3}[\s.\-]?\d{4}")
_SSN_RE = re.compile(r"\b\d{3}-\d{2}-\d{4}\b")
_CAMPUS_ID_RE = re.compile(r"^[A-Za-z]{2}\d{5,6}$")                # UMBC-style: 2 letters + 5-6 digits
_NAME_RE = re.compile(r"^[A-Z][a-z']+(?:[-\s][A-Z][a-z']+){1,3}$")  # "First Last" / "First Middle Last"
_SAFE_COLUMNS = {"student_id", "date", "quantity"}                 # never flagged
# Columns where a population tag might contain letters that look name-like but
# aren't — skip the name heuristic there.
_POPULATION_SAFE_COLUMNS = {"population", "program", "unit", "location", "clients"}


def _detect_pii(df: "pd.DataFrame", max_findings: int = 50) -> list[dict]:
    """Scan every non-ID cell for things that look like personal information.

    Returns a list of {row, column, kind, sample} dicts; the sample is a short
    masked excerpt (never the full match) so the error list itself doesn't
    expose the PII it's trying to block. An empty list means the sheet is
    clean."""
    findings: list[dict] = []
    for col in df.columns:
        if col in _SAFE_COLUMNS:
            continue
        # Short, cheap check: skip entirely numeric or empty columns so SSN/phone
        # patterns don't false-positive on quantity-like columns that slipped past.
        series = df[col]
        for idx, raw in enumerate(series.astype(str).tolist(), start=1):
            # pandas 3 keeps blanks as float NaN even after astype(str), so
            # only strip real strings; anything else counts as empty.
            value = raw.strip() if isinstance(raw, str) else ""
            if not value or value.lower() in {"nan", "none"}:
                continue
            kind = None
            if _EMAIL_RE.search(value):
                kind = "email address"
            elif _SSN_RE.search(value):
                kind = "SSN-like value"
            elif _PHONE_RE.search(value) and sum(ch.isdigit() for ch in value) >= 10:
                kind = "phone number"
            elif _CAMPUS_ID_RE.match(value):
                kind = "campus-ID-like value in a non-ID column"
            elif col not in _POPULATION_SAFE_COLUMNS and _NAME_RE.match(value):
                kind = "name-like text"
            if kind:
                # Mask the matched content before echoing it back.
                masked = value[:2] + "…" if len(value) > 3 else "…"
                findings.append({"row": idx, "column": col, "kind": kind, "sample": masked})
                if len(findings) >= max_findings:
                    return findings
    return findings


def _read_dataframe(file: UploadFile) -> pd.DataFrame:
    """Load a bounded, in-memory DataFrame from an uploaded file. Never writes
    the raw file to disk (FastAPI's SpooledTemporaryFile is scope-local and
    discarded when the request ends)."""
    name = (file.filename or "").lower()
    ext = next((e for e in ALLOWED_EXT if name.endswith(e)), None)
    if not ext:
        if name.endswith(".xls"):
            # Legacy Excel 97-2003 needs xlrd which we don't ship. Tell the
            # uploader to re-save as .xlsx rather than fail with a cryptic error.
            raise HTTPException(415, "Legacy .xls files are not supported — re-save as .xlsx and try again.")
        raise HTTPException(415, "Use a .csv or .xlsx file.")

    # Read bytes with a hard cap. Reading MAX+1 lets us detect overflow.
    data = file.file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "File is larger than 10 MB.")
    if not data:
        raise HTTPException(422, "The file is empty.")

    try:
        if ext == ".csv":
            df = pd.read_csv(io.BytesIO(data))
        else:
            df = pd.read_excel(io.BytesIO(data), engine="openpyxl")
    except Exception as exc:
        raise HTTPException(422, f"Could not parse file: {exc}")

    # Strip whitespace from header labels so "Visit Date " maps cleanly.
    df.columns = [str(c).strip() for c in df.columns]
    # Fully blank rows often trail a CSV; ignore them.
    df = df.dropna(how="all").reset_index(drop=True)

    if len(df) == 0:
        raise HTTPException(422, "The file has no data rows.")
    if len(df) > MAX_ROWS:
        raise HTTPException(422, f"Too many rows — {len(df):,} rows exceeds the {MAX_ROWS:,} per-upload limit.")
    return df


def _cell(value: Any) -> Any:
    """Turn pandas NaN / NaT into None so Pydantic sees a missing optional
    field. Leave real values alone."""
    if value is None:
        return None
    try:
        if pd.isna(value):
            return None
    except (TypeError, ValueError):
        pass
    return value


def _audit(db: Session, user: User | None, action: str, detail: str) -> None:
    db.add(AuditLog(user_id=user.id if user else None, action=action, detail=detail[:1000]))


@router.post("/preview", dependencies=[Depends(require_browser_header), Depends(current_user)])
def preview(file: UploadFile = File(...)) -> dict:
    """Parse a file in memory and return the column names + the first 10 rows
    so the frontend can render its mapping screen. Nothing is written to the DB."""
    df = _read_dataframe(file)
    sample = df.head(10).fillna("").astype(str).to_dict(orient="records")
    return {
        "columns": list(df.columns),
        "rows": sample,
        "row_count": len(df),
        "file_name": file.filename or "",
    }


def ingest_dataframe(
    db: Session,
    user: User,
    dept: Department,
    df: "pd.DataFrame",
    mapping_dict: dict,
    file_name: str,
    audit_action: str = "upload",
) -> dict:
    """Shared ingest path used by the file upload (SCRUM-33) and the Google
    Sheets sync (SCRUM-59). Behaviour is identical to the original inline
    body: rename columns via `mapping_dict`, validate rows, fingerprint,
    reject duplicates, auto-create programs, and insert interactions. Raises
    HTTPException on any failure so callers don't have to translate errors."""
    rename = {src: tgt for src, tgt in mapping_dict.items() if tgt in VALID_TARGETS and src in df.columns}
    df = df.rename(columns=rename)
    df = df[[c for c in df.columns if c in VALID_TARGETS]]

    missing = [c for c in REQUIRED_COLUMNS if c not in df.columns]
    if missing:
        _audit(db, user, "upload_rejected", f"{file_name}: missing columns {missing}")
        db.commit()
        raise HTTPException(422, f"Missing required column(s): {', '.join(missing)}.")

    # SCRUM-47: block anything that looks like PII BEFORE validating rows, so a
    # file with an email in a "notes" column never hits the database.
    pii = _detect_pii(df)
    if pii:
        cols = sorted({f["column"] for f in pii})
        _audit(db, user, "upload_rejected", f"{file_name}: PII in columns {cols}")
        db.commit()
        raise HTTPException(422, {
            "message": "Upload blocked: some cells look like personal info. Remove or mask them and try again.",
            "pii": pii,
        })

    errors: list[dict] = []
    validated: list[_Row] = []
    for i, record in enumerate(df.to_dict(orient="records"), start=1):
        payload = {k: _cell(v) for k, v in record.items()}
        try:
            validated.append(_Row.model_validate(payload))
        except ValidationError as exc:
            for err in exc.errors():
                field = ".".join(str(p) for p in err.get("loc", []))
                errors.append({"row": i, "field": field, "error": err.get("msg", "invalid value")})
                if len(errors) >= MAX_ERRORS_RETURNED:
                    break
        if len(errors) >= MAX_ERRORS_RETURNED:
            break

    if errors:
        _audit(db, user, "upload_rejected", f"{file_name}: {len(errors)} row errors")
        db.commit()
        raise HTTPException(422, {"message": "Some rows did not validate.", "errors": errors})

    student_hashes = [
        hash_student_id(r.student_id.strip()) if r.student_id and r.student_id.strip() else ""
        for r in validated
    ]
    canonical_lines = sorted(
        f"{r.date.isoformat()}|{r.program.strip()}|{r.quantity}|{sh}"
        for r, sh in zip(validated, student_hashes)
    )
    fingerprint = hashlib.sha256("\n".join(canonical_lines).encode()).hexdigest()
    start_dt = min(r.date for r in validated)
    end_dt = max(r.date for r in validated)

    duplicate = db.scalar(
        select(Upload).where(
            Upload.department_id == dept.id,
            Upload.fingerprint == fingerprint,
            Upload.start_date == start_dt,
            Upload.end_date == end_dt,
            Upload.status == "accepted",
        )
    )
    if duplicate:
        _audit(db, user, "upload_rejected", f"{file_name}: duplicate of upload {duplicate.id}")
        db.commit()
        raise HTTPException(409, "This file duplicates an earlier upload for the same department and date range.")

    declared_units: dict[str, str] = {}
    for r in validated:
        name = r.program.strip()
        if name not in declared_units:
            declared_units[name] = (r.unit or "visits").strip() or "visits"

    program_ids: dict[str, int] = {}
    programs_created: list[str] = []
    for name, unit in declared_units.items():
        existing = db.scalar(
            select(Program).where(Program.department_id == dept.id, Program.name == name)
        )
        if existing:
            program_ids[name] = existing.id
        else:
            new_program = Program(department_id=dept.id, name=name, unit=unit)
            db.add(new_program)
            db.flush()
            program_ids[name] = new_program.id
            programs_created.append(name)

    # Flush the Upload row first so each Interaction can point back to it;
    # SCRUM-253 needs that link to cascade-delete a bad upload's rows.
    upload = Upload(
        department_id=dept.id,
        uploader_id=user.id,
        file_name=file_name or "unnamed",
        row_count=len(validated),
        status="accepted",
        start_date=start_dt,
        end_date=end_dt,
        fingerprint=fingerprint,
    )
    db.add(upload)
    db.flush()

    for r, sh in zip(validated, student_hashes):
        db.add(Interaction(
            department_id=dept.id,
            program_id=program_ids[r.program.strip()],
            occurred_on=r.date,
            quantity=r.quantity,
            student_hash=sh or None,
            source="upload",
            upload_id=upload.id,
            population_tag=r.population,
        ))

    _audit(db, user, audit_action, f"{file_name}: {len(validated)} rows -> {dept.name}")
    db.commit()

    return {"inserted": len(validated), "programs_created": programs_created, "errors": []}


@router.post("", dependencies=[Depends(require_browser_header)])
def create_upload(
    department_id: int = Form(..., ge=1),
    mapping: str = Form(...),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    user: User = Depends(require_write),
) -> dict:
    """Accept a mapped file, validate every row, and commit all-or-nothing."""
    dept = db.get(Department, department_id)
    if not dept:
        raise HTTPException(422, "Unknown department.")
    require_department(db, user, dept.id)

    try:
        mapping_dict = json.loads(mapping)
        if not isinstance(mapping_dict, dict):
            raise ValueError("mapping must be an object")
    except (ValueError, json.JSONDecodeError):
        raise HTTPException(422, "mapping must be a JSON object of {source_column: target_key}.")

    df = _read_dataframe(file)
    return ingest_dataframe(db, user, dept, df, mapping_dict, file.filename or "unnamed", audit_action="upload")


@router.delete("/{upload_id}", dependencies=[Depends(require_browser_header)])
def delete_upload(
    upload_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict:
    """SCRUM-253: admin removes a bad upload and every interaction it created.
    The upload row is deleted too so a fresh re-upload of the same file passes
    the duplicate check. Both the delete and the row count are audit-logged."""
    upload = db.get(Upload, upload_id)
    if not upload:
        raise HTTPException(404, "Upload not found.")
    removed = db.execute(
        delete(Interaction).where(Interaction.upload_id == upload.id)
    ).rowcount or 0
    file_name = upload.file_name
    dept_id = upload.department_id
    db.delete(upload)
    _audit(db, admin, "upload_deleted", f"upload {upload_id} ({file_name}) dept={dept_id} rows_removed={removed}")
    db.commit()
    return {"deleted": True, "rows_removed": removed}


@router.get("", dependencies=[Depends(current_user)])
def list_uploads(db: Session = Depends(get_db)) -> list[dict]:
    """SCRUM-34: upload history, newest first. Powers the 'Recent uploads' table."""
    rows = db.execute(
        select(
            Upload.id,
            Department.name,
            Upload.file_name,
            User.email,
            Upload.row_count,
            Upload.status,
            Upload.created_at,
        )
        .join(Department, Department.id == Upload.department_id)
        .join(User, User.id == Upload.uploader_id)
        .order_by(Upload.created_at.desc())
        .limit(100)
    ).all()
    return [
        {
            "id": id_,
            "department": dept,
            "file_name": fn,
            "uploader": email,
            "row_count": rc,
            "status": status,
            "timestamp": ts.isoformat() if isinstance(ts, datetime) else str(ts),
        }
        for id_, dept, fn, email, rc, status, ts in rows
    ]
