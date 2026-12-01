"""
main.py — the FastAPI application: every URL the front end can call.

Start it with:  uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
Then open http://localhost:8000/docs — FastAPI builds an interactive page
that lists every route below and lets you try it in the browser.

Routes in this skeleton:
  GET /health                    is the API alive?
  GET /departments               list of departments (for filter dropdowns)
  GET /metrics/summary           KPI tiles: total quantity, interactions, students
  GET /metrics/trend             one number per week/month for the line chart
  GET /metrics/by-department     totals per department for the bar chart
  GET /metrics/programs          totals per program WITH its unit (lbs, visits...)

Login routes live in auth.py (SCRUM-28). Uploads, stories and audit follow later.
"""

import csv
import io
from datetime import date

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .config import CORS_ORIGINS, ENABLE_DOCS, SMALL_CELL_THRESHOLD, USD_PER_LB
from .database import Base, engine, get_db
from .models import AuditLog, Department, Interaction, Program, Upload
from .auth import User, router as auth_router, current_user, require_browser_header
from .uploads import router as uploads_router

# Create tables on startup if they don't exist yet (fine for a skeleton;
# Sprint 2 should switch to Alembic migrations so schema changes are tracked).
Base.metadata.create_all(bind=engine)

app = FastAPI(
    title="Basic Needs Impact Dashboard API",
    version="0.1.0",
    # /docs and /redoc are hidden in production (see config.ENABLE_DOCS).
    docs_url="/docs" if ENABLE_DOCS else None,
    redoc_url="/redoc" if ENABLE_DOCS else None,
    openapi_url="/openapi.json" if ENABLE_DOCS else None,
)

app.include_router(auth_router)
app.include_router(uploads_router)

# CORS = "which websites may call me".  Without this the browser blocks the
# React app (port 5173) from talking to the API (port 8000).
# Least privilege: exact origins, only the methods and headers we actually use.
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Content-Type", "Authorization"],
)


# ---------------------------------------------------------------------------
# security headers — added to EVERY response (OWASP Secure Headers Project)
# ---------------------------------------------------------------------------
@app.middleware("http")
async def security_headers(request: Request, call_next):
    """
    A middleware runs around every request.  We let the route do its work,
    then stamp defensive headers on the reply before it leaves the server.
    """
    response = await call_next(request)
    # Browser must not guess a file type (blocks a class of XSS tricks).
    response.headers["X-Content-Type-Options"] = "nosniff"
    # Nobody may put this API inside an <iframe> (clickjacking).
    response.headers["X-Frame-Options"] = "DENY"
    # Don't leak the URL (which may hold filters) to other sites.
    response.headers["Referrer-Policy"] = "no-referrer"
    # The API returns JSON only; refuse to run any script/plugin content.
    response.headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'"
    # Aggregate numbers are not secret, but they are FERPA-adjacent: don't let
    # shared computers or proxies keep a copy.
    response.headers["Cache-Control"] = "no-store"
    # Camera, mic, location: this app never needs them, say so explicitly.
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    return response


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def suppress(count: int) -> int | str:
    """
    Business rule BR-2: never reveal a count of fewer than 5 distinct students.
    Returns the number, or the string "<5" so the UI can show it as-is.
    """
    return count if count >= SMALL_CELL_THRESHOLD else f"<{SMALL_CELL_THRESHOLD}"


def base_query(dept_id: int | None, start: date | None, end: date | None):
    """
    Build the WHERE clause every metrics route shares:
    optional department filter + optional date range.
    Returns a list of SQLAlchemy conditions to pass to .where(*conds).

    Security note: these are SQLAlchemy expressions, not strings.  The values
    are sent to the database as bound parameters, so SQL injection is not
    possible even if someone types SQL into the date box.
    """
    # Validate input: an end date before the start date is a client mistake,
    # answer 422 (Unprocessable) instead of silently returning nothing.
    if start is not None and end is not None and end < start:
        raise HTTPException(status_code=422, detail="end must be on or after start")
    conds = []
    if dept_id is not None:
        conds.append(Interaction.department_id == dept_id)
    if start is not None:
        conds.append(Interaction.occurred_on >= start)
    if end is not None:
        conds.append(Interaction.occurred_on <= end)
    return conds

def metric_provenance(db: Session, conds, protect_students=False):
    rows = db.execute(
        select(
            Department.name,
            func.max(Upload.created_at),
            func.count(func.distinct(Interaction.student_hash)),
        )
        .select_from(Interaction)
        .join(Department, Interaction.department_id == Department.id)
        .outerjoin(
            Upload,
            (Interaction.upload_id == Upload.id)
            & (Upload.status == "accepted"),
        )
        .where(*conds)
        .group_by(Department.id, Department.name)
        .order_by(Department.name)
    ).all()

    if protect_students and any(
        count < SMALL_CELL_THRESHOLD for _, _, count in rows
    ):
        return []

    return [
        {
            "department": name,
            "latest_upload": uploaded_at.isoformat() if uploaded_at else None,
        }
        for name, uploaded_at, _ in rows
    ]
# ---------------------------------------------------------------------------
# routes
# ---------------------------------------------------------------------------
@app.get("/health")
def health():
    """Docker and the CI pipeline call this to check the API started."""
    return {"status": "ok"}


@app.get("/departments", dependencies=[Depends(current_user)])
def list_departments(db: Session = Depends(get_db)):
    """Used by the front end to fill the department dropdown."""
    depts = db.execute(select(Department).order_by(Department.name)).scalars().all()
    return [{"id": d.id, "name": d.name, "kind": d.kind} for d in depts]


@app.get("/metrics/summary", dependencies=[Depends(current_user)])
def metrics_summary(
    department_id: int | None = Query(default=None, ge=1),   # ?department_id=1  (must be a positive id)
    start: date | None = Query(default=None),          # ?start=2026-08-01
    end: date | None = Query(default=None),            # ?end=2026-09-12
    db: Session = Depends(get_db),
):
    """
    The three KPI tiles at the top of the dashboard.
    Example answer: {"interactions": 1987, "total_quantity": 12984.3, "students_served": 812}
    """
    conds = base_query(department_id, start, end)

    # SELECT count(*), sum(quantity), count(DISTINCT student_hash) FROM interactions WHERE ...
    row = db.execute(
        select(
            func.count(Interaction.id),
            func.coalesce(func.sum(Interaction.quantity), 0.0),
            func.count(func.distinct(Interaction.student_hash)),
        ).where(*conds)
    ).one()

    interactions, total_quantity, students = row

    return {
        "interactions": interactions,
        "total_quantity": round(float(total_quantity), 1),
        "students_served": suppress(students),
        "provenance": {
            "interactions": metric_provenance(db, conds),
            "total_quantity": metric_provenance(db, conds),
            "students_served": (
                metric_provenance(
                    db,
                    [*conds, Interaction.student_hash.is_not(None)],
                    protect_students=True,
                )
                if students >= SMALL_CELL_THRESHOLD
                else []
            ),
            "food_distributed": metric_provenance(
                db,
                [*conds, Interaction.program_id.in_(
                    select(Program.id).where(Program.unit == "lbs")
                )],
            ),
            "attendance": metric_provenance(
                db,
                [*conds, Interaction.program_id.in_(
                    select(Program.id).where(Program.unit == "attendees")
                )],
            ),
        },
    }


@app.get("/metrics/trend", dependencies=[Depends(current_user)])
def metrics_trend(
    department_id: int | None = Query(default=None, ge=1),
    start: date | None = Query(default=None),
    end: date | None = Query(default=None),
    db: Session = Depends(get_db),
):
    """
    One point per month for the line chart: {"period": "2026-03", "quantity": 4210.5, "interactions": 640}.
    Grouping is done in Python (pandas would be the next step) so it works on
    both SQLite and Postgres without dialect-specific date functions.
    """
    conds = base_query(department_id, start, end)
    rows = db.execute(
        select(Interaction.occurred_on, Interaction.quantity).where(*conds)
    ).all()

    buckets: dict[str, dict[str, float]] = {}
    for occurred_on, quantity in rows:
        key = occurred_on.strftime("%Y-%m")                 # "2026-03"
        b = buckets.setdefault(key, {"quantity": 0.0, "interactions": 0})
        b["quantity"] += quantity
        b["interactions"] += 1

    # Sorted list so the chart's x-axis is in order.
    return [
        {"period": k, "quantity": round(v["quantity"], 1), "interactions": v["interactions"]}
        for k, v in sorted(buckets.items())
    ]


@app.get("/metrics/by-department", dependencies=[Depends(current_user)])
def metrics_by_department(
    start: date | None = Query(default=None),
    end: date | None = Query(default=None),
    db: Session = Depends(get_db),
):
    """
    Totals per department for the comparison bar chart.
    SELECT d.name, count(*), sum(quantity), count(DISTINCT student_hash)
    FROM interactions JOIN departments d ... GROUP BY d.name
    """
    conds = base_query(None, start, end)
    rows = db.execute(
        select(
            Department.name,
            func.count(Interaction.id),
            func.coalesce(func.sum(Interaction.quantity), 0.0),
            func.count(func.distinct(Interaction.student_hash)),
        )
        .join(Department, Department.id == Interaction.department_id)
        .where(*conds)
        .group_by(Department.name)
        .order_by(Department.name)
    ).all()

    return [
        {
            "department": name,
            "interactions": n,
            "total_quantity": round(float(q), 1),
            "students_served": suppress(s),
        }
        for name, n, q, s in rows
    ]


@app.get("/export")
def export_csv(
    department_id: int | None = Query(default=None, ge=1),
    start: date | None = Query(default=None),
    end: date | None = Query(default=None),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    """SCRUM-45: CSV download of the currently filtered dashboard (per-program
    aggregate). Small cells are suppressed (BR-2); the action is audited."""
    conds = base_query(department_id, start, end)
    rows = db.execute(
        select(
            Department.name,
            Program.name,
            Program.unit,
            func.count(Interaction.id),
            func.coalesce(func.sum(Interaction.quantity), 0.0),
            func.count(func.distinct(Interaction.student_hash)),
        )
        .join(Program, Program.id == Interaction.program_id)
        .join(Department, Department.id == Interaction.department_id)
        .where(*conds)
        .group_by(Department.name, Program.name, Program.unit)
        .order_by(Department.name, Program.name)
    ).all()

    db.add(AuditLog(
        user_id=user.id,
        action="export",
        detail=f"department_id={department_id} start={start} end={end} rows={len(rows)}",
    ))
    db.commit()

    def iter_csv():
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow([
            "department", "program", "unit", "interactions",
            "total_quantity", "students_served", "estimated_value_usd",
        ])
        yield buf.getvalue(); buf.seek(0); buf.truncate()
        for dept, prog, unit, n, q, s in rows:
            est = round(float(q) * USD_PER_LB, 2) if unit == "lbs" else ""
            writer.writerow([dept, prog, unit, n, round(float(q), 1), suppress(s), est])
            yield buf.getvalue(); buf.seek(0); buf.truncate()

    filename = f"bnid-export-{date.today().isoformat()}.csv"
    return StreamingResponse(
        iter_csv(),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


class AggregateEntry(BaseModel):
    """SCRUM-244: an aggregate total a coordinator enters by hand because the
    service isn't tracked per-visit (e.g. 230 attendees at a resource fair)."""
    department_id: int = Field(ge=1)
    program: str = Field(min_length=1, max_length=120)
    unit: str = Field(default="visits", min_length=1, max_length=20)
    occurred_on: date
    quantity: float = Field(gt=0)
    note: str | None = Field(default=None, max_length=200)


@app.post("/interactions/aggregate", dependencies=[Depends(require_browser_header)])
def create_aggregate_entry(
    entry: AggregateEntry,
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
) -> dict:
    """Record a single aggregate total for a service that isn't tracked per
    student. Stored as one Interaction row (source="manual_aggregate", no
    student_hash) so dashboards and exports include it alongside file uploads."""
    dept = db.get(Department, entry.department_id)
    if not dept:
        raise HTTPException(422, "Unknown department.")
    name = entry.program.strip()
    unit = entry.unit.strip() or "visits"
    program = db.scalar(
        select(Program).where(Program.department_id == dept.id, Program.name == name)
    )
    created = False
    if not program:
        program = Program(department_id=dept.id, name=name, unit=unit)
        db.add(program)
        db.flush()
        created = True
    db.add(Interaction(
        department_id=dept.id,
        program_id=program.id,
        occurred_on=entry.occurred_on,
        quantity=entry.quantity,
        student_hash=None,
        source="manual_aggregate",
    ))
    detail = f"{name} on {entry.occurred_on.isoformat()}: {entry.quantity} {program.unit} -> {dept.name}"
    if entry.note:
        detail += f" ({entry.note[:80]})"
    db.add(AuditLog(user_id=user.id, action="aggregate_entry", detail=detail[:1000]))
    db.commit()
    return {"inserted": 1, "program_created": created, "program": name, "unit": program.unit}


@app.get("/metrics/by-office-program", dependencies=[Depends(current_user)])
@app.get("/metrics/programs", dependencies=[Depends(current_user)])
def metrics_programs(
    department_id: int | None = Query(default=None, ge=1),
    start: date | None = Query(default=None),
    end: date | None = Query(default=None),
    db: Session = Depends(get_db),
):
    """
    Totals per program, keeping the program's unit so the UI can label numbers
    properly ("12,984 lbs" instead of a vague "quantity").  For programs measured
    in pounds we also return the USDA-style estimated dollar value that
    Retriever Essentials already reports from PantrySoft.

    Example row:
      {"program": "Pantry visit", "department": "Retriever Essentials", "unit": "lbs",
       "total_quantity": 12984.3, "interactions": 1987, "students_served": 812,
       "estimated_value_usd": 37914.2}
    """
    conds = base_query(department_id, start, end)
    rows = db.execute(
        select(
            Program.name,
            Program.unit,
            Department.name,
            func.count(Interaction.id),
            func.coalesce(func.sum(Interaction.quantity), 0.0),
            func.count(func.distinct(Interaction.student_hash)),
        )
        .join(Program, Program.id == Interaction.program_id)
        .join(Department, Department.id == Interaction.department_id)
        .where(*conds)
        .group_by(Program.name, Program.unit, Department.name)
        .order_by(Department.name, Program.name)
    ).all()

    return [
        {
            "program": prog,
            "unit": unit,
            "department": dept,
            "interactions": n,
            "total_quantity": round(float(q), 1),
            "students_served": suppress(s),
            # only meaningful for food weight; None otherwise so the UI can hide it
            "estimated_value_usd": round(float(q) * USD_PER_LB, 2) if unit == "lbs" else None,
        }
        for prog, unit, dept, n, q, s in rows
    ]
