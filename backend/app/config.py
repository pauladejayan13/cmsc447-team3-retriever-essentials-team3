"""
config.py — one place for every setting the app reads from the environment.

Why a separate file?  So no other file ever hard-codes a password, a port, or
a database address.  Docker (docker-compose.yml) and your local .env file both
set these as environment variables; this file just reads them.
"""

import os  # os.getenv reads environment variables set by Docker or your shell

# Where the database lives.
# Format:  postgresql://<user>:<password>@<host>:<port>/<database name>
# In Docker the host is "db" (the service name in docker-compose.yml).
# If the variable is missing we fall back to a local SQLite file so the app
# still runs on a laptop with nothing installed — handy for tests.
DATABASE_URL: str = os.getenv("DATABASE_URL", "sqlite:///./dev.db")

# "development" on laptops, "production" when the school runs it.  A few
# safety checks below only bite in production so local work stays easy.
APP_ENV: str = os.getenv("APP_ENV", "development")

# Secret used to hash student identifiers before they are stored (see models.py).
# NEVER commit the real value; docker-compose passes it in from .env.
STUDENT_ID_HASH_SALT: str = os.getenv("STUDENT_ID_HASH_SALT", "dev-only-change-me")

# Security principle: fail closed.  If someone deploys for real and forgets to
# set a secret, refuse to start instead of quietly running with a known value
# (which would let anyone who reads this repo un-hash student IDs).
if APP_ENV == "production" and (
    STUDENT_ID_HASH_SALT == "dev-only-change-me" or len(STUDENT_ID_HASH_SALT) < 32
):
    raise RuntimeError(
        "STUDENT_ID_HASH_SALT must be set to a random string of 32+ characters in production. "
        "Generate one with:  python -c \"import secrets; print(secrets.token_hex(32))\""
    )

# Any count shown to leadership that represents fewer than this many distinct
# students is hidden ("<5").  This is business rule BR-2 from the SRS.
SMALL_CELL_THRESHOLD: int = int(os.getenv("SMALL_CELL_THRESHOLD", "5"))

# Estimated dollar value of one pound of donated food.  Michael's PantrySoft
# dashboard uses the USDA figure (~13,000 lb -> ~$38,000, i.e. about $2.92/lb).
USD_PER_LB: float = float(os.getenv("USD_PER_LB", "2.92"))

# Which browser origins may call the API.  The Vite dev server runs on 5173.
# Principle of least privilege: list exact origins, never "*".
CORS_ORIGINS: list[str] = [o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",") if o.strip()]

# The interactive /docs page is great in development but is a map of the API
# for an attacker, so it is switched off in production.
ENABLE_DOCS: bool = APP_ENV != "production"

# SCRUM-29: self-signup from the login page. Allowed only in development AND
# when ALLOW_SELF_SIGNUP=true. In production we always refuse — admins create
# accounts via the admin UI. Default true in dev so local setup stays easy.
ALLOW_SELF_SIGNUP: bool = APP_ENV == "development" and os.getenv("ALLOW_SELF_SIGNUP", "true").lower() == "true"

# SCRUM-252: reminder emails to uploaders whose department has fallen quiet.
# Off by default; the daemon never starts unless REMINDERS_ENABLED=true.
REMINDERS_ENABLED: bool = os.getenv("REMINDERS_ENABLED", "false").lower() == "true"
REMINDER_DAYS: int = int(os.getenv("REMINDER_DAYS", "30"))
REMINDER_INTERVAL_HOURS: int = int(os.getenv("REMINDER_INTERVAL_HOURS", "24"))
EMAIL_BACKEND: str = os.getenv("EMAIL_BACKEND", "console")   # "console" | "smtp"
SMTP_HOST: str = os.getenv("SMTP_HOST", "")
SMTP_PORT: int = int(os.getenv("SMTP_PORT", "0") or "0")
SMTP_USER: str = os.getenv("SMTP_USER", "")
SMTP_PASSWORD: str = os.getenv("SMTP_PASSWORD", "")
SMTP_FROM: str = os.getenv("SMTP_FROM", "")

# SCRUM-59: Google Sheets sync, behind a config flag so no production environment
# wires it on by default. The route still exists; it returns 503 until enabled.
SHEETS_SYNC_ENABLED: bool = os.getenv("SHEETS_SYNC_ENABLED", "false").lower() == "true"
