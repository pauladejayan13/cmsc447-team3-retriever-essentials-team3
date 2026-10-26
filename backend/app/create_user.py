"""Create a dashboard account locally: python -m app.create_user.

Prompts hide the password; no default password or public signup is provided.
"""
from getpass import getpass
from sqlalchemy import select
from .auth import User, hasher
from .database import Base, SessionLocal, engine


def main():
    email = input("Dashboard email: ").strip().lower()
    if len(email) > 254 or "@" not in email or not email.split("@", 1)[0] or not email.split("@", 1)[1]:
        raise SystemExit("Enter a valid email address.")
    password = getpass("Choose a dashboard-only password (12+ characters): ")
    if not 12 <= len(password) <= 128:
        raise SystemExit("Use 12 to 128 characters.")
    if password != getpass("Confirm password: "):
        raise SystemExit("Passwords did not match.")
    Base.metadata.create_all(engine)
    with SessionLocal() as db:
        if db.scalar(select(User).where(User.email == email)):
            raise SystemExit("That account already exists; no changes made.")
        db.add(User(email=email, password_hash=hasher.hash(password)))
        db.commit()
    print("Dashboard account created. You can now sign in.")


if __name__ == "__main__":
    main()
