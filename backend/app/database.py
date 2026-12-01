"""
database.py — opens the connection to PostgreSQL and hands out sessions.

A "session" is one conversation with the database.  Every API request gets
its own session, uses it, and closes it.  FastAPI's dependency system
(Depends(get_db) in main.py) makes that automatic.
"""

from sqlalchemy import create_engine                 # the thing that talks to the DB
from sqlalchemy.orm import sessionmaker, DeclarativeBase  # session factory + model base class

from .config import DATABASE_URL

# SQLite needs one extra flag to allow use from FastAPI's threads; Postgres does not.
_is_sqlite = DATABASE_URL.startswith("sqlite")
connect_args: dict = {"check_same_thread": False} if _is_sqlite else {}
# Neon's pooled endpoint silently drops idle connections. pool_pre_ping fires a
# trivial SELECT before each checkout, so the first real query after a nap
# doesn't fail with "server closed the connection unexpectedly".
engine_kwargs: dict = {"connect_args": connect_args}
if not _is_sqlite:
    engine_kwargs["pool_pre_ping"] = True

# The engine is created once when the app starts and reused for every request.
engine = create_engine(DATABASE_URL, **engine_kwargs)

# SessionLocal() gives us a new session bound to that engine.
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)


class Base(DeclarativeBase):
    """Every table class in models.py inherits from this so SQLAlchemy can find them."""
    pass


def get_db():
    """
    FastAPI dependency: yields a session for one request, then always closes it.

    Usage in a route:  def my_route(db: Session = Depends(get_db)): ...
    The 'yield' hands the session to the route; the 'finally' runs after the
    route returns, even if it raised an error.
    """
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
