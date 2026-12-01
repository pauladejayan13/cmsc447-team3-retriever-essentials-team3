"""SCRUM-28: dashboard accounts, Argon2 passwords and revocable cookie sessions.

UMBC SSO and department authorization belong to separate stories. Sessions
and failed-attempt counters are stored in SQL so restarts do not reset them.
"""
import hashlib
import secrets
import time
from threading import Lock

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError, InvalidHashError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import Boolean, Float, ForeignKey, Integer, String, delete, false, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from .config import APP_ENV
from .database import Base, get_db

COOKIE = "bnid_session"
IDLE_SECONDS = 30 * 60
ATTEMPT_WINDOW = 15 * 60
REGISTER_LIMIT = 3  # New accounts per client address per ATTEMPT_WINDOW.
hasher = PasswordHasher()
DUMMY_HASH = hasher.hash(secrets.token_urlsafe(32))
login_lock = Lock()  # Serialize attempts for this project's single API worker.
router = APIRouter(prefix="/auth", tags=["Authentication"])


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    email: Mapped[str] = mapped_column(String(254), unique=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    # shortcut: minimal admin flag for SCRUM-253. Replace with the role model in SCRUM-236.
    is_admin: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())


class LoginSession(Base):
    __tablename__ = "login_sessions"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    last_seen: Mapped[float] = mapped_column(Float)


class LoginAttempt(Base):
    __tablename__ = "login_attempts"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    client_key: Mapped[str] = mapped_column(String(64), index=True)
    attempted_at: Mapped[float] = mapped_column(Float)


class Credentials(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class NewAccount(BaseModel):
    # Match the CLI (`app.create_user`): 12-128 character passwords, email length limit.
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=12, max_length=128)


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def user_info(user: User):
    return {"id": user.id, "email": user.email, "is_admin": bool(user.is_admin)}


def require_browser_header(request: Request):
    # Cross-origin forms cannot send this header; CORS does not allow it.
    # The frontend uses the same-origin Vite /api proxy.
    if request.headers.get("X-BNID-Request") != "1":
        raise HTTPException(403, "Missing request verification header")


def current_user(request: Request, db: Session = Depends(get_db)) -> User:
    token = request.cookies.get(COOKIE, "")
    session = db.get(LoginSession, digest(token)) if token else None
    if not session:
        raise HTTPException(401, "Please sign in")
    user = db.get(User, session.user_id)
    if time.time() - session.last_seen >= IDLE_SECONDS or not user or not user.is_active:
        db.delete(session)
        db.commit()
        raise HTTPException(401, "Your session has expired. Please sign in again.")
    session.last_seen = time.time()
    db.commit()
    return user


def require_admin(user: User = Depends(current_user)) -> User:
    if not user.is_admin:
        raise HTTPException(403, "Admin access required.")
    return user


@router.post("/login", dependencies=[Depends(require_browser_header)])
def login(body: Credentials, request: Request, response: Response, db: Session = Depends(get_db)):
    # Do not trust caller-supplied X-Forwarded-For. Configure trusted proxy
    # handling at the server when deploying behind a reverse proxy.
    client_key = digest(request.client.host if request.client else "unknown")
    with login_lock:
        now = time.time()
        db.execute(delete(LoginAttempt).where(LoginAttempt.attempted_at <= now - ATTEMPT_WINDOW))
        failures = db.scalars(select(LoginAttempt).where(LoginAttempt.client_key == client_key)).all()
        if len(failures) >= 5:
            db.commit()
            retry = max(1, int(ATTEMPT_WINDOW - (now - min(x.attempted_at for x in failures))))
            raise HTTPException(429, "Too many attempts. Please try again later.", headers={"Retry-After": str(retry)})
        user = db.scalar(select(User).where(User.email == body.email.strip().lower()))
        try:
            valid = hasher.verify(user.password_hash if user else DUMMY_HASH, body.password)
        except (VerificationError, InvalidHashError):
            valid = False
        if not valid or not user or not user.is_active:
            db.add(LoginAttempt(client_key=client_key, attempted_at=now))
            db.commit()
            raise HTTPException(401, "Incorrect email or password.")
        if hasher.check_needs_rehash(user.password_hash):
            user.password_hash = hasher.hash(body.password)
        # Re-login rotates this browser's token; stale/expired sessions are removed.
        old_token = request.cookies.get(COOKIE, "")
        db.execute(delete(LoginSession).where(LoginSession.last_seen <= now - IDLE_SECONDS))
        if old_token:
            db.execute(delete(LoginSession).where(LoginSession.token_hash == digest(old_token)))
        token = secrets.token_urlsafe(32)
        db.add(LoginSession(token_hash=digest(token), user_id=user.id, last_seen=now))
        db.execute(delete(LoginAttempt).where(LoginAttempt.client_key == client_key))
        db.commit()
    response.set_cookie(COOKIE, token, httponly=True, secure=APP_ENV == "production", samesite="strict", path="/")
    return user_info(user)


@router.get("/me")
def me(user: User = Depends(current_user)):
    return user_info(user)


@router.post("/register", dependencies=[Depends(require_browser_header)])
def register(body: NewAccount, request: Request, response: Response, db: Session = Depends(get_db)):
    # Signup is open to anyone who can reach the dashboard, but Argon2id hashing,
    # the CSRF header, password strength, and per-IP rate limiting still apply.
    # All accounts share the same access until roles land (SCRUM-236).
    email = body.email.strip().lower()
    local, _, domain = email.partition("@")
    if not local or not domain:
        raise HTTPException(422, "Enter a valid email address.")
    # Prefixed client_key so registration throttling is separate from login's.
    client_key = digest("register:" + (request.client.host if request.client else "unknown"))
    with login_lock:
        now = time.time()
        db.execute(delete(LoginAttempt).where(LoginAttempt.attempted_at <= now - ATTEMPT_WINDOW))
        attempts = db.scalars(select(LoginAttempt).where(LoginAttempt.client_key == client_key)).all()
        if len(attempts) >= REGISTER_LIMIT:
            db.commit()
            retry = max(1, int(ATTEMPT_WINDOW - (now - min(a.attempted_at for a in attempts))))
            raise HTTPException(429, "Too many account requests. Please try again later.", headers={"Retry-After": str(retry)})
        if db.scalar(select(User).where(User.email == email)):
            db.add(LoginAttempt(client_key=client_key, attempted_at=now))
            db.commit()
            raise HTTPException(409, "An account with that email already exists.")
        created = User(email=email, password_hash=hasher.hash(body.password))
        db.add(created)
        db.add(LoginAttempt(client_key=client_key, attempted_at=now))
        db.flush()
        # Sign the new user in immediately so they don't type the password again.
        token = secrets.token_urlsafe(32)
        db.add(LoginSession(token_hash=digest(token), user_id=created.id, last_seen=now))
        db.commit()
        db.refresh(created)
    response.set_cookie(COOKIE, token, httponly=True, secure=APP_ENV == "production", samesite="strict", path="/")
    return user_info(created)


@router.post("/logout", dependencies=[Depends(require_browser_header)])
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    db.execute(delete(LoginSession).where(LoginSession.token_hash == digest(request.cookies.get(COOKIE, ""))))
    db.commit()
    response.delete_cookie(COOKIE, path="/", httponly=True, secure=APP_ENV == "production", samesite="strict")
    return {"status": "ok"}
