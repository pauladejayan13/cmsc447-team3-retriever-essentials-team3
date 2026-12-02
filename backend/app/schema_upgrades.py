"""SCRUM-23: in-place column adds for schemas created before a new field landed.

Base.metadata.create_all leaves existing tables alone, so a `users` table that
predates `is_admin` keeps missing it and the app blows up on first query. Until
Alembic shows up (sprint 4+), run this once at startup to ALTER TABLE ADD the
columns the ORM expects.

Two dialects only: SQLite for tests, Postgres for Docker / production.
"""
from __future__ import annotations

from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine


# (table, column, column_sql for ADD COLUMN) — keep in sync with models.py/auth.py
_REQUIRED: list[tuple[str, str, str]] = [
    ("users", "is_admin", "BOOLEAN NOT NULL DEFAULT FALSE"),
    ("users", "role", "VARCHAR(20) NOT NULL DEFAULT 'contributor'"),
    ("interactions", "upload_id", "INTEGER NULL"),
    ("interactions", "population_tag", "VARCHAR(30) NULL"),
]


def ensure_columns(engine: Engine) -> list[tuple[str, str]]:
    """Add any missing column from _REQUIRED. Returns the pairs it altered.
    Also creates the composite index on interactions(department_id, occurred_on)
    that the /metrics routes depend on, idempotently."""
    inspector = inspect(engine)
    altered: list[tuple[str, str]] = []
    dialect = engine.dialect.name
    with engine.begin() as conn:
        for table, column, column_sql in _REQUIRED:
            if table not in inspector.get_table_names():
                # New install: create_all will add it with the right schema.
                continue
            existing = {c["name"] for c in inspector.get_columns(table)}
            if column in existing:
                continue
            if dialect == "postgresql":
                conn.execute(text(
                    f'ALTER TABLE "{table}" ADD COLUMN IF NOT EXISTS "{column}" {column_sql}'
                ))
            else:
                conn.execute(text(f'ALTER TABLE "{table}" ADD COLUMN "{column}" {column_sql}'))
            altered.append((table, column))
        if "interactions" in inspector.get_table_names():
            conn.execute(text(
                'CREATE INDEX IF NOT EXISTS ix_interactions_dept_occurred '
                'ON interactions (department_id, occurred_on)'
            ))
            conn.execute(text(
                'CREATE INDEX IF NOT EXISTS ix_interactions_population_tag '
                'ON interactions (population_tag)'
            ))
        # Backfill: existing is_admin=true users were created before role existed;
        # bring them up so require_role('admin') keeps letting them in.
        if "users" in inspector.get_table_names():
            cols = {c["name"] for c in inspector.get_columns("users")}
            if {"is_admin", "role"} <= cols:
                conn.execute(text(
                    "UPDATE users SET role = 'admin' WHERE is_admin = TRUE AND role = 'contributor'"
                ))
    return altered
