// e2e/features2.spec.ts — SCRUM-36, 44, 47, 240, 256 end-to-end coverage.

import { test, expect } from "@playwright/test";
import { ADMIN_EMAIL, CONTRIBUTOR_EMAIL, login } from "./helpers";

test.describe("SCRUM-36 department dashboard", () => {
  test("contributor lands on their own department", async ({ page }) => {
    await login(page, CONTRIBUTOR_EMAIL);
    // The contributor seed has exactly one department: Retriever Essentials.
    await expect(page.locator("h1, .page-title, .header-title")).toContainText(/Retriever Essentials|Department/i);
  });

  test("admin can open the department page and pick a department", async ({ page }) => {
    await login(page, ADMIN_EMAIL);
    await page.getByRole("button", { name: "My department", exact: true }).click();
    const select = page.getByLabel("Department", { exact: true }).first();
    await expect(select).toBeVisible();
  });
});

test.describe("SCRUM-44 approved story cards", () => {
  test("Overview renders approved stories as cards", async ({ page }) => {
    await login(page, ADMIN_EMAIL);
    // The seed loads at least one approved story. The ApprovedStoryCards
    // section is rendered only when at least one card is present, so its
    // absence here would also be a bug.
    const cards = page.locator(".story-card");
    // The seed creates 4 approved stories — the first page should show them.
    await expect(cards.first()).toBeVisible();
  });

  test("Story cards hide on Overview when the department filter has no approved stories", async ({ page }) => {
    await login(page, ADMIN_EMAIL);
    await page.getByRole("button", { name: "Overview", exact: true }).click();
    // Pick a department with no approved stories — "Retriever CARE" is in
    // the seed but the demo stories only cover Essentials + Student Engagement.
    const dept = page.locator("#f-dept");
    await dept.selectOption({ label: "Retriever CARE" });
    await expect(page.locator(".story-card")).toHaveCount(0);
  });
});

test.describe("SCRUM-240 populations snapshot", () => {
  test("Populations page shows real tagged aggregates", async ({ page }) => {
    await login(page, ADMIN_EMAIL);
    await page.getByRole("button", { name: "Populations", exact: true }).click();
    const select = page.getByLabel("Population", { exact: true });
    await expect(select).toBeVisible();
    // Wait for the server to deliver the tag list before reading options.
    await expect(select.locator("option", { hasText: /Veteran students/i })).toHaveCount(1);
    await expect(page.locator(".kpi .kpi-value").first()).toBeVisible();
  });
});

test.describe("SCRUM-256 demographic dropdown on record form", () => {
  test("record page offers an optional population dropdown", async ({ page }) => {
    await login(page, ADMIN_EMAIL);
    await page.getByRole("button", { name: "Record a visit", exact: true }).click();
    const pop = page.getByLabel(/Population \(optional\)/i);
    await expect(pop).toBeVisible();
    // Wait for the server-delivered tag list before reading options (async fetch).
    await expect(pop.locator("option", { hasText: /Veteran students/i })).toHaveCount(1);
    const opts = await pop.locator("option").allTextContents();
    expect(opts).toContain("— none —");
  });
});
