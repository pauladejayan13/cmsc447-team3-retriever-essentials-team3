# Security & Privacy — Basic Needs Impact Dashboard

This system will hold data about UMBC students who use basic-needs services.
That is FERPA-covered information, so security is a requirement, not a feature.
This page lists the principles we follow and where each one lives in the code.
Graders and stakeholders: this is the short version; the SRS has the full NFRs.

## Principles (and where to find them)

| Principle | What we do | Where |
|---|---|---|
| **Data minimisation** | We never store student names, student emails or raw campus IDs in service data. Dashboard staff account emails are stored separately for login. Only what a chart needs: date, department, program, quantity. | `models.py` (no PII columns), upload template (SCRUM-14) |
| **Pseudonymisation** | Campus IDs are replaced by an HMAC-SHA256 fingerprint keyed with a secret the moment they arrive. Same student → same fingerprint (so we can count distinct students); no way back to the ID. | `models.hash_student_id`, `config.STUDENT_ID_HASH_SALT` |
| **Aggregate only (BR-2)** | Any count of fewer than 5 students is shown as "<5". Leadership never sees a row per student. | `main.suppress()`, tested in `test_small_cell_suppression_never_leaks_tiny_counts` |
| **Fail closed** | In production the app refuses to start with the default hash secret. | `config.py` (`APP_ENV == "production"` check) |
| **Least privilege** | CORS lists exact origins and only GET/POST. The container runs as a non-root user. Postgres listens on localhost only. | `main.py` CORS block, `backend/Dockerfile` (`USER appuser`), `docker-compose.yml` |
| **Secure defaults / headers** | Every response carries `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Content-Security-Policy`, `Referrer-Policy`, `Cache-Control: no-store`. | `main.security_headers` middleware, tested in `test_security_headers_on_every_response` |
| **Validate all input** | Query parameters are typed (dates must be dates, ids must be ≥ 1, end ≥ start). Bad input → 422, never a crash or a silent empty answer. | FastAPI `Query(...)` types, `base_query()`, tested in `test_rejects_bad_input` |
| **No SQL injection** | All queries are SQLAlchemy expressions with bound parameters. We never build SQL from strings. | every route in `main.py` |
| **No XSS** | React escapes everything it renders; we never use `dangerouslySetInnerHTML`. Uploaded CSV cells are shown as text. | `frontend/src/**` |
| **Secrets out of git** | `.env` is git-ignored; `.env.example` documents what's needed. Real connection strings and `DEMO_PASSWORD` are shared privately, never in the repo. | `.gitignore`, `.env.example` |
| **Attack surface** | The interactive `/docs` page is disabled in production. | `config.ENABLE_DOCS` |
| **Keep dependencies patched** | `pip-audit`, `bandit` and `npm audit` are run by hand before merging; a CI pipeline is on the backlog. Dependabot alerts + automated security updates are enabled on the GitHub repo. | commit history, GitHub Security tab |
| **Admin-gated writes (SCRUM-253)** | Deleting uploads and approving/rejecting stories live behind `require_admin`. Every write (manual entry, aggregate, upload, story transition, mapping profile, sheet sync, reminder send, export, delete) writes an `AuditLog` row. | `auth.require_admin`, `stories.py`, `uploads.delete_upload`, `AuditLog` writes throughout |
| **Role-based access (SCRUM-30 / SCRUM-236)** | Three roles (`admin`, `contributor`, `viewer`) gated by one central `require_role(...)` dependency. Contributors are scoped by `user_departments`; they may only write for departments they're assigned to, enforced on every write route. 401 for no session, 403 for the wrong role / department. | `auth.require_role`, `auth.require_department`, `user_departments` table |
| **Admin user management + audit (SCRUM-29 / SCRUM-243 / SCRUM-46)** | Admin-only `/admin/users` endpoints create accounts, change role + department, deactivate (which also revokes active sessions) and issue temporary passwords. Every change goes to `AuditLog`. The admin-only audit log page paginates, filters by action / user / date, and translates action codes to plain English — no raw student IDs ever appear on screen. | `app/admin.py`, `pages/Accounts.tsx`, `pages/AuditLog.tsx`, `_ACTION_LABELS` |
| **Self-signup gated (SCRUM-30)** | `/auth/register` is only honoured when `APP_ENV=development` AND `ALLOW_SELF_SIGNUP=true`. Self-registered accounts land as `contributor` with zero departments, so they can only read aggregates until an admin assigns them. | `auth.register`, `config.ALLOW_SELF_SIGNUP` |
| **PII detection on upload (SCRUM-47)** | Before row-validation, every non-ID cell is scanned for email addresses, SSN-like values, phone numbers, campus-ID-like values in non-ID columns, and name-like free text. A match rejects the whole upload with `422 {message, pii: [...]}`; the sample field is masked so the error payload itself never echoes the PII it's blocking. Audit log records only the offending column names. | `uploads._detect_pii`, `tests/test_pii_detection.py` |
| **Accessibility (SCRUM-50)** | `@axe-core/playwright` runs on every page in the Playwright suite (admin + contributor + login) and fails on serious/critical WCAG 2.1 AA violations. Current baseline: 0 serious/critical findings. | `frontend/e2e/axe.spec.ts` |
| **OWASP ZAP baseline (SCRUM-51)** | `scripts/zap-scan.ps1` / `.sh` runs the ZAP baseline Docker image against the e2e stack, writes `docs/security/zap-baseline.html`, and exits non-zero on Medium/High findings so CI can block regressions. Never points at Neon — reuses the same Neon-guard as `scripts/e2e.sh`. | `scripts/zap-scan.*`, `docs/security/` |
| **No raw student IDs in audit (NFR-2)** | Audit details for `interaction_entry` and uploads record counts + file names only; the student ID is hashed server-side before anything else and never written to a log line. | `main.create_interaction_entry`, `uploads.ingest_dataframe`, `models.hash_student_id` |
| **Opt-in integrations off by default (SCRUM-252 / SCRUM-59)** | The reminder scheduler and Google Sheets sync both read flags from `.env`; neither starts or accepts requests until the flag is explicitly `true`. The Sheets fetcher builds the `docs.google.com` URL itself after regex-validating `sheet_id` + `gid` (SSRF defense). | `config.REMINDERS_ENABLED`, `config.SHEETS_SYNC_ENABLED`, `sheets.fetch_sheet_csv` |

## Still to do (tracked in JIRA)

- **UMBC SSO:** local dashboard accounts are the only auth today; integrating
  campus SSO is a separate story.
- **Uploads (SCRUM-33):** size limit, extension + content-type check, parse with
  pandas in memory (never save the raw file), hash the ID column and drop it
  before anything touches the database, reject columns that look like
  names/emails (FR-6), report row errors without echoing the row's data.
- **HTTPS:** terminate TLS at a reverse proxy (Caddy or nginx) in front of the
  containers; add `Strict-Transport-Security` once HTTPS is on.
- **Migrations:** switch `create_all` to Alembic so schema changes are reviewed.
- **Backups & retention:** decide with the Dean of Students office how long
  interaction rows are kept and who can delete them.

## Reporting a problem

Open a JIRA issue with the `security` label, or tell the Scrum Master directly.
Do not post details in a public channel.

## Implemented in SCRUM-28

- Local dashboard accounts created with `python -m app.create_user`; no public signup or default credentials.
- Argon2id password hashes. Session tokens are random, with only SHA-256 digests stored in SQL.
- HttpOnly, SameSite=Strict session cookies; Secure when APP_ENV=production. No credentials or tokens in browser localStorage.
- Server-enforced 30-minute idle expiry, session rotation at login, revocation at logout and when an account is inactive.
- Generic credential errors and five failed attempts per client address in 15 minutes. Attempts survive API restarts.
- Protected department/metrics routes and `/auth/me`; `/health` stays public.
- Login/logout require the same-origin custom X-BNID-Request header; cross-origin requests with that header are not allowed by CORS. Use the frontend /api proxy.
- The UI labels this as a separate dashboard account, not campus SSO.

Deployment limits: the login limiter is serialized within one API worker. Use a shared atomic limiter (e.g. Redis) before multi-worker deployment. Configure trusted proxy addresses explicitly so client IP throttling is accurate. HTTPS, role enforcement, password recovery, user administration, and audit logging remain unfinished; continue to use fake data for this course demo.
