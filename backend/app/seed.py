"""
seed.py — fills the database with realistic FAKE data so we can build charts
before the client gives us a real export (JIRA SCRUM-24).

Run it with:   python -m app.seed          (inside the backend container or a venv)
Safe to re-run: it wipes the three tables first.

Nothing here is real: the student IDs are made-up numbers and are hashed
before they are stored, exactly like real uploads will be.
"""

import random
from datetime import date, timedelta

from .database import Base, SessionLocal, engine
from .models import Department, Interaction, Program, hash_student_id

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


def run() -> None:
    """Create tables if missing, clear old rows, insert fresh fake rows."""
    Base.metadata.create_all(bind=engine)      # CREATE TABLE ... IF NOT EXISTS for every model
    db = SessionLocal()
    random.seed(447)                           # same fake data every run → charts are reproducible

    # Wipe in child→parent order so foreign keys don't complain.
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
                # Poisson-ish: random count around per_day, scaled by season.
                n = int(random.gauss(per_day, per_day * 0.25) * seasonal_multiplier(day))
                for _ in range(max(n, 0)):
                    fake_campus_id = f"ZZ{random.randint(1, FAKE_STUDENT_POOL):05d}"  # e.g. ZZ01234
                    rows.append(Interaction(
                        department_id=dept.id,
                        program_id=prog.id,
                        occurred_on=day,
                        quantity=round(max(random.gauss(avg_qty, avg_qty * 0.3), 0.5), 2),
                        student_hash=hash_student_id(fake_campus_id),   # hashed, never raw
                        source="upload",
                    ))
                day += timedelta(days=1)

    db.bulk_save_objects(rows)                 # one big INSERT instead of thousands
    db.commit()
    print(f"Seeded {len(DEPARTMENTS)} departments and {len(rows):,} interactions.")
    db.close()


if __name__ == "__main__":                     # lets `python -m app.seed` work
    run()
