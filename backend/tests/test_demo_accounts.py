"""Tests for seed.seed_demo_accounts: dev-only, password-driven, idempotent,
never leaks the password."""
import os
import pytest
from sqlalchemy import delete, select

from app import seed
from app.auth import User, hasher
from app.database import SessionLocal

DEV_PW = "demo-password-12plus"


@pytest.fixture(autouse=True)
def _clean_users():
    with SessionLocal() as db:
        db.execute(delete(User).where(User.email.in_([seed.DEMO_ADMIN_EMAIL, seed.DEMO_CONTRIBUTOR_EMAIL])))
        db.commit()
    yield
    with SessionLocal() as db:
        db.execute(delete(User).where(User.email.in_([seed.DEMO_ADMIN_EMAIL, seed.DEMO_CONTRIBUTOR_EMAIL])))
        db.commit()


def test_refuses_when_app_env_not_development(monkeypatch):
    monkeypatch.setattr(seed, "APP_ENV", "production")
    monkeypatch.setenv("DEMO_PASSWORD", DEV_PW)
    with SessionLocal() as db, pytest.raises(SystemExit):
        seed.seed_demo_accounts(db)


def test_skips_when_password_missing(monkeypatch, capsys):
    monkeypatch.setattr(seed, "APP_ENV", "development")
    monkeypatch.delenv("DEMO_PASSWORD", raising=False)
    with SessionLocal() as db:
        seed.seed_demo_accounts(db)
        assert db.scalar(select(User).where(User.email == seed.DEMO_ADMIN_EMAIL)) is None
    out = capsys.readouterr().out
    assert "DEMO_PASSWORD" in out
    assert DEV_PW not in out


def test_skips_when_password_too_short(monkeypatch, capsys):
    monkeypatch.setattr(seed, "APP_ENV", "development")
    monkeypatch.setenv("DEMO_PASSWORD", "short")
    with SessionLocal() as db:
        seed.seed_demo_accounts(db)
        assert db.scalar(select(User).where(User.email == seed.DEMO_ADMIN_EMAIL)) is None
    assert "short" not in capsys.readouterr().out


def test_creates_two_accounts_with_correct_admin_flags(monkeypatch, capsys):
    monkeypatch.setattr(seed, "APP_ENV", "development")
    monkeypatch.setenv("DEMO_PASSWORD", DEV_PW)
    with SessionLocal() as db:
        seed.seed_demo_accounts(db)
        admin = db.scalar(select(User).where(User.email == seed.DEMO_ADMIN_EMAIL))
        contrib = db.scalar(select(User).where(User.email == seed.DEMO_CONTRIBUTOR_EMAIL))
    assert admin is not None and admin.is_admin is True
    assert contrib is not None and contrib.is_admin is False
    # Password hash is argon2; the raw password must not leak into stdout.
    assert DEV_PW not in capsys.readouterr().out
    assert admin.password_hash.startswith("$argon2")


def test_resets_password_and_admin_flag_idempotently(monkeypatch):
    monkeypatch.setattr(seed, "APP_ENV", "development")
    monkeypatch.setenv("DEMO_PASSWORD", DEV_PW)
    # Pre-seed with an old password and the wrong admin flag.
    with SessionLocal() as db:
        db.add(User(email=seed.DEMO_ADMIN_EMAIL, password_hash=hasher.hash("old-password-12345"), is_admin=False))
        db.add(User(email=seed.DEMO_CONTRIBUTOR_EMAIL, password_hash=hasher.hash("old-password-12345"), is_admin=True))
        db.commit()
    with SessionLocal() as db:
        seed.seed_demo_accounts(db)
        admin = db.scalar(select(User).where(User.email == seed.DEMO_ADMIN_EMAIL))
        contrib = db.scalar(select(User).where(User.email == seed.DEMO_CONTRIBUTOR_EMAIL))
    # Flags are forced back to the expected values.
    assert admin.is_admin is True
    assert contrib.is_admin is False
    # Password was rehashed to the new value.
    assert hasher.verify(admin.password_hash, DEV_PW)
    assert hasher.verify(contrib.password_hash, DEV_PW)


def test_remote_database_wipe_requires_flag(monkeypatch):
    # Pretend DATABASE_URL points at Neon; seed.run() must refuse without the flag.
    monkeypatch.setattr(seed, "DATABASE_URL", "postgresql://u:p@ep-cool-123.us-east-1.aws.neon.tech/bnid")
    with pytest.raises(SystemExit):
        seed.run()
