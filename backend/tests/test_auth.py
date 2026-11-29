"""Authentication contract tests, using real hashes and a temporary test DB."""
import time
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete
from app.main import app
from app.database import SessionLocal
from app.auth import User, LoginSession, LoginAttempt, hasher, digest, COOKIE, IDLE_SECONDS

HEADERS = {"X-BNID-Request": "1"}
EMAIL = "login@example.test"
PASSWORD = "local-test-password-28"


@pytest.fixture
def client():
    with SessionLocal() as db:
        db.execute(delete(LoginSession))
        db.execute(delete(LoginAttempt))
        db.execute(delete(User))
        db.add(User(email=EMAIL, password_hash=hasher.hash(PASSWORD)))
        db.commit()
    with TestClient(app) as browser:
        yield browser


def login(client, email=EMAIL, password=PASSWORD):
    return client.post("/auth/login", json={"email": email, "password": password}, headers=HEADERS)


@pytest.mark.parametrize("path", ["/auth/me", "/departments", "/metrics/summary", "/metrics/trend", "/metrics/by-department", "/metrics/programs"])
def test_anonymous_requests_blocked(client, path):
    assert client.get(path).status_code == 401


def test_login_and_cookie(client):
    response = login(client, email=" LOGIN@EXAMPLE.TEST ")
    assert response.status_code == 200
    assert response.json()["email"] == EMAIL
    cookie = response.headers["set-cookie"]
    assert "HttpOnly" in cookie and "SameSite=strict" in cookie
    assert "password" not in str(response.json())
    assert client.get("/auth/me").status_code == 200
    assert client.get("/metrics/summary").status_code == 200
    with SessionLocal() as db:
        token = client.cookies.get(COOKIE)
        assert db.get(LoginSession, digest(token)) is not None
        assert db.get(LoginSession, token) is None
        assert db.query(User).first().password_hash.startswith("$argon2")


def test_wrong_unknown_and_disabled_accounts_same_error(client):
    wrong = login(client, password="wrong").json()
    unknown = login(client, email="unknown@example.test").json()
    with SessionLocal() as db:
        db.query(User).first().is_active = False
        db.commit()
    disabled = login(client).json()
    assert wrong == unknown == disabled == {"detail": "Incorrect email or password."}


def test_rate_limit_five_failures(client):
    for _ in range(5):
        assert login(client, password="wrong").status_code == 401
    response = login(client)
    assert response.status_code == 429
    assert int(response.headers["retry-after"]) > 0
    with SessionLocal() as db:
        for row in db.query(LoginAttempt):
            row.attempted_at = time.time() - 901
        db.commit()
    assert login(client).status_code == 200


def test_logout_revokes_cookie_and_replay(client):
    login(client)
    token = client.cookies.get(COOKIE)
    assert client.post("/auth/logout", headers=HEADERS).status_code == 200
    assert client.get("/auth/me").status_code == 401
    client.cookies.set(COOKIE, token)
    assert client.get("/metrics/summary").status_code == 401


def test_session_expires(client):
    login(client)
    with SessionLocal() as db:
        db.query(LoginSession).first().last_seen = time.time() - IDLE_SECONDS - 1
        db.commit()
    assert client.get("/auth/me").status_code == 401


def test_session_timer_resets_on_activity(client):
    """SCRUM-31: each authenticated request must push last_seen forward so a
    user who is clicking around never gets booted at the 30-minute mark."""
    login(client)
    near_expiry = time.time() - (IDLE_SECONDS - 60)
    with SessionLocal() as db:
        session = db.query(LoginSession).first()
        session.last_seen = near_expiry
        db.commit()
    assert client.get("/auth/me").status_code == 200
    with SessionLocal() as db:
        refreshed = db.query(LoginSession).first().last_seen
    # Fresh activity resets the clock from ~29 minutes ago to roughly now.
    assert refreshed > near_expiry + 60
    assert time.time() - refreshed < 5


def test_inactive_user_loses_existing_session(client):
    login(client)
    with SessionLocal() as db:
        db.query(User).first().is_active = False
        db.commit()
    assert client.get("/auth/me").status_code == 401


def test_relogin_rotates_token(client):
    login(client)
    previous = client.cookies.get(COOKIE)
    login(client)
    assert client.cookies.get(COOKIE) != previous
    client.cookies.set(COOKIE, previous)
    assert client.get("/auth/me").status_code == 401


def test_csrf_header_required(client):
    assert client.post("/auth/login", json={"email": EMAIL, "password": PASSWORD}).status_code == 403
    login(client)
    assert client.post("/auth/logout").status_code == 403
    assert client.get("/auth/me").status_code == 200


def test_auth_errors_have_security_headers(client):
    response = login(client, password="wrong")
    assert response.headers["Cache-Control"] == "no-store"
    assert response.headers["X-Frame-Options"] == "DENY"


def test_password_length_limit(client):
    assert login(client, password="x" * 129).status_code == 422


NEW_EMAIL = "second@example.test"
NEW_PASSWORD = "second-account-password-28"


def register(client, email=NEW_EMAIL, password=NEW_PASSWORD):
    return client.post("/auth/register", json={"email": email, "password": password}, headers=HEADERS)


def test_register_requires_csrf_header(client):
    response = client.post("/auth/register", json={"email": NEW_EMAIL, "password": NEW_PASSWORD})
    assert response.status_code == 403


def test_register_creates_account_with_argon2_hash_and_signs_in(client):
    response = register(client, email=" SECOND@EXAMPLE.TEST ")
    assert response.status_code == 200
    assert response.json()["email"] == NEW_EMAIL
    assert "password" not in str(response.json())
    cookie = response.headers["set-cookie"]
    assert "HttpOnly" in cookie and "SameSite=strict" in cookie
    # Auto-sign-in: the dashboard works immediately with the registration cookie.
    assert client.get("/auth/me").status_code == 200
    assert client.get("/metrics/summary").status_code == 200
    with SessionLocal() as db:
        created = db.query(User).filter(User.email == NEW_EMAIL).first()
        assert created is not None
        assert created.password_hash.startswith("$argon2")


def test_register_rejects_duplicate_email(client):
    assert register(client).status_code == 200
    client.cookies.clear()
    assert register(client).status_code == 409


def test_register_rejects_short_password(client):
    assert register(client, password="short").status_code == 422


def test_register_rejects_bad_email(client):
    assert register(client, email="no-at-sign").status_code == 422


def test_register_is_rate_limited(client):
    for i in range(3):
        assert register(client, email=f"rl-{i}@example.test").status_code == 200
        client.cookies.clear()
    response = register(client, email="rl-overflow@example.test")
    assert response.status_code == 429
    assert int(response.headers["retry-after"]) > 0
