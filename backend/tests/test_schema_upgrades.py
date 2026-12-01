"""Tests for schema_upgrades.ensure_columns — the ALTER TABLE backfill that
keeps the walking-skeleton DB running without Alembic."""
from sqlalchemy import create_engine, inspect, text

from app.schema_upgrades import ensure_columns


def test_adds_missing_columns_on_sqlite(tmp_path):
    db = tmp_path / "upgrade.db"
    engine = create_engine(f"sqlite:///{db}")
    # Build the old shape of the two tables ensure_columns is meant to catch up on.
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, password_hash TEXT, is_active BOOLEAN)"))
        conn.execute(text("CREATE TABLE interactions (id INTEGER PRIMARY KEY, department_id INTEGER, program_id INTEGER, occurred_on TEXT, quantity REAL, student_hash TEXT, source TEXT, created_at TEXT)"))

    altered = ensure_columns(engine)
    assert ("users", "is_admin") in altered
    assert ("interactions", "upload_id") in altered
    assert ("interactions", "population_tag") in altered

    cols_users = {c["name"] for c in inspect(engine).get_columns("users")}
    cols_inter = {c["name"] for c in inspect(engine).get_columns("interactions")}
    assert "is_admin" in cols_users
    assert "upload_id" in cols_inter
    assert "population_tag" in cols_inter


def test_is_idempotent(tmp_path):
    db = tmp_path / "upgrade.db"
    engine = create_engine(f"sqlite:///{db}")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, password_hash TEXT, is_active BOOLEAN)"))
    assert ensure_columns(engine) == [("users", "is_admin"), ("users", "role")]
    assert ensure_columns(engine) == []  # second pass sees the columns, no-ops


def test_skips_tables_that_do_not_exist_yet(tmp_path):
    # Fresh install: create_all handles everything; ensure_columns stays silent.
    db = tmp_path / "upgrade.db"
    engine = create_engine(f"sqlite:///{db}")
    assert ensure_columns(engine) == []
