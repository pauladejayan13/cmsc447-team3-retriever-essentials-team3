# Basic Needs Impact Dashboard — walking skeleton

Backend: **Python / FastAPI + SQLAlchemy** · Database: **PostgreSQL** · Frontend: **React + TypeScript (Vite) + Recharts**

This is the SCRUM-23 / SCRUM-24 skeleton: one command starts everything, the
database is filled with fake data, and one dashboard page shows KPI tiles,
a monthly trend, and a per-department bar chart. Every file is commented so
you can follow what each line does.

## Run it

You need Docker Desktop installed and running. Then, from this folder:

```bash
cp .env.example .env          # 1. create your local settings file  (Windows: copy .env.example .env)
docker compose up --build     # 2. start db + backend + frontend (first time takes ~2 min)
```

In a second terminal, load the fake data (one time):

```bash
docker compose exec backend python -m app.seed
```

Then open:

| URL | What |
|---|---|
| http://localhost:5173 | the dashboard |
| http://localhost:8000/docs | interactive API docs — try every route in the browser |
| http://localhost:8000/health | should say `{"status":"ok"}` |

Stop with `Ctrl+C`; `docker compose down` removes the containers (data stays in the volume).

## Run the tests

```bash
docker compose exec backend pytest          # or: cd backend && pytest  (uses a temp SQLite file)
docker compose exec frontend npm run lint   # TypeScript type-check
```

## Where things are

```
backend/
  app/config.py     settings read from environment variables
  app/database.py   connection + session handling
  app/models.py     tables: Department → Program → Interaction  (+ student-ID hashing)
  app/seed.py       fake-data generator (python -m app.seed)
  app/main.py       the API routes
  tests/test_api.py first tests (pytest)
frontend/
  src/api.ts        every call to the back end + the TypeScript types
  src/App.tsx       the dashboard page
  src/styles.css    minimal UMBC black/gold styling
docker-compose.yml  starts all three containers
```

## How to add a feature (example: Login, SCRUM-28)

1. `git checkout -b SCRUM-28-login`
2. Back end: add a `User` model in `models.py`, a new file `app/routers/auth.py` with the
   routes, and `app.include_router(...)` in `main.py`. Add a test in `tests/`.
3. Front end: add a function in `api.ts`, then a component in `src/`.
4. `pytest` and `npm run lint` must pass. Open a PR; one teammate reviews.

## Rules baked into the code

- Student IDs are hashed with a secret salt before they are stored (`models.hash_student_id`). The raw ID never reaches the database.
- Any count of fewer than 5 students is returned as `"<5"` (`main.suppress`). Every new metric route must use it.
- Never commit `.env` or any real export from a department.
