"""
seed.py — fills the database with realistic FAKE data so we can build charts
before the client gives us a real export (JIRA SCRUM-24).

Run it with:   python -m app.seed          (inside the backend container or a venv)
Safe to re-run: it wipes the three tables first.

Nothing here is real: the student IDs are made-up numbers and are hashed
before they are stored, exactly like real uploads will be.
"""

import os
import random
import sys
from datetime import date, timedelta
from urllib.parse import urlparse

from sqlalchemy import select

from .config import APP_ENV, DATABASE_URL
from .database import Base, SessionLocal, engine
from .models import Department, Interaction, MappingProfile, POPULATION_TAGS, Program, ReminderLog, Story, hash_student_id
from .schema_upgrades import ensure_columns

DEMO_ADMIN_EMAIL = "admin@bnid.test"
DEMO_CONTRIBUTOR_EMAIL = "contributor@bnid.test"

# Any host not in this set is treated as a shared / remote database that other
# teammates are reading from. Wiping it should take an explicit flag.
_LOCAL_HOSTS = {"", "localhost", "127.0.0.1", "::1", "db"}

# ---------------------------------------------------------------------------
# What the fake portfolio looks like.  Numbers are loosely based on what
# Michael showed from PantrySoft (≈13,000 lb / ≈2,000 visits in 6 weeks).
# ---------------------------------------------------------------------------
DEPARTMENTS = [
    # (department name, kind, [ (program name, unit, avg rows per weekday, avg quantity) ])
    ("Retriever Essentials", "service", [
        ("Pantry visit", "lbs", 60, 6.5),        # ~60 visits a day, ~6.5 lb each
        ("Farmers market", "lbs", 12, 4.0),
        ("Clothing closet", "items", 3, 1.5),
    ]),
    ("Retriever CARE", "service", [
        ("Referral", "visits", 4, 1.0),
        ("Coaching session", "visits", 6, 1.0),
    ]),
    ("Student Engagement", "engagement", [
        ("Event attendance", "attendees", 40, 1.0),
        ("Org membership", "attendees", 15, 1.0),
    ]),
    ("Veteran Student Services", "engagement", [
        ("Center check-in", "visits", 8, 1.0),
    ]),
]

FAKE_STUDENT_POOL = 3000       # how many distinct fake students exist
START = date(2025, 9, 1)       # one full academic year of history
END = date(2026, 9, 12)


def seasonal_multiplier(d: date) -> float:
    """
    Make the data look like a real campus: busy in Sep–Nov and Feb–Apr,
    quiet over winter break and summer, nothing on weekends.
    """
    if d.weekday() >= 5:                       # Saturday=5, Sunday=6 → closed
        return 0.0
    m = d.month
    if m in (12, 1):                           # finals + winter break
        return 0.35
    if m in (6, 7, 8):                         # summer
        return 0.25
    if m in (9, 10, 11, 2, 3, 4):              # peak semester months
        return 1.0
    return 0.7                                 # May (end of spring)


def _is_remote_database() -> bool:
    """SQLite and the localhost / `db` hosts are safe to wipe without warning.
    Anything else (Neon, RDS, a teammate's forwarded port) is treated as shared."""
    if DATABASE_URL.startswith("sqlite"):
        return False
    try:
        host = (urlparse(DATABASE_URL).hostname or "").lower()
    except ValueError:
        return True   # unparseable → err on the side of "shared", caller must flag
    return host not in _LOCAL_HOSTS


def run(yes_wipe_shared: bool = False, rows_target: int | None = None) -> None:
    """Create tables if missing, clear old rows, insert fresh fake rows.

    Refuses to wipe a shared / remote database (Neon, RDS, teammate's port)
    unless ``yes_wipe_shared=True`` is passed. The CLI accepts the same choice
    via ``--yes-wipe-shared``.

    ``rows_target`` scales the per-day counts so the final interaction count
    lands near that target — used by the load test (NFR: ~50k rows). The
    baseline seed (all defaults) produces about 26,000 rows.
    """
    BASELINE_ROWS = 26_465   # measured from the current DEPARTMENTS config
    scale = max(0.1, rows_target / BASELINE_ROWS) if rows_target else 1.0
    if _is_remote_database() and not yes_wipe_shared:
        host = urlparse(DATABASE_URL).hostname or "<unknown>"
        raise SystemExit(
            f"Refusing to wipe {host}: DATABASE_URL points at a non-local database "
            "that the rest of the team may be reading from. Re-run with "
            "`--yes-wipe-shared` if you really mean to erase everyone's data."
        )
    if _is_remote_database():
        host = urlparse(DATABASE_URL).hostname or "<unknown>"
        print(f"WARNING: wiping shared database at {host} — this erases EVERYONE'S data.")

    Base.metadata.create_all(bind=engine)      # CREATE TABLE ... IF NOT EXISTS for every model
    ensure_columns(engine)                     # backfill columns added since the tables were first created
    db = SessionLocal()
    random.seed(447)                           # same fake data every run → charts are reproducible

    # Wipe in child→parent order so foreign keys don't complain. The Sprint-3
    # tables (Story / MappingProfile / ReminderLog) all reference departments,
    # so they clear first.
    db.query(Story).delete()
    db.query(MappingProfile).delete()
    db.query(ReminderLog).delete()
    db.query(Interaction).delete()
    db.query(Program).delete()
    db.query(Department).delete()
    db.commit()

    rows: list[Interaction] = []
    for dept_name, kind, programs in DEPARTMENTS:
        dept = Department(name=dept_name, kind=kind)
        db.add(dept)
        db.flush()                             # flush() assigns dept.id without committing yet

        for prog_name, unit, per_day, avg_qty in programs:
            prog = Program(department_id=dept.id, name=prog_name, unit=unit)
            db.add(prog)
            db.flush()

            day = START
            while day <= END:
                # Poisson-ish: random count around per_day, scaled by season
                # and by the --rows target (default 1.0).
                n = int(random.gauss(per_day, per_day * 0.25) * seasonal_multiplier(day) * scale)
                for _ in range(max(n, 0)):
                    fake_campus_id = f"ZZ{random.randint(1, FAKE_STUDENT_POOL):05d}"  # e.g. ZZ01234
                    # SCRUM-256/240: about half of rows carry a non-identifying
                    # population tag so the Populations page has real numbers.
                    pop = random.choice(POPULATION_TAGS) if random.random() < 0.45 else None
                    rows.append(Interaction(
                        department_id=dept.id,
                        program_id=prog.id,
                        occurred_on=day,
                        quantity=round(max(random.gauss(avg_qty, avg_qty * 0.3), 0.5), 2),
                        student_hash=hash_student_id(fake_campus_id),   # hashed, never raw
                        source="upload",
                        population_tag=pop,
                    ))
                day += timedelta(days=1)

    # One giant INSERT blows past Neon's pooled-endpoint packet size; batch it.
    BATCH = 500
    for i in range(0, len(rows), BATCH):
        db.bulk_save_objects(rows[i:i + BATCH])
        db.commit()
    print(f"Seeded {len(DEPARTMENTS)} departments and {len(rows):,} interactions.")
    seed_demo_accounts(db)
    db.close()


def seed_demo_accounts(db) -> None:
    """Create the two demo accounts everyone shares in development.

    Guard rails:
      - Refuses when APP_ENV != "development" so prod databases stay clean.
      - Needs DEMO_PASSWORD (12+ chars) in the environment; if it's missing
        the function skips silently and prints how to set it. The password
        itself is NEVER printed, echoed, or stored in plaintext.
      - If the accounts already exist, their password is reset and the admin
        flag is forced back to the expected value (admin for admin@bnid.test,
        non-admin for contributor@bnid.test).
    """
    from .auth import User, UserDepartment, hasher  # local import; keeps seed importable without full app wiring
    from sqlalchemy import delete as sa_delete

    if APP_ENV != "development":
        raise SystemExit(
            f"Refusing to seed demo accounts: APP_ENV={APP_ENV!r} (must be 'development')."
        )
    password = os.environ.get("DEMO_PASSWORD", "")
    if not password:
        print("DEMO_PASSWORD not set — skipping demo accounts. Set it in .env (12+ chars) to create admin@bnid.test and contributor@bnid.test.")
        return
    if not 12 <= len(password) <= 128:
        print("DEMO_PASSWORD must be 12-128 characters — skipping demo accounts.")
        return

    # Admin keeps is_admin=True (mirrors role=admin for pre-SCRUM-30 callers).
    # Contributor is scoped to Retriever Essentials per the sprint plan.
    specs = [
        (DEMO_ADMIN_EMAIL, "admin", True, None),
        (DEMO_CONTRIBUTOR_EMAIL, "contributor", False, "Retriever Essentials"),
    ]
    for email, role, is_admin, dept_name in specs:
        user = db.scalar(select(User).where(User.email == email))
        if user:
            user.password_hash = hasher.hash(password)
            user.is_admin = is_admin
            user.is_active = True
            user.role = role
        else:
            user = User(email=email, password_hash=hasher.hash(password), is_admin=is_admin, role=role)
            db.add(user)
            db.flush()
        # Reset the user's department assignments to match the spec on every run.
        db.execute(sa_delete(UserDepartment).where(UserDepartment.user_id == user.id))
        if dept_name:
            dept_id = db.scalar(select(Department.id).where(Department.name == dept_name))
            if dept_id:
                db.add(UserDepartment(user_id=user.id, department_id=dept_id))
    db.commit()
    # NEVER print the password itself — only the fact that accounts are ready.
    print(f"Demo accounts ready: {DEMO_ADMIN_EMAIL} (admin), {DEMO_CONTRIBUTOR_EMAIL} (contributor, Retriever Essentials).")
    _seed_demo_stories(db)


def _seed_demo_stories(db) -> None:
    """SCRUM-42/44: a couple of approved stories per service office so the
    Overview + Department pages have real cards to render."""
    from .auth import User
    admin = db.scalar(select(User).where(User.email == DEMO_ADMIN_EMAIL))
    if not admin or db.scalar(select(Story)) is not None:
        return
    samples = [
        ("Retriever Essentials", "A full cart on a tight week",
         "A student stopped in during midterms and left with a full cart — produce, pasta, canned proteins, "
         "and a care pack. They told the volunteer they'd skipped meals three days that week."),
        ("Retriever Essentials", "From one visit to volunteering",
         "A student first came in last semester for groceries. This fall they signed up as a weekly volunteer "
         "and now helps new students find what they need on the shelves."),
        ("Student Engagement", "A smaller club finds a home",
         "An affinity organization that used to share meeting rooms secured a dedicated space on the third floor "
         "this term, and attendance tripled by week four."),
    ]
    for dept_name, title, body in samples:
        dept_id = db.scalar(select(Department.id).where(Department.name == dept_name))
        if not dept_id:
            continue
        s = Story(
            department_id=dept_id,
            author_id=admin.id,
            title=title,
            body=body,
            status="approved",
            reviewed_by=admin.id,
        )
        db.add(s)
    db.commit()


if __name__ == "__main__":                     # lets `python -m app.seed` work
    args = sys.argv[1:]
    rows: int | None = None
    for a in args:
        if a.startswith("--rows="):
            rows = int(a.split("=", 1)[1])
    run(yes_wipe_shared="--yes-wipe-shared" in args, rows_target=rows)
