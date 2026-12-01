# Basic Needs Impact Dashboard

CMSC 447 · Fall 2026 · Team 3 · for UMBC Retriever Essentials / Dean of Students

Backend: **Python / FastAPI + SQLAlchemy** · Database: **PostgreSQL** (SQLite fallback for laptops) · Frontend: **React + TypeScript (Vite) + Recharts**

One command starts everything, the database is filled with fake data, and the
dashboard shows five screens: **Overview** (department-aware KPIs, trend,
comparison, programs table), **Record** (type in a single visit), **Uploads**
(drop a CSV, map columns, preview, validate, optional Google Sheets sync for
admins), **Stories** (coordinators draft, admins approve) and **Populations**
(per-group snapshot). Login is live — see `SCRUM-28-SETUP.md`. Every file is
commented so you can follow what each line does.

## Same setup for everyone

The team shares one hosted **Neon** PostgreSQL database. Ask the Scrum Master
for the connection string (never posted in a public channel) and paste it
into your local `.env` as `DATABASE_URL=…`. Also paste the shared
`DEMO_PASSWORD` (same source). Both values are kept out of git.

- With `DATABASE_URL` set, `docker compose up` points the backend at Neon.
  Nobody runs their own schema — you join whatever's already there.
- With `DATABASE_URL` empty, the backend falls back to the local docker
  `db` container (PostgreSQL). Handy for offline / solo work.
- **Never run the seed on the shared DB unless the team agrees.** `python -m
  app.seed` refuses by default when `DATABASE_URL` points at a non-local
  host; you have to pass `--yes-wipe-shared` and the script warns you it
  erases everyone's data.
- When seeded in dev, two shared accounts are available: `admin@bnid.test`
  (admin) and `contributor@bnid.test`. Their password is `DEMO_PASSWORD`
  from your `.env`.
- To make yourself admin without touching anyone else's account:
  `docker compose exec backend python -m app.create_user --admin`
  (you'll be prompted for the email you already signed in with).

### Local fallback: `scripts/reset-dev.sh` / `.ps1`

Wipe the local docker DB and reseed with fake data in one shot. The script
refuses to run if `DATABASE_URL` is set to a remote host, so there's no way
to wipe Neon with it.

```bash
./scripts/reset-dev.sh           # macOS/Linux/WSL
pwsh scripts/reset-dev.ps1       # Windows PowerShell
```

Sprint 3 adds: single-entry interactions (SCRUM-32), student stories with
admin approval (SCRUM-42/43), reusable column-mapping profiles (SCRUM-255),
opt-in uploader reminder emails (SCRUM-252, off by default), opt-in Google
Sheets sync (SCRUM-59, off by default), and a Recharts tutorial in
`docs/charting.md` (SCRUM-22).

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

Security scans are run by hand for now: `pip-audit -r backend/requirements.txt`,
`bandit -r backend/app`, and `cd frontend && npm audit`. (A CI workflow is on
the backlog; there isn't a `.github/workflows/` directory yet.)

## End-to-end tests

Playwright drives the app through Chromium against a **throwaway local
docker stack** — it never touches the shared Neon database. The e2e stack
runs on a separate Postgres database (`bnid_e2e`), with its own volume
and a test-only `DEMO_PASSWORD`, and tears the whole thing down with
`down -v` when the run finishes.

```bash
./scripts/e2e.sh                 # macOS / Linux / WSL
pwsh scripts/e2e.ps1             # Windows
```

Both scripts refuse to run if `DATABASE_URL` in `.env` points at a
non-local host, so an e2e run can't ever reach Neon.

If you need to add a test, drop a `*.spec.ts` under `frontend/e2e/` and
run `cd frontend && npm run test:e2e` once the stack is already up.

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
- **Roles & department scoping (SCRUM-30/236):** every write route goes through
  one central `require_role(...)` dependency. `admin` (Dean's office) can touch
  anything; `contributor` can only upload / record / draft / map for the
  departments listed in their `user_departments` row; `viewer` (leadership)
  sees read-only aggregates only. 401 with no session, 403 with the wrong role.
- **Accounts & audit (SCRUM-29/243/46):** admin-only `/admin/users` page
  creates accounts, changes role or departments, deactivates / reactivates,
  and issues temp passwords. Every mutation writes an `AuditLog` row; the
  admin-only audit log page paginates and filters it in plain English, with
  no raw student IDs.
- **Not built yet (tracked in JIRA):** UMBC SSO, password recovery, HTTPS.

Never commit `.env` or any real export from a department.

## Roles (SCRUM-30 / SCRUM-236 / SCRUM-29 / SCRUM-243 / SCRUM-46)

Three roles, one central dependency (`auth.require_role`). The seed creates
one of each on a fresh dev DB:

| Role | Can read | Can write | Can administer |
|---|---|---|---|
| **admin**        | everything | everything in every department                | users, roles, uploads, stories, mapping, audit log |
| **contributor**  | aggregates | uploads / record / story drafts / mapping — *only* in departments they're assigned to via `user_departments` | — |
| **viewer**       | aggregates | — | — |

Self-signup is off in production and on in development (set
`ALLOW_SELF_SIGNUP=false` to disable even in dev). Self-signups land as
`contributor` with zero department assignments until an admin hands them one.
The Admin sidebar group is hidden entirely for non-admins and the matching
`/admin/*` routes return 403.

## SCRUM-28 login

See [SCRUM-28-SETUP.md](SCRUM-28-SETUP.md) for account creation, Windows setup, tests, and the scope of authentication. Existing metrics now require a session; `/health` remains public.
