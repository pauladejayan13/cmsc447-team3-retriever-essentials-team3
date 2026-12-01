"""
models.py — the database tables, written as Python classes.

SQLAlchemy turns each class below into a table.  These match section 3.4
(Data Requirements) of the SRS.  Three tables for now:

  Department  →  Program  →  Interaction
  (one unit of the      (one service       (one row of data: a pantry visit,
   Dean of Students      that department    an event attendance, pounds of
   portfolio)            offers)            food handed out ...)

User/login tables live in auth.py (SCRUM-28). Later stories add Upload, Story and AuditLog.
"""

import hashlib                                   # SHA-256, the hash algorithm
import hmac                                      # keyed hashing (hash + secret)
from datetime import date, datetime

from sqlalchemy import Date, DateTime, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .config import STUDENT_ID_HASH_SALT
from .database import Base


class Department(Base):
    """A unit under the Dean of Students, e.g. Retriever Essentials, Veterans."""

    __tablename__ = "departments"                 # actual table name in Postgres

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    # "service" (pantry, care) or "engagement" (events, orgs) — drives which
    # upload template applies and which charts make sense.
    kind: Mapped[str] = mapped_column(String(30), nullable=False, default="service")

    # relationship() lets us write department.programs to get a Python list —
    # SQLAlchemy runs the JOIN for us.
    programs: Mapped[list["Program"]] = relationship(back_populates="department")


class Program(Base):
    """A specific service a department offers, e.g. 'Pantry visit', 'Farmers market'."""

    __tablename__ = "programs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    department_id: Mapped[int] = mapped_column(ForeignKey("departments.id"), nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    # What 'quantity' on an interaction means for this program:
    # "lbs" (pounds of food), "items", "visits", "attendees", "usd".
    unit: Mapped[str] = mapped_column(String(20), nullable=False, default="visits")

    department: Mapped[Department] = relationship(back_populates="programs")
    interactions: Mapped[list["Interaction"]] = relationship(back_populates="program")


class Interaction(Base):
    """
    One row of service data — the 'fact table' every chart is built from.

    Example: on 2026-09-12 the Pantry program recorded 4.5 lbs for one
    (hashed) student.  Aggregating these rows gives pounds/week, visits/month,
    distinct students served, etc.
    """

    __tablename__ = "interactions"
    # Every /metrics route filters on department_id + occurred_on. The composite
    # lets Postgres and SQLite satisfy both from one index scan.
    __table_args__ = (Index("ix_interactions_dept_occurred", "department_id", "occurred_on"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    department_id: Mapped[int] = mapped_column(ForeignKey("departments.id"), nullable=False, index=True)
    program_id: Mapped[int] = mapped_column(ForeignKey("programs.id"), nullable=False, index=True)
    occurred_on: Mapped[date] = mapped_column(Date, nullable=False, index=True)  # the day it happened
    quantity: Mapped[float] = mapped_column(Float, nullable=False, default=1.0)  # meaning depends on program.unit
    # We NEVER store the campus ID itself — only a one-way hash of it (BR / NFR-2).
    # Nullable because some departments only report totals, not per-student rows.
    student_hash: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    # "manual" (typed in the form) or "upload" (came from a CSV/XLSX file)
    source: Mapped[str] = mapped_column(String(20), nullable=False, default="upload")
    # Nullable so historical/seeded rows stay valid; set for every new upload so
    # SCRUM-253 can delete the rows a bad upload created.
    upload_id: Mapped[int | None] = mapped_column(ForeignKey("uploads.id"), nullable=True, index=True)
    # SCRUM-256: optional non-identifying population tag ("veteran", "grad", …).
    # Validated against a fixed list on the way in; never stores a free-text
    # major or program-of-study string. Powers SCRUM-240 population aggregates.
    population_tag: Mapped[str | None] = mapped_column(String(30), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)

    program: Mapped[Program] = relationship(back_populates="interactions")


# SCRUM-256 / SCRUM-240: the only values the server will store for population_tag.
# Add new tags here; the upload validator and /metrics/populations read this set.
POPULATION_TAGS: tuple[str, ...] = (
    "veteran",
    "grad",
    "first_gen",
    "international",
    "transfer",
    "commuter",
)
POPULATION_LABELS: dict[str, str] = {
    "veteran": "Veteran students",
    "grad": "Graduate students",
    "first_gen": "First-generation students",
    "international": "International students",
    "transfer": "Transfer students",
    "commuter": "Commuter students",
}


class Upload(Base):
    """One recorded CSV/XLSX upload, for history + duplicate detection (SCRUM-33/34)."""

    __tablename__ = "uploads"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    department_id: Mapped[int] = mapped_column(ForeignKey("departments.id"), nullable=False, index=True)
    uploader_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    row_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(20), nullable=False)        # "accepted" | "rejected"
    start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    # SHA-256 of the canonical row payload; identical files produce the same
    # fingerprint, so re-uploads for the same department+range are refused.
    fingerprint: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)


class Story(Base):
    """SCRUM-42/43: one student success story submitted by a coordinator and
    reviewed by an admin before it shows up on the dashboard.

    Status transitions (enforced in stories.py):
      draft    -> pending   (author submits)
      pending  -> approved  (admin approves)
      pending  -> rejected  (admin rejects, note required)
      rejected -> pending   (author resubmits after edits)
    Approved and rejected are terminal from the author's side.
    """

    __tablename__ = "stories"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    department_id: Mapped[int] = mapped_column(ForeignKey("departments.id"), nullable=False, index=True)
    author_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    body: Mapped[str] = mapped_column(String(2000), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="draft", index=True)
    review_note: Mapped[str | None] = mapped_column(String(500), nullable=True)
    reviewed_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class AuditLog(Base):
    """Append-only record of who did what. Written for every upload and export."""

    __tablename__ = "audit_log"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    action: Mapped[str] = mapped_column(String(40), nullable=False, index=True)  # "upload" | "upload_rejected" | "export"
    detail: Mapped[str] = mapped_column(String(1000), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)


class MappingProfile(Base):
    """SCRUM-255: a reusable {source_column: target_key} mapping for a department.

    Why not JSONB: SQLite is still the test backend. We store the mapping as a
    text blob and let the router validate it on read + write.
    """

    __tablename__ = "mapping_profiles"
    __table_args__ = (UniqueConstraint("department_id", "name", name="uq_mapping_profiles_dept_name"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    department_id: Mapped[int] = mapped_column(ForeignKey("departments.id"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    mapping: Mapped[str] = mapped_column(Text, nullable=False)   # JSON-encoded dict
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)


class ReminderLog(Base):
    """SCRUM-252: one row per reminder email sent to a department uploader so
    the scheduler doesn't double-send during a slow window."""

    __tablename__ = "reminder_log"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    department_id: Mapped[int] = mapped_column(ForeignKey("departments.id"), nullable=False, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), nullable=False, index=True)
    sent_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)


def hash_student_id(campus_id: str) -> str:
    """
    Turn a real campus ID into an irreversible 64-character fingerprint.

    Same ID → same hash, so we can still count distinct students, but nobody
    can get the ID back out of the database.  The salt is a secret from .env,
    so even someone who knows a student's ID can't compute the hash without it.
    """
    # HMAC-SHA256 is the standard way to combine a secret key with a hash.
    # It is what NIST recommends for "keyed" hashing and is resistant to the
    # length-extension trick that plain sha256(secret + id) is exposed to.
    return hmac.new(
        STUDENT_ID_HASH_SALT.encode(),           # the secret key from .env
        campus_id.strip().upper().encode(),      # normalise so "ab123" == "AB123"
        hashlib.sha256,
    ).hexdigest()
