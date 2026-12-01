// e2e/helpers.ts — shared constants + login helpers used by every spec.
// The password is the one the docker-compose.e2e.yml override pins; it only
// ever exists on the throwaway local DB.

import { expect, type Page } from "@playwright/test";

export const DEMO_PASSWORD = "e2e-demo-password-xyz";
export const ADMIN_EMAIL = "admin@bnid.test";
export const CONTRIBUTOR_EMAIL = "contributor@bnid.test";

/** Log in via the UI, wait until the sidebar appears. */
export async function login(page: Page, email: string, password: string = DEMO_PASSWORD) {
  await page.goto("/");
  // Fresh page or an expired session both land on the Login screen.
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: /log in/i }).click();
  // Dashboard-shell signal: the brand text in the sidebar is present on
  // every viewport, including 400 px wide where individual nav buttons may
  // wrap or scroll out of the strict-visible region.
  await expect(page.getByText("Basic Needs Impact").first()).toBeVisible();
}

/** Click a top-level nav button (Overview, Record a visit, Uploads, …). */
export async function goTo(page: Page, nav: string) {
  await page.getByRole("button", { name: nav, exact: true }).click();
}

/** Short unique suffix so parallel-safe test data doesn't collide. */
export function uniqueSuffix() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export async function logout(page: Page) {
  await page.getByRole("button", { name: /log out/i }).click();
  await expect(page.getByRole("button", { name: /log in/i })).toBeVisible();
}
