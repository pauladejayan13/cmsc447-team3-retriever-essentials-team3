// e2e/axe.spec.ts — SCRUM-50 accessibility baseline.
//
// Runs @axe-core/playwright on every top-level page after login (admin and
// contributor) and fails the test if any serious/critical issue is reported.
// Keep this fast — axe adds ~1-2s per page — by scanning once per route, not
// once per interaction.

import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { ADMIN_EMAIL, CONTRIBUTOR_EMAIL, login } from "./helpers";

const SERIOUS = ["critical", "serious"] as const;

async function scan(page: import("@playwright/test").Page, label: string) {
  const results = await new AxeBuilder({ page })
    // WCAG 2.1 AA is the project bar; let axe's own tags do the picking.
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"])
    .analyze();
  const bad = results.violations.filter((v) => SERIOUS.includes(v.impact as typeof SERIOUS[number]));
  if (bad.length) {
    const summary = bad.map((v) => {
      const sample = v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ");
      return `[${v.impact}] ${v.id}: ${v.help} (${v.nodes.length}) e.g. ${sample}`;
    }).join("\n");
    throw new Error(`Accessibility issues on ${label}:\n${summary}`);
  }
  expect(bad).toEqual([]);
}

test.describe("accessibility (axe)", () => {
  test("admin pages have no serious or critical violations", async ({ page }) => {
    await login(page, ADMIN_EMAIL);
    const navs: [string, string][] = [
      ["Overview",       "overview"],
      ["My department",  "my-department"],
      ["Populations",    "populations"],
      ["Record a visit", "record"],
      ["Uploads",        "uploads"],
      ["Stories",        "stories"],
      ["Accounts",       "accounts"],
      ["Audit log",      "audit-log"],
    ];
    for (const [name, slug] of navs) {
      await page.getByRole("button", { name, exact: true }).click();
      // Vite dev HMR sockets stay open, so networkidle times out. A short
      // settle plus visible-h1 is enough for recharts to finish painting.
      await page.locator("h1").first().waitFor({ state: "visible" });
      await page.waitForTimeout(600);
      await scan(page, slug);
    }
  });

  test("contributor pages have no serious or critical violations", async ({ page }) => {
    await login(page, CONTRIBUTOR_EMAIL);
    const navs: [string, string][] = [
      ["My department",  "my-department"],
      ["Overview",       "overview"],
      ["Populations",    "populations"],
      ["Record a visit", "record"],
      ["Uploads",        "uploads"],
      ["Stories",        "stories"],
    ];
    for (const [name, slug] of navs) {
      await page.getByRole("button", { name, exact: true }).click();
      await page.locator("h1").first().waitFor({ state: "visible" });
      await page.waitForTimeout(600);
      await scan(page, slug);
    }
  });

  test("login page has no serious or critical violations", async ({ page }) => {
    await page.goto("/");
    await scan(page, "login");
  });
});
