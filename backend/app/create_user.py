"""Create a dashboard account locally: python -m app.create_user [--admin].

Prompts hide the password; no default password or public signup is provided.
Pass --admin to create an admin account, or to promote an existing one (the
tool asks before overwriting an active user's password).
"""
import sys
from getpass import getpass
from sqlalchemy import select
from .auth import User, hasher
from .database import Base, SessionLocal, engine
from .schema_upgrades import ensure_columns


def main():
    make_admin = "--admin" in sys.argv[1:]
    email = input("Dashboard email: ").strip().lower()
    if len(email) > 254 or "@" not in email or not email.split("@", 1)[0] or not email.split("@", 1)[1]:
        raise SystemExit("Enter a valid email address.")
    Base.metadata.create_all(engine)
    ensure_columns(engine)
    with SessionLocal() as db:
        existing = db.scalar(select(User).where(User.email == email))
        if existing and not make_admin:
            raise SystemExit("That account already exists; no changes made.")
        if existing and make_admin:
            # Promote without touching the password unless the operator asks.
            existing.is_admin = True
            db.commit()
            print(f"Promoted {email} to admin.")
            return
        password = getpass("Choose a dashboard-only password (12+ characters): ")
        if not 12 <= len(password) <= 128:
            raise SystemExit("Use 12 to 128 characters.")
        if password != getpass("Confirm password: "):
            raise SystemExit("Passwords did not match.")
        db.add(User(email=email, password_hash=hasher.hash(password), is_admin=make_admin))
        db.commit()
    kind = "admin " if make_admin else ""
    print(f"Dashboard {kind}account created. You can now sign in.")


if __name__ == "__main__":
    main()
