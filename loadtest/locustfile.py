"""Locust load test for the Basic Needs Impact dashboard NFR
(the SRS target: Overview loads in < 2 s with a year of data / ~50k rows).

Each simulated user logs in once as the demo admin or contributor
(password comes from the LOCUST_PASSWORD env var, never a literal), then
hits the read-only endpoints the Overview page calls, with and without
filters. No write traffic.
"""
import os
import random
from datetime import date, timedelta

from locust import HttpUser, between, events, task

HEADERS = {"X-BNID-Request": "1"}

# Pulled from the e2e docker override via LOCUST_PASSWORD. Required at runtime;
# we never bake a password into the suite.
PASSWORD = os.environ.get("LOCUST_PASSWORD", "")
ADMIN_EMAIL = os.environ.get("LOCUST_ADMIN_EMAIL", "admin@bnid.test")
CONTRIBUTOR_EMAIL = os.environ.get("LOCUST_CONTRIBUTOR_EMAIL", "contributor@bnid.test")


@events.init.add_listener
def on_init(environment, **_):
    if not PASSWORD:
        raise SystemExit(
            "LOCUST_PASSWORD env var is not set. scripts/loadtest.ps1 "
            "sets it from the e2e override; set it manually if you're "
            "running locust by hand."
        )


class DashboardUser(HttpUser):
    """One simulated dashboard viewer. Reads only; no uploads, no exports."""

    # Short idle between requests so we approximate a user clicking filters.
    wait_time = between(0.3, 1.2)

    def on_start(self):
        """Log in once and keep the session cookie for the whole ramp."""
        email = random.choice([ADMIN_EMAIL, CONTRIBUTOR_EMAIL])
        with self.client.post(
            "/auth/login",
            json={"email": email, "password": PASSWORD},
            headers=HEADERS,
            catch_response=True,
            name="/auth/login",
        ) as resp:
            if resp.status_code != 200:
                resp.failure(f"login failed: {resp.status_code}")
        # Pre-fetch the department list so later tasks can pick real ids.
        resp = self.client.get("/departments", headers=HEADERS, name="/departments")
        try:
            self.departments = [d["id"] for d in resp.json()]
        except Exception:
            self.departments = []

    # ---- per-endpoint weighted tasks --------------------------------------
    # Weights roughly match how often the Overview page hits each endpoint.
    # Reads are heavy; /export is rare (coordinators do it occasionally).

    @task(5)
    def summary_unfiltered(self):
        self.client.get("/metrics/summary", headers=HEADERS, name="/metrics/summary")

    @task(5)
    def trend_unfiltered(self):
        self.client.get("/metrics/trend", headers=HEADERS, name="/metrics/trend")

    @task(4)
    def by_department(self):
        self.client.get("/metrics/by-department", headers=HEADERS, name="/metrics/by-department")

    @task(4)
    def by_office_program(self):
        self.client.get("/metrics/by-office-program", headers=HEADERS, name="/metrics/by-office-program")

    @task(3)
    def summary_filtered(self):
        dept = self._pick_dept()
        start, end = self._pick_range()
        params = {}
        if dept:
            params["department_id"] = dept
        if start:
            params["start"] = start
        if end:
            params["end"] = end
        self.client.get("/metrics/summary", params=params, headers=HEADERS, name="/metrics/summary?filter")

    @task(3)
    def trend_filtered(self):
        dept = self._pick_dept()
        params = {"department_id": dept} if dept else {}
        self.client.get("/metrics/trend", params=params, headers=HEADERS, name="/metrics/trend?dept")

    @task(1)
    def export(self):
        """Rare. Touches the aggregate SQL + streams a CSV."""
        self.client.get("/export", headers=HEADERS, name="/export", stream=True)

    # ---- helpers ----------------------------------------------------------
    def _pick_dept(self):
        if not self.departments:
            return None
        return random.choice(self.departments)

    def _pick_range(self):
        """Mostly full-year windows (worst case); occasionally a tight month."""
        if random.random() < 0.3:
            end = date(2026, 9, 12)
            start = end - timedelta(days=30)
        else:
            end = date(2026, 9, 12)
            start = date(2025, 9, 1)
        return start.isoformat(), end.isoformat()
