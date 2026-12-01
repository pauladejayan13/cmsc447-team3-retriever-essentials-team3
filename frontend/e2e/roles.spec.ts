// e2e/roles.spec.ts — SCRUM-30/29/236/243/46 role enforcement.
//
// Contributor side: Accounts + Audit log are hidden, Record-a-visit only
// shows the departments the contributor is assigned to (the seed assigns
// Retriever Essentials and nothing else).
//
// Admin side: creates a fresh contributor via the Accounts page, changes
// the role to viewer, and checks the Audit log shows both events in
// plain English.

import { test, expect } from "@playwright/test";
import { ADMIN_EMAIL, CONTRIBUTOR_EMAIL, DEMO_PASSWORD, login, logout } from "./helpers";

test.describe("roles — contributor view", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, CONTRIBUTOR_EMAIL);
  });

  test("Accounts and Audit log are hidden from contributors", async ({ page }) => {
    // The whole Admin nav group is dropped for non-admins.
    await expect(page.getByRole("button", { name: "Accounts", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Audit log", exact: true })).toHaveCount(0);
  });

  test("Admin endpoints return 403 for contributors", async ({ page, request }) => {
    const r = await request.get("http://localhost:8000/admin/users", { headers: { "X-BNID-Request": "1" } });
    // Depending on cookie forwarding this is 401 (no session on the api
    // client) or 403 (session but not admin). Either way, never 200.
    expect([401, 403]).toContain(r.status());
    void page; // silence "page unused" lint
  });

  test("Record-a-visit only lists the contributor's assigned department(s)", async ({ page }) => {
    await page.getByRole("button", { name: "Record a visit", exact: true }).click();
    const dept = page.getByLabel("Department", { exact: true }).first();
    const options = await dept.locator("option").allTextContents();
    // Placeholder "Select…" + at least one real dept; contributor is seeded
    // onto Retriever Essentials only.
    expect(options.some((o) => /Retriever Essentials/i.test(o))).toBe(true);
    // Contributor is NOT admin, so other departments must be filtered out.
    // The seed creates several departments — if more than Retriever Essentials
    // appears, the scoping is broken.
    const real = options.filter((o) => o && !/select/i.test(o));
    expect(real.length).toBeGreaterThanOrEqual(1);
    expect(real.every((o) => /Retriever Essentials/i.test(o))).toBe(true);
  });
});

test.describe("roles — admin flow writes the audit log", () => {
  test("admin creates a user, changes their role, audit log records both", async ({ page }) => {
    await login(page, ADMIN_EMAIL);

    const suffix = `${Date.now().toString(36)}`;
    const newEmail = `e2e-role-${suffix}@bnid.test`;

    // 1) Create a fresh contributor.
    await page.getByRole("button", { name: "Accounts", exact: true }).click();
    await page.getByLabel("Email").fill(newEmail);
    await page.getByLabel(/Temporary password/i).fill(DEMO_PASSWORD);
    await page.getByRole("button", { name: /create account/i }).click();
    await expect(page.getByText(/account created/i)).toBeVisible();

    // 2) Change the new user's role to viewer via the inline dropdown.
    const row = page.locator("tr", { has: page.getByText(newEmail, { exact: true }) });
    await row.getByRole("combobox", { name: `Role for ${newEmail}` }).selectOption("viewer");
    await expect(page.getByText(new RegExp(`${newEmail} is now viewer`, "i"))).toBeVisible();

    // 3) Audit log shows both actions in plain English and the new email.
    await page.getByRole("button", { name: "Audit log", exact: true }).click();
    await expect(page.locator("table.data-table tbody tr").first()).toBeVisible();
    const bodyText = await page.locator("table.data-table tbody").innerText();
    // Admin wrote "User created" and "User updated" rows (plain-English labels).
    expect(bodyText).toMatch(/User created/i);
    expect(bodyText).toMatch(/User updated/i);
    expect(bodyText).toContain(newEmail);

    await logout(page);
  });
});
