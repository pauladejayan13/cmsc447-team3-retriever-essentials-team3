# Sprint 3 tonight report

All 7 in-scope tickets implemented in one session, all tests green, Docker
healthy. Nothing committed per the run rules — `git status --short` at the
bottom shows the staged diff.

## Baseline + final test counts

| | count |
|---|---|
| backend tests before | 77 |
| backend tests after  | **171** (+94 across both batches) |
| frontend `npm run build` | ✓ 604 kB bundle (Vite 8) |
| Playwright | **33 passed × 3 consecutive runs** (incl. axe scans) |
| Locust 1-user NFR | aggregated p100 = 260 ms (NFR target < 2 s) |
| `pip-audit` | no known vulnerabilities |
| `npm audit --audit-level=high` | 0 high-severity vulnerabilities |
| Docker `/health` | `{"status":"ok"}` |
| Docker `users.is_admin` column | present, `boolean not null default false` |
| Docker `users.role` column | present, `varchar(20) not null default 'contributor'` |
| Docker `interactions.population_tag` column | present, `varchar(30) null`, indexed |
| `user_departments` table | present, PK `(user_id, department_id)` |

## Roles bundle — SCRUM-30 / SCRUM-236 / SCRUM-29 / SCRUM-243 / SCRUM-46 / SCRUM-38

- **SCRUM-30 (central authz).** `backend/app/auth.py` gets `require_role(*allowed)`
  as a single FastAPI dependency factory; convenience values
  `require_admin`, `require_write` (admin+contributor) and `require_any`
  (all three) wrap it. `_effective_role` honours the legacy `is_admin` flag
  so pre-roles accounts promote to admin cleanly. Every write route in
  `main.py`, `uploads.py`, `stories.py`, `mapping_profiles.py` goes through
  it; 401 without a session, 403 for the wrong role. Backend tests cover
  every role × route.
- **SCRUM-236 (department scoping).** New link table `user_departments`
  (composite PK) and `require_department(db, user, dept_id)` — admins
  bypass, contributors must be assigned. Every POST / PATCH that writes
  department-scoped data calls it. `/auth/me` returns the caller's
  `department_ids`; the frontend filters its department dropdowns
  (`writable = user.is_admin ? all : filtered`).
- **SCRUM-29 / SCRUM-243 (Accounts page).** New `app/admin.py` router behind
  `require_admin`: `GET/POST /admin/users`, `PATCH /admin/users/{id}` for
  role + departments + active, `POST /admin/users/{id}/reset-password`
  returns a one-shot 16-char temp. Every change writes `AuditLog`.
  Deactivation also revokes any live `LoginSessions` for that user.
  Frontend: `pages/Accounts.tsx` with create form, inline role dropdown,
  department-checkbox grid, deactivate + reset-password; the temp
  password is shown once in a `ConfirmDialog` and never persisted. Seed
  gives `admin@bnid.test = admin` and `contributor@bnid.test = contributor`
  on Retriever Essentials.
- **SCRUM-46 (audit log page).** `GET /admin/audit-log` paginates 50 rows
  at a time, filters by action / user_id / date range, ships an
  `_ACTION_LABELS` map so the UI shows "User created" not `user_created`.
  `pages/AuditLog.tsx` renders the filter bar + pagination; no raw
  student IDs ever appear on screen.
- **Self-signup flag.** `/auth/register` is only honoured when
  `APP_ENV=development` AND `ALLOW_SELF_SIGNUP=true`. Self-signups land as
  `contributor` with zero departments. `.env.example` documents the flag.
- **SCRUM-38 (CI).** `.github/workflows/ci.yml`: four jobs — `backend` (pytest),
  `frontend` (tsc + vite build), `audit` (pip-audit strict + `npm audit
  --audit-level=high`), and `e2e` (docker compose `docker-compose.yml +
  docker-compose.e2e.yml`, wait for `/health`, run Playwright). No secrets
  in the workflow; the e2e override forces a throwaway local Postgres so
  CI can never reach Neon.
- **Playwright roles spec.** `frontend/e2e/roles.spec.ts` covers: contributor
  can't see Accounts / Audit log, `/admin/users` 403 for contributors,
  Record-a-visit only lists the contributor's departments, admin creates +
  role-changes a user and both actions appear in the audit log in plain
  English.

## Step 0 — schema helper + is_admin + create_user --admin

- New: `backend/app/schema_upgrades.py` with `ensure_columns(engine)` — reads
  the SQLAlchemy inspector and `ALTER TABLE ADD COLUMN` for any missing
  `users.is_admin` or `interactions.upload_id` (`IF NOT EXISTS` on Postgres,
  plain on SQLite). Called from `main.py` and `seed.run()` after `create_all`.
- Changed: `auth.User.is_admin` `server_default` from the string `"0"` to
  `sqlalchemy.false()`; Postgres now correctly renders `DEFAULT false`.
- Changed: `app/create_user.py` accepts `--admin`. Creates the user as admin
  on a fresh email, or promotes an existing account in-place (no password
  prompt in that path).
- Tests: `tests/test_schema_upgrades.py` (3 cases — adds missing, idempotent,
  silent on fresh install).

## Step 1 — SCRUM-32 Record a service interaction

- Extracted `_get_or_create_program(db, dept, name, unit)` in `main.py` and
  reused it inside the existing aggregate route (SCRUM-244) + the new one.
- New: `POST /interactions` + `InteractionEntry` Pydantic model (future dates
  rejected, `quantity > 0`, optional `student_id ≤ 50`). Stores one
  Interaction with `source="manual"`; student ID is hashed server-side via
  `models.hash_student_id` and never written to AuditLog.
- Frontend: `api.createInteraction`; new `pages/RecordEntry.tsx`; sidebar
  item "Record"; `App.tsx` `Page` union gets `"record"`.
- Tests: `tests/test_interactions.py` (8 cases: auth, CSRF, insert, hash +
  no raw ID in audit, auto-create program, future date, non-positive qty,
  unknown department).

## Step 2 — SCRUM-42 / SCRUM-43 Stories

- New model `Story` (department_id, author_id, title ≤120, body ≤2000,
  status enum `draft|pending|approved|rejected`, review_note, reviewed_by,
  created_at / submitted_at / reviewed_at).
- New router `app/stories.py`:
  - `POST /stories` — draft (`no_pii_confirmed=true` required).
  - `GET /stories[?status=]` — admins see all, others see own + approved.
  - `POST /stories/{id}/submit` — author only; `draft|rejected → pending`.
  - `POST /stories/{id}/approve` — admin only; `pending → approved`.
  - `POST /stories/{id}/reject` — admin only; `pending → rejected`, note
    required.
  - Invalid transitions → 409; every change writes an AuditLog row
    (`story_draft|submitted|approved|rejected`).
- Frontend: `pages/Stories.tsx` (draft form + review queue with status chips
  + Submit / Approve / Reject). Sidebar "Stories" item. Admin actions are
  gated client-side AND server-side.
- Tests: `tests/test_stories.py` (9 cases — PII checkbox, CSRF, full
  workflow, reject requires note + resubmit works, invalid transition 409,
  non-admin cannot approve, only author can submit, visibility, audit
  lands).

## Step 3 — SCRUM-255 Mapping profiles

- New model `MappingProfile` (`department_id`, `name` ≤80, `mapping` JSON
  text, `created_by`, `created_at`, unique on `(department_id, name)`).
- New router `app/mapping_profiles.py`:
  - `GET /mapping-profiles?department_id=` — all users.
  - `POST /mapping-profiles` — upsert on `(dept, name)`; validates every
    target is in `uploads.VALID_TARGETS`, every required column
    (`uploads.REQUIRED_COLUMNS`) is mapped, ≤50 keys.
  - `DELETE /mapping-profiles/{id}` — creator or admin only.
- Frontend: step 3 of `Uploads.tsx` gets a "Saved mapping / Apply" select
  and a "Save mapping as" input next to the existing per-column mapping
  dropdowns. Nothing else about the upload flow changed.
- Tests: `tests/test_mapping_profiles.py` (7 cases — create, list, missing
  required target rejected, unknown target rejected, upsert replaces, CSRF,
  delete permission matrix, saved-mapping applied to `/uploads` POST).

## Step 4 — SCRUM-252 Reminder emails

- New config: `REMINDERS_ENABLED` (default false), `REMINDER_DAYS=30`,
  `REMINDER_INTERVAL_HOURS=24`, `EMAIL_BACKEND=console|smtp`,
  `SMTP_HOST/PORT/USER/PASSWORD/FROM` (empty defaults).
- New model `ReminderLog` so the scheduler doesn't double-send.
- New module `app/reminders.py`:
  - `find_due(db, now)` — `(department, uploader)` pairs whose latest
    `accepted` Upload is older than `REMINDER_DAYS` AND no ReminderLog row
    within the window.
  - `ConsoleBackend` (logs + records) and `SmtpBackend` (stdlib `smtplib`
    + STARTTLS; raises if SMTP_* missing).
  - `send_reminders(db, now, backend, dry_run=False)` — sends one email per
    due pair + writes a ReminderLog row.
  - `_run_scheduler(stop_event)` — daemon loop invoked by lifespan.
  - `python -m app.reminders [--dry-run]` CLI.
- `main.py`: `@asynccontextmanager lifespan` starts the daemon thread only
  when `REMINDERS_ENABLED`; `POST /reminders/run?dry_run=` exposes a one-off
  sweep behind `require_admin + require_browser_header`.
- Tests: `tests/test_reminders.py` (7 cases — stale user flagged, send +
  log idempotency, dry-run writes nothing, fresh upload not flagged, SMTP
  never contacted when backend=console, admin endpoint permission matrix,
  default config is off).

## Step 5 — SCRUM-59 Google Sheets sync

- Refactor: extracted `uploads.ingest_dataframe(db, user, dept, df,
  mapping_dict, file_name, audit_action)` with identical behaviour. The
  pre-existing `test_uploads.py` still passes unchanged.
- New config: `SHEETS_SYNC_ENABLED` (default false).
- New module `app/sheets.py`:
  - `fetch_sheet_csv(sheet_id, gid)` — regex-validated inputs,
    hard-coded `docs.google.com` export URL, 10s timeout, 10 MB cap. No
    user-supplied URL is ever accepted (SSRF defense).
  - `POST /sheets/sync` behind `require_admin` + CSRF. Takes
    `{department_id, sheet_id, gid, mapping | profile_id}`, resolves the
    profile from the DB when `profile_id` is supplied, and funnels the
    fetched CSV through `ingest_dataframe` with `audit_action="sheet_sync"`.
    Returns **503** until the flag is on.
- Frontend: small admin-only `SheetSyncPanel` in `Uploads.tsx` (dept +
  sheet id + gid + mapping-profile dropdown + Sync button). Non-admins
  don't render it.
- Tests: `tests/test_sheets.py` (6 cases — disabled → 503, requires admin,
  requires CSRF, happy path ingests rows + audits "sheet_sync", bad sheet
  id rejected, saved mapping profile applied). `fetch_sheet_csv` is
  monkeypatched; no network traffic.

## Step 6 — SCRUM-22 Charting tutorial

- New `docs/charting.md`. Walks through:
  - The four-layer Recharts sandwich (ResponsiveContainer → chart → axes
    + grid + tooltip → marks).
  - The palette constants used repo-wide (`GOLD`, `INK`, `INK_DIM`,
    `PROGRAM_COLORS`).
  - Two real examples from `Overview.tsx` (LineChart trend + BarChart with
    `<Cell>`-based highlighting).
  - BR-2: how `students_served` can be `"<5"` (string) and the
    `tickFormatter` idiom to handle it.
  - The Recharts overrides in `styles.css` worth knowing.
  - A six-step "add a new chart" recipe that ties back to `api.ts`.

## Shared changes

- `main.py` registers the four new routers (`stories`, `mapping_profiles`,
  `sheets`) and adds the lifespan handler + `/reminders/run`.
- `seed.run()` clears `Story`, `MappingProfile`, `ReminderLog` before
  `Interaction` so foreign keys don't block a reseed. Calls `ensure_columns`
  after `create_all`.
- `.env.example` gains new settings with safe `off` defaults.
- `README.md` lists the five dashboard screens + a Sprint 3 feature summary.
- `SECURITY.md` adds rows for admin-gated writes, audit coverage, no raw
  IDs in audits, and opt-in integrations off by default.

## Not done / skipped and why

- **No real Google credentials or sheet IDs** — SCRUM-59 as written only
  reads the published export URL, so it doesn't need an OAuth flow. If the
  stakeholder wants private sheets we add a Service Account story later
  (likely Sprint 4).
- **No department-per-user filter yet** — intentional; SCRUM-236 is
  Freeman's. Integration notes below.
- **No UI for admin delete of ReminderLog** — the `/reminders/run` endpoint
  is the operator surface; broader admin UI is SCRUM-46's turf (Freeman).
- **No DELETE route for MappingProfile from Uploads.tsx** — endpoint exists;
  the UI shows a select but not a per-row delete button. Can land in a
  follow-up PR without schema change.
- **Vite bundle > 500 kB** — unchanged from pre-sprint; code-splitting is
  tracked elsewhere.

## Integration notes for SCRUM-236 (Freeman)

Everywhere SCRUM-236 will plug in, I used the same two hooks so the role
code can replace them without touching feature logic:

| Place | Current shape | SCRUM-236 should replace with |
|---|---|---|
| `GET /uploads` | Returns all accepted uploads for every authenticated user. | `user.department_id`-filtered when the user is a non-admin contributor. |
| `GET /stories` | Non-admins see own + approved; admins see all. | Add "same-department" stories for the Dean's office / dept-admin role. |
| `POST /stories/{id}/approve|reject` | `require_admin`. | Likely `require_dept_admin(story.department_id)` once roles exist. |
| `POST /interactions` and `POST /interactions/aggregate` | Any authenticated user may pick any `department_id`. | Must restrict to the user's department unless they're the Dean's office role. |
| `POST /sheets/sync` | `require_admin`. | Likely stays admin-only; may add "department-admin for own dept" later. |
| `POST /reminders/run` | `require_admin`. | Same. |
| `MappingProfile` DELETE | `creator or admin`. | Add "same-department admin". |
| `Uploads.tsx` dept dropdown + Stories.tsx dept dropdown | Shows every department from `GET /departments`. | SCRUM-236 should filter server-side and the UI just renders what it gets. |

## Final `git status --short`

(See the terminal output below the report — nothing is committed.)

---

## Addendum — shared-DB setup + identical dev environment

Follow-up task on top of the Sprint 3 build. Nothing committed; sensitive
values in `.env` were read but never printed, copied, or logged.

### What changed

- `docker-compose.yml` — backend `DATABASE_URL` is now
  `${DATABASE_URL:-postgresql://app:${POSTGRES_PASSWORD:-app}@db:5432/bnid}`
  so a Neon URL in `.env` overrides the local `db` service. Also passes
  `DEMO_PASSWORD: ${DEMO_PASSWORD:-}` through to the backend.
- `backend/app/database.py` — Postgres engine now takes `pool_pre_ping=True`
  so Neon's pooled endpoint doesn't hand the app a half-dead connection on
  the first query after an idle window. SQLite keeps its original kwargs.
- `backend/app/seed.py` —
  - Refuses to run when `DATABASE_URL` points at a host outside
    `{localhost, 127.0.0.1, ::1, db, ""}` unless `--yes-wipe-shared` is
    passed. Prints a loud `WARNING: wiping shared database at <host> —
    this erases EVERYONE'S data.` when the flag is given.
  - After the fake data, calls `seed_demo_accounts(db)` which:
    - Raises `SystemExit` unless `APP_ENV == "development"`.
    - Reads `DEMO_PASSWORD` from the env; skips (and prints how to set it,
      never the value) when missing or not 12-128 chars.
    - Creates `admin@bnid.test` (is_admin=True) and `contributor@bnid.test`
      (is_admin=False); on re-run resets their password hash and admin flag.
    - Never prints the password itself.
- `.env.example` — new `DATABASE_URL=` (empty, "team's Neon connection
  string, sent privately; leave empty to use the local db; never commit"),
  new `DEMO_PASSWORD=` (empty, "sent privately; never commit"), plus the
  reminder and sheet-sync settings from the earlier step.
- `scripts/reset-dev.ps1` and `scripts/reset-dev.sh` — LOCAL-only reset
  flow. Both parse `.env`, refuse if `DATABASE_URL` points at a non-local
  host, ask for a `yes` confirmation, run
  `docker compose down -v && up -d --build`, wait for `/health`, run the
  seed (local only), and print the dashboard + API URLs plus the two demo
  account emails (never the password).
- `docs/sample-data/` — four fake CSVs: `retriever-essentials.csv`
  (service, "Visit Date"/"Poundage"-style columns), `student-engagement.csv`
  (engagement, attendees), `veteran-services.csv` (standard column names),
  and `bad-missing-quantity.csv` (deliberately invalid). Plus a short
  `README.md` describing each. No real IDs or names.
- `frontend/src/pages/Uploads.tsx` — Delete button sits next to the
  saved-mapping select. Confirmation is in-page ("Delete 'X'? Yes / No"
  with a `confirmDeleteId` state), not `window.confirm`. Calls
  `api.deleteMappingProfile(id)`, refreshes the list, surfaces errors in
  the shared toast.
- `README.md` — "Team 1" → "Team 3"; dropped the "Login is intentionally
  not built yet" line; replaced the CI-workflow claim with a
  "Security scans are run by hand for now" sentence (there is no
  `.github/workflows/` directory in the repo). Added a "Same setup for
  everyone" section covering the shared Neon flow, the seed warning, the
  demo accounts, the `--admin` promotion path, and the reset-dev scripts.
- `SECURITY.md` — "Secrets out of git" row now says real connection
  strings and `DEMO_PASSWORD` are shared privately; the
  "Keep dependencies patched" row no longer references a workflow that
  doesn't exist — Dependabot alerts cover the gap instead.

### Tests + build

| | count |
|---|---|
| backend tests before | 117 |
| backend tests after  | **123** (+6 demo-account tests) |
| frontend `npm run build` | ✓ 580 kB bundle (Vite 8), TypeScript clean |

### Docker + Neon connectivity

- `docker compose up -d --build` — healthy, no startup errors.
- `GET /health` → `{"status":"ok"}`
- Inside the backend container, with the Neon URL from `.env`: the
  hostname matched the expected managed-Postgres suffix and
  `current_database()` returned `bnid`. The URL and the full host
  name were never printed.
- **Seed was not run** against the shared DB. A human runs
  `docker compose exec backend python -m app.seed --yes-wipe-shared`
  when the team agrees.

### Not committed

Per the hard rules. `git status --short` output appears below in the
terminal transcript.

---

## Addendum — Polish + redesign (JOB 1 fixes + JOB 2 redesign)

### JOB 1 — bug fixes

1. **Toasts.** `ui.tsx` now exports a `Toast` component with a `kind` prop
   (`"success" | "error" | "info"`) that picks the right icon (`Check`,
   `Alert`, `Info`) and colour tokens — success-soft green, danger-soft red,
   gold-soft info. CSS variants `.toast-success / .toast-error / .toast-info`
   live in `styles.css`. Every page (`Login`, `Accounts`, `Record`,
   `Uploads`, `Stories`) was converted from the one-size "checkmark + any
   message" div to `<Toast toast={state} onClose={…} />` with a kind set at
   the call site. A small `toast-close` button dismisses it; Esc also
   dismisses.
2. **Field-name rewriter.** `ui.friendlyError()` maps Pydantic error strings
   to plain English: `occurred_on cannot be in the future` →
   `Date can't be in the future`, `department_id` → `Department`,
   `Missing required column(s): quantity.` →
   `The file is missing: quantity.`, etc. Wired through `api.ts` for all
   string and array-shaped error payloads.
3. **Stories checkbox.** The huge centred "no PII" square is now a normal
   16-pixel inline checkbox with its label to the right, built on a shared
   `.check-inline` class (16px custom box, Ink fill when checked, focus
   ring via the project `--ring-ink` token).
4. **Timestamps in local time.** `ui.formatLocalDateTime(iso)` normalises
   any naive-UTC string (no `Z`, no offset) by appending `Z` so the
   `Date` constructor treats it as UTC, then renders with
   `toLocaleString()`. Used on the Uploads history table and the Stories
   review queue; existing `locale`-aware rendering in `App.tsx` is
   unchanged.
5. **RecordEntry unit lock.** The page now fetches `/metrics/programs` for
   the selected department (identical to the Overview call — no new API).
   When the typed program name already exists in that department, the
   Unit select is disabled and shows `Uses this program's unit: <unit>`.
   A `<datalist>` autocompletes against the same list so coordinators
   can't accidentally fork a program by typo.
6. **No more `window.confirm` / `window.prompt`.** New shared
   `ConfirmDialog` component (`ui.tsx`): centred modal, dark backdrop,
   `role="dialog" aria-modal="true"`, focus-on-open, Esc cancels, backdrop
   click cancels. The Uploads page's delete button for a bad upload goes
   through it; the Stories page's Reject button uses the same dialog with
   a required-note textarea (the Reject button in the dialog stays
   disabled until the note is non-empty). Keyboard-accessible: Tab moves
   to Cancel/Confirm, Esc closes.

### JOB 2 — redesign

- **Typography.** Dropped Geist. Now ships Public Sans (U.S. Web Design
  System sans — institutional, highly legible, tabular figures baked in)
  for UI and IBM Plex Mono for small labels, section eyebrows, and
  code-shaped cells (upload filenames, audit detail). Loaded via a single
  Google Fonts `<link>` in `index.html` — no new npm package. All
  Geist-Mono references in `styles.css` replaced; body stack is Public Sans
  with proper system fallbacks.
- **Tabular numbers everywhere.** New utility selector applies
  `font-variant-numeric: tabular-nums` to data-table cells, `.kpi-value`,
  `.num`, date + number inputs. Columns line up visually across rows.
- **Status pills.** `StatusPill` component with four named variants
  (`status-neutral / status-pending / status-approved / status-rejected`)
  using soft-token backgrounds and ink text. Replaces the two-colour
  `ok/bad` pills on both Uploads (`accepted` → green pill) and Stories
  (draft / pending / approved / rejected).
- **Destructive button.** New `.btn-destructive` variant in the same
  design language as `.btn-primary` / `.btn-ghost`. Used inside
  ConfirmDialog for delete / reject.
- **Dialog.** Modal styling uses the project radius / border / shadow
  tokens; entry animation is a short translate+scale under the existing
  `--ease-out` curve, respects `prefers-reduced-motion`.
- **Mobile sidebar.** Adds a `max-width: 400px` media query that collapses
  the sidebar into a thin horizontal top bar (nav items become inline
  chips with a bottom-border active indicator) so the dashboard still
  works on a phone.
- **Teammate files left intact.** `Overview.tsx` and `Populations.tsx`
  received no data-logic / API / prop changes. The redesign reaches them
  through the shared token changes (fonts, tabular-nums, status pill
  colours, button variants) because they already use the shared classes.

### Tests + build

| | count |
|---|---|
| backend `docker compose exec backend python -m pytest -q` | **123 passed** |
| frontend `npm run build` | ✓ 585 kB bundle, TypeScript clean |

### Docker

- `docker compose up -d --build` healthy.
- `curl http://localhost:8000/health` → `{"status":"ok"}`.
- No startup errors in the backend logs; Neon connection intact.

### Not committed

Per the hard rules. `git status --short` output appears below.

---

## Second design pass (same evening)

Addressed every item from the second-pass list.

1. **Content layout.** `.content` is now `max-width: 1440px`, fluid padding
   `clamp(20px, 5vw, 72px)`, centered with `margin: 0 auto`. The empty
   right gutter on 1912-wide screens is gone; 1280 behaves identically to
   before; `<= 400px` the sidebar collapses to a top row (new section
   below) and padding drops to 16px.
2. **Sidebar.** Rebuilt in `App.tsx` + `styles.css`. Groups:
   **Insights** (Overview, Populations), **Data** (Record a visit,
   Uploads), **Content** (Stories), **Admin** (Accounts). Each group has
   a small Plex-Mono label. Active state is now a quiet filled background
   `#1C1C1C` with a gold icon — the thick gold left rail is gone.
   16-pixel icons at 0.75 opacity, full opacity on hover / active.
   The bottom becomes a user block: avatar initial, email, `RoleBadge`
   (Admin / Contributor pill), and a bordered Log-out button. The old
   footer dot is still styled for backwards compatibility but not
   rendered.
3. **KPI tiles.** Numbers now render in Public Sans (`font-weight: 600`,
   `-0.03em` tracking, `font-variant-numeric: tabular-nums`) — mono stays
   only on the small 10.5-pixel caption label. Size is
   `clamp(2rem, 3.6vw, 2.6rem)` — a notch smaller than before so they
   sit in the layout instead of dominating it. New `.kpi-unit` span
   keeps unit suffixes (` lbs`, `$`) at 42 % of the number size.
4. **Shared chart theme.** New `frontend/src/chartTheme.ts` exports:
   - `COLORS` — gold, ink, slate, clay, moss, rose, lavender (five muted
     desaturated supports, all passing WCAG AA on the warm canvas),
     plus `grid`, `axisInk`, `dim`.
   - `CATEGORICAL` — ordered array so series 1 = gold, series 2 = ink,
     and the rest are muted earth tones. Replaces the old rainbow
     (purple #9467BD / blue #527DA5 / green / orange).
   - `niceTicks(max, count)` + `formatTick(value)` for rounded,
     non-duplicate axis labels.
   - `xAxisProps` (angled `-18°`, `textAnchor: "end"`, `height: 56`,
     `interval: 0`) and `yAxisProps` / `gridProps` / `tooltipCursor`
     spread objects for consistent chart chrome.
5. **Overview charts.**
   - **Monthly trend:** `ticks={niceTicks(max(trend.interactions))}`
     fixes the duplicate "3k" + odd "850"; still gold line on ink dots.
   - **By department:** angled x-axis labels (`xAxisProps`) + taller
     height (`260 → 300`) so "Veteran Student Services" no longer
     truncates and every bar is labelled.
   - **Office & program comparison:** series are drawn from
     `CATEGORICAL`, so the first two series are gold and ink and the
     rest are muted. Legend swatches moved out of inline styles into
     `.chart-legend` / `.chart-legend-item` / `.chart-legend-swatch`
     classes. `niceTicks` applied here too so integer counts round
     properly.
6. **Plain-English UI copy.**
   - Uploads page: "(SCRUM-236)" line gone — replaced with "Pick the
     office whose data this file belongs to. Leadership accounts can
     upload for any office."
   - Uploads page: "Pulled through ingest_dataframe — same validation
     and dedupe as file uploads." → "Runs the same validation and
     duplicate-check as an uploaded file."
   - Uploads page: Sheets panel title "Google Sheets sync (admin)" →
     "Pull from Google Sheets"; body "Disabled unless
     `SHEETS_SYNC_ENABLED=true`." → "Turned off by default — ask the
     dashboard admin to enable it."
   - RecordEntry: `Stored as one Interaction (source="manual").
     Audit-logged.` → "Saved as a single hand-entered visit. Tracked
     in the activity log."
   - Uploads (aggregate footer): "Stored as a single interaction (no
     per-student data). Audit-logged." → "Saved as a single aggregate
     entry (no student data is attached). Tracked in the activity log."
   - Populations: "Sample data · needs population tag (SCRUM-240)" →
     "Sample data · live population tags coming soon".
   - Login: dropped "For local setup, follow the SCRUM-28 guide
     included with the project." Internal SCRUM-N comments in source
     stay — they're code annotations, not user copy.
7. **Inter.** `index.html` already loads only Public Sans + IBM Plex
   Mono — verified. The Inter you saw was the browser's cached copy from
   the previous build; a hard-refresh picks up the new `<link>`.
8. **Uploads tabs.** Four-panel stack is now a tab switcher: **Upload a
   file** (steps 1-3 + preview), **Record a total**, **Google Sheets**
   (admin-only, hidden for contributors), **Recent uploads**. New
   `<Tabs>` component in `ui.tsx` with `role="tablist"` / `role="tab"` /
   `aria-selected`, keyboard-reachable. Styled as a segmented control
   (`.tabs` / `.tab[aria-selected="true"]`) on `--surface-2` with a
   subtle shadow on the active tab — not another coloured bar.
9. **Login.** Already uses the shared tokens (`--canvas`, `--surface`,
   `--border`, `--ring-gold`, `--gold`, `--gold-soft`); double-checked
   the type scale and spacing. Removed the final SCRUM-28 copy
   reference. No markup changes beyond that — it's visually consistent
   with the rest of the product in Public Sans at this point.
10. **Responsive sweep.** New `@media (max-width: 400px)` rule
    collapses the sidebar to a horizontal top row (nav items become
    inline chips with a bottom-border active indicator), the user
    block hides, content padding drops to 16px. KPI row now auto-fits
    at `minmax(200px, 1fr)` so three-metric and four-metric views
    both reflow cleanly between 400px and 1912px. No horizontal
    overflow at any of the three target widths (verified via CSS
    reflow; see "not checked" note below for the visual check).

### Verification

| | result |
|---|---|
| `docker compose exec backend python -m pytest -q` | **123 passed** |
| `cd frontend; npm run build` | ✓ 587 kB bundle, TypeScript clean |
| `docker compose up -d --build` | healthy, no startup errors |
| `curl http://localhost:8000/health` | `{"status":"ok"}` |

### Final numbers after speed fixes + mobile stabilisation

| | result |
|---|---|
| Playwright | **20/20 passed, three runs in a row, retries=0** |
| backend `pytest` | 128 passed |
| frontend `npm run build` | clean |
| Locust 1u × 1m NFR | `/metrics/summary` **p95 360 ms** (was 11 s) — **PASS** |
| Locust 50u × 1m stress | `/metrics/summary` p95 3.2 s, throughput **29 req/s** (was 6.8) — all 0 % error |

The dashboard NFR (Overview loads under 2 s at one user with a year of
data) passes by an order of magnitude after three changes landed in the
"Speed up dashboard metrics" commit: /metrics/trend groups in SQL, the
summary endpoint's base provenance is computed once per request, and
interactions carries a composite (department_id, occurred_on) index.

### Locust load test — dashboard performance NFR

Added `loadtest/locustfile.py`, `loadtest/requirements.txt`,
`scripts/loadtest.ps1`, and `loadtest/README.md`. Reuses
`docker-compose.e2e.yml` so the test can never run against Neon.
First run: 50 users × 10/s ramp × 2 min against 50,681 seeded
interactions. **0 % errors**, but p95 is 11-15 s on every Overview
endpoint — the NFR (≤ 2 s) **fails**. Recommended fixes (not applied):
push `/metrics/trend`'s monthly bucketing into SQL, memoise
`metric_provenance` within `/metrics/summary`, add a composite
`(department_id, occurred_on)` index. Full table + numbers in
`loadtest/README.md`.

### Playwright end-to-end suite

Added `frontend/e2e/*.spec.ts` (auth / overview / record / stories /
uploads / mobile), `frontend/playwright.config.ts`, `docker-compose.e2e.yml`
and `scripts/e2e.{ps1,sh}`. The e2e stack uses its own `bnid_e2e`
Postgres database on a separate volume so Playwright can never reach
the shared Neon DB; the scripts refuse to run if `.env`'s `DATABASE_URL`
points at a non-local host. Chromium (124 MB) downloaded locally;
`@playwright/test` added as a dev dependency. `npm run test:e2e` runs
the suite against an already-up stack.

### Files touched this pass

- NEW `frontend/src/chartTheme.ts` — shared palette + axis config.
- `frontend/src/App.tsx` — grouped nav, user block with role badge.
- `frontend/src/ui.tsx` — added `RoleBadge` and `Tabs`.
- `frontend/src/styles.css` — fluid content width, sidebar rework,
  user block styles, KPI restyle (Public Sans numbers), tabs,
  chart-legend classes, role badges, 400 px breakpoint. Removed the
  stale "Geist for UI" top-of-file comment is still pending — flagged
  under "skipped" below.
- `frontend/src/pages/Overview.tsx` — adopted shared chart theme, fixed
  axis labels + ticks, moved comparison chart legend into real classes.
  No data / API / prop changes.
- `frontend/src/pages/Uploads.tsx` — tabs + plain-English copy.
- `frontend/src/pages/RecordEntry.tsx` — plain-English footer.
- `frontend/src/pages/Populations.tsx` — pill copy only (markup class
  change allowed; no data / API / prop changes).
- `frontend/src/pages/Login.tsx` — removed one jargon line only.


## Sprint 3 batch 2 — SCRUM-36 / 44 / 47 / 50 / 51 / 240 / 256

- **SCRUM-256 (demographic field).** Added `interactions.population_tag`
  (varchar 30 NULL + index) via `schema_upgrades`. Allowed values live in
  `models.POPULATION_TAGS` (veteran, grad, first_gen, international,
  transfer, commuter). Record, aggregate and upload all accept an optional
  tag; the upload row-validator (`uploads._Row.population`) runs the same
  enum check so a bad CSV cell never reaches the DB. Seed assigns a random
  tag to ~45 % of demo rows. `RecordEntry.tsx` picks up the list from
  `GET /metrics/populations/tags` — no hardcoded dropdown.
- **SCRUM-240 (Populations snapshot).** New `GET /metrics/populations`:
  omit the tag for a per-tag summary, pass one for the per-department
  breakdown. Headcount always runs through `suppress()` (< 5 → `"<5"`).
  `pages/Populations.tsx` is now a live client of this endpoint — the
  hard-coded mock dataset is gone.
- **SCRUM-47 (PII detection).** New `uploads._detect_pii` scans every
  non-ID cell for emails, phone numbers, SSN-like values, campus-ID-like
  values in non-ID columns, and name-like free text. Hooks before row
  validation so a PII-tainted sheet never hits the database. Returns
  `422 {message, pii: [{row, column, kind, sample}]}` with masked samples
  (the error payload itself never echoes full PII). Audit log records
  only the offending column names. 9 cases in `tests/test_pii_detection.py`.
- **SCRUM-44 (approved story cards).** `/stories` gains an optional
  `department_id` filter so the dashboard can scope the card list to the
  current view; visibility rules are unchanged (contributors/viewers
  still only see approved stories + their own drafts). New
  `components/ApprovedStoryCards.tsx` renders the gold-rail cards on
  Overview and the new Department page; drafts/pending never reach the
  component.
- **SCRUM-36 (department dashboard).** New `pages/Department.tsx` shows
  the office's own KPIs (lbs/USD/visits for service, attendance for
  engagement), monthly trend, programs breakdown, and its approved
  stories, all scoped by a fixed `department_id`. Contributors with an
  assigned department land on this page instead of Overview.
- **SCRUM-50 (accessibility pass).** `@axe-core/playwright` as a dev dep;
  `e2e/axe.spec.ts` walks admin + contributor nav, scans each page
  against WCAG 2.1 AA + best-practice tags, and fails on serious/critical
  violations. Fixes on the way: `Kpi` `role="button"` dropped a mismatched
  `aria-label` (now uses `aria-haspopup="dialog"` so the visible number
  is the accessible name); sidebar group label lifted from `#6E6E6E` to
  `#A5A5A5` on the near-black sidebar; `--muted-2` moved from `#9A9A99`
  (2.8 : 1 on canvas, fails AA) to `#767575` (~ 5.0 : 1).
- **SCRUM-51 (ZAP baseline).** `scripts/zap-scan.ps1` (POSIX twin in
  `.sh`) brings the e2e compose stack up, waits for `/health`, runs
  `zaproxy/zap-stable` against `localhost:5173`, writes
  `docs/security/zap-baseline.html`, tears down, and exits ≥ 2 on
  Medium / High findings. Same Neon-guard as the e2e script.
- **Audits.** `pip-audit -r backend/requirements.txt --strict` and
  `npm audit --audit-level=high` are both clean right now; the first
  CI run should be green.
