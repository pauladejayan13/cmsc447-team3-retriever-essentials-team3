# Sprint 3 Plan

One section per day, Nov 30 through Dec 7. Each checkbox is a Jira ticket; the daily runner ticks them as they land.

## Mon 11/30

- [ ] SCRUM-46 Audit log page (admin view of the AuditLog table, filters by action/user/date)
- [ ] SCRUM-253 Delete or replace a bad upload (admin only, confirm first, audit-logged)
- [ ] SCRUM-244 Manual entry of an aggregate total for untracked services

## Tue 12/1

- [ ] SCRUM-42 Record a student story
- [ ] SCRUM-43 Story approval workflow (draft -> pending -> approved/rejected, admin approves)
- [ ] SCRUM-44 Story cards on dashboard (approved only)
- [ ] SCRUM-22 Charting library tutorial (short docs/charting.md)

## Wed 12/2

- [ ] SCRUM-32 Record a service interaction (single-entry form)
- [ ] SCRUM-36 Department-scoped dashboard
- [ ] SCRUM-256 Optional non-identifying demographic fields (major, class year; aggregate-only, <5 suppressed)

## Thu 12/3

- [ ] SCRUM-47 PII detection on upload (reject columns that look like names/emails/phone numbers)
- [ ] SCRUM-254 Show which departments feed each metric
- [ ] SCRUM-240 Per-population snapshot view

## Fri 12/4

- [ ] SCRUM-255 Per-department column mapping profiles (save and reuse a mapping)
- [ ] SCRUM-252 Email reminders to uploaders (scheduled job, console/SMTP backend from config, off by default)

## Sat 12/5

- [ ] SCRUM-59 Google Sheets sync (stretch: importer behind a config flag, tested with mocked data, no real credentials)
- [ ] SCRUM-49 Dashboard performance (indexes + a timing test on 100k seeded rows)

## Sun 12/6

- [ ] SCRUM-29 User administration + SCRUM-243 Leadership can manage users and roles (only if Freeman's role/authorization code is on this branch; otherwise skip and report)
- [ ] SCRUM-50 Accessibility pass (labels, keyboard, contrast fixes)

## Mon 12/7

- [ ] SCRUM-51 Security scan and fixes (run pip-audit, bandit, npm audit; fix findings)
- [ ] Full test run
