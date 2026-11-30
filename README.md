# Basic Needs Impact Dashboard

CMSC 447 · Fall 2026 · Team 1 · for UMBC Retriever Essentials / Dean of Students

Backend: **Python / FastAPI + SQLAlchemy** · Database: **PostgreSQL** (SQLite fallback for laptops) · Frontend: **React + TypeScript (Vite) + Recharts**

One command starts everything, the database is filled with fake data, and the
dashboard shows three screens: **Overview** (department-aware KPIs, trend,
comparison, programs table), **Uploads** (drop a CSV, map columns, preview,
validate) and **Populations** (per-group snapshot). Login is intentionally not
built yet — see `SECURITY.md`. Every file is commented so you can follow what
each line does.

## Option A — run with Docker (recommended)

You need Docker Desktop installed and running. Then, from this folder:

```bash
cp .env.example .env          # 1. create your local settings file  (Windows: copy .env.example .env)
docker compose up --build     # 2. start db + backend + frontend (first time takes ~2 min)
```

In a second terminal, load the fake data (one time):

```bash
docker compose exec backend python -m app.seed
```

Stop with `Ctrl+C`. Next time just `docker compose up` (no `--build` unless
`requirements.txt`, `package.json` or a Dockerfile changed).

## Option B — run without Docker

You need **Python 3.12+** and **Node 20+** installed. No PostgreSQL needed:
without a `DATABASE_URL` the backend uses a local SQLite file (`backend/dev.db`).

**Terminal 1 — backend**

```bash
cd backend
python -m venv .venv                       # 1. create a private Python environment
.venv\Scripts\activate                     #    Windows   (Mac/Linux: source .venv/bin/activate)
pip install -r requirements.txt            # 2. install packages
python -m app.seed                         # 3. load fake data (one time)
python -m uvicorn app.main:app --reload    # 4. start the API on port 8000
```

> Windows tip: if `python` opens the Microsoft Store or the wrong version, use `py` instead of `python`.

**Terminal 2 — frontend**

```bash
cd frontend
npm install                                # 1. install React, Vite, Recharts (one time)
npm run dev                                # 2. start the dev server on port 5173
```

Both options give you the same URLs:

| URL | What |
|---|---|
| http://localhost:5173 | the dashboard |
| http://localhost:8000/docs | interactive API docs — try every route in the browser |
| http://localhost:8000/health | should say `{"status":"ok"}` |

## Run the tests

```bash
# Docker
docker compose exec backend pytest
docker compose exec frontend npm run build

# Without Docker (inside the activated .venv / the frontend folder)
cd backend && pytest
cd frontend && npm run build
```

The same tests plus security scans (`pip-audit`, `bandit`, `npm audit`) run
automatically on every push via GitHub Actions (`.github/workflows/ci.yml`).

## Where things are

```
backend/
  app/config.py       settings read from environment variables (.env)
  app/database.py     connection + session handling
  app/models.py       tables: Department → Program → Interaction  (+ student-ID hashing)
  app/seed.py         fake-data generator (python -m app.seed)
  app/main.py         the API routes + security headers
  tests/test_api.py   tests (pytest) — API behaviour and security rules
frontend/
  src/api.ts          every call to the back end + the TypeScript types
  src/App.tsx         shell: sidebar + which page is showing
  src/ui.tsx          shared pieces: KPI block, page header, icons
  src/pages/          Overview.tsx · Uploads.tsx · Populations.tsx
  src/styles.css      UMBC black/gold design system
docker-compose.yml    starts all three containers
SECURITY.md           privacy & security principles and where each lives in the code
```

## How to extend a feature (example: department roles, SCRUM-236)

1. `git checkout -b SCRUM-236-department-roles`
2. Back end: add a `User` model in `models.py`, a new file `app/routers/auth.py` with the
   routes, and `app.include_router(...)` in `main.py`. Add a test in `tests/`.
3. Front end: add a function in `api.ts`, then a page in `src/pages/` and a nav item in `App.tsx`.
4. `pytest` and `npm run build` must pass. Open a PR; one teammate reviews.

## Security & privacy (short version — full table in `SECURITY.md`)

This system will hold FERPA-covered data about students, so these rules are
built into the code and checked by tests, not left to good intentions.

- **No names, no raw campus IDs.** Only what a chart needs is stored. Campus IDs are
  replaced by an HMAC-SHA256 fingerprint using a secret key from `.env`
  (`models.hash_student_id`); the raw ID never reaches the database.
- **Aggregate only.** Any count of fewer than 5 students is returned as `"<5"`
  (`main.suppress`). Every new metric route must use it.
- **Security headers on every response** (`X-Frame-Options: DENY`, `nosniff`,
  Content-Security-Policy, `Cache-Control: no-store`, …) via a middleware in `main.py`.
- **All input validated.** Dates must be dates, ids must be ≥ 1, `end` ≥ `start`;
  bad input gets a `422`, never a crash. Queries use SQLAlchemy bound parameters,
  so SQL injection is not possible.
- **Fail closed.** With `APP_ENV=production` the app refuses to start on the default
  hash secret, and the `/docs` page is switched off.
- **Least privilege.** CORS lists exact origins and only GET/POST; the backend
  container runs as a non-root user; Postgres listens on localhost only.
- **Secrets stay out of git.** `.env` is ignored, `.env.example` documents what's
  needed, and CI fails if a `.env` is ever committed.
- **Dependencies stay patched.** `pip-audit`, `bandit` and `npm audit` run on every
  push; a known CVE fails the build.
- **Not built yet (tracked in JIRA):** department roles (SCRUM-236), upload
  validation on the server (SCRUM-33), audit log, HTTPS. Until login exists every
  route is public — it only ever serves aggregate numbers, but it is not ready for
  real use.

Never commit `.env` or any real export from a department.

## SCRUM-28 login

See [SCRUM-28-SETUP.md](SCRUM-28-SETUP.md) for account creation, Windows setup, tests, and the scope of authentication. Existing metrics now require a session; `/health` remains public.
