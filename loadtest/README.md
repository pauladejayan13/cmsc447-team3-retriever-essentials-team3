# Load test — dashboard performance NFR

Exercises the SRS performance requirement: *"the Overview dashboard loads
in under 2 s with a year of data (~50,000 interactions)."* Locust ramps
50 simulated users at 10/s, runs for 2 minutes, and records per-endpoint
percentiles. **Read-only** traffic only — no uploads, exports are rare.

The whole thing runs against the **throwaway local docker stack** in
`docker-compose.e2e.yml`; it can never touch the shared Neon database.
The script refuses to start if `DATABASE_URL` in `.env` points at a
non-local host.

## Run

```powershell
pwsh scripts/loadtest.ps1        # default: 50 users, 10/s ramp, 2m, 50k rows
pwsh scripts/loadtest.ps1 -Users 100 -RunTime 5m -Rows 100000
```

The script:
1. Refuses if `.env`'s `DATABASE_URL` is non-local.
2. Brings up the e2e stack (`docker-compose.yml` + `docker-compose.e2e.yml`).
3. Waits for `/health`.
4. Seeds the local `bnid_e2e` database with the requested row count
   (`python -m app.seed --rows=N`).
5. Runs Locust headless with `--csv results` dumping stats.
6. Tears down with `down -v` (destroys the throwaway volume).

Install Locust once:
```bash
python -m pip install -r loadtest/requirements.txt
```

## Latest results — 2026-12-01, 50 users × 2 minutes, 50,681 interactions

| Endpoint                       | Reqs | Fail % | p50 (ms) | p95 (ms) | p99 (ms) | NFR ≤ 2 s? |
|-------------------------------|-----:|-------:|---------:|---------:|---------:|:-----------|
| `/metrics/summary`             |  140 |  0.00 % |    5,400 |   11,000 |   12,000 | ❌ fail   |
| `/metrics/summary?filter`      |   85 |  0.00 % |    4,400 |   13,000 |   15,000 | ❌ fail   |
| `/metrics/trend`               |  150 |  0.00 % |    8,000 |   15,000 |   19,000 | ❌ fail   |
| `/metrics/trend?dept`          |   82 |  0.00 % |    5,400 |   12,000 |   17,000 | ❌ fail   |
| `/metrics/by-department`       |  108 |  0.00 % |    4,300 |   11,000 |   14,000 | ❌ fail   |
| `/metrics/by-office-program`   |  115 |  0.00 % |    4,700 |   11,000 |   13,000 | ❌ fail   |
| `/export`                      |   26 |  0.00 % |    3,900 |   10,000 |   10,000 | n/a (rare) |
| `/departments`                 |   50 |  0.00 % |    2,000 |    4,400 |    9,100 | n/a |
| `/auth/login`                  |   50 |  0.00 % |    9,900 |   38,000 |   45,000 | n/a (once) |
| **Aggregate**                  |  806 |  0.00 % |    5,400 |   14,000 |   26,000 | ❌ fail   |

**Zero errors**, but every Overview-tile endpoint misses the 2 s NFR by
5–8×.

## Recommended fixes (not applied; measured first)

1. **`/metrics/trend` pulls every row then buckets in Python** — this is the
   slowest endpoint and the one that dominates the Overview page load.
   Push the monthly grouping into SQL with
   `func.date_trunc('month', Interaction.occurred_on)` on Postgres (SQLite
   tests can use `strftime`). Expected: 50k-row scan → one aggregated
   result set of ~12 rows.
2. **`/metrics/summary` calls `metric_provenance` five times** — each
   call does its own `GROUP BY department.id` join against `uploads`.
   The Overview page's provenance feature on four of the five KPIs
   reuses the same base query; compute once per request and memoise.
   Expected: 5× fewer round-trip aggregations.
3. **Composite index on `interactions (department_id, occurred_on)`** —
   every metrics route filters on either or both. Postgres can use a
   single range scan instead of a filter-then-sort. Tiny migration,
   large payoff; add via Alembic once that's in.
4. **Students-served count** uses `COUNT(DISTINCT student_hash)`. On
   50k rows with ~3,000 fake students that's cheap, but at 500k it'll
   bite — consider a materialised `department_student_hashes` table
   refreshed on upload if the data model grows.

None of this ships in this PR; it's a work list for a follow-up ticket.
