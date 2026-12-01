import { test, expect } from "@playwright/test";
import { ADMIN_EMAIL, CONTRIBUTOR_EMAIL, DEMO_PASSWORD, login, logout } from "./helpers";

test.describe("auth", () => {
  test("wrong password shows an error", async ({ page }) => {
    await page.goto("/");
    await page.getByLabel("Email address").fill(ADMIN_EMAIL);
    await page.getByLabel("Password", { exact: true }).fill("not-the-right-password");
    await page.getByRole("button", { name: /log in/i }).click();
    await expect(page.getByRole("alert")).toContainText(/incorrect email or password/i);
  });

  test("admin logs in", async ({ page }) => {
    await login(page, ADMIN_EMAIL);
    await expect(page.getByText("Admin", { exact: true })).toBeVisible();
    await expect(page.getByText(ADMIN_EMAIL)).toBeVisible();
  });

  test("contributor logs in", async ({ page }) => {
    await login(page, CONTRIBUTOR_EMAIL);
    await expect(page.getByText("Contributor", { exact: true })).toBeVisible();
    await expect(page.getByText(CONTRIBUTOR_EMAIL)).toBeVisible();
  });

  test("logout returns to login", async ({ page }) => {
    await login(page, ADMIN_EMAIL);
    await logout(page);
    // Can't reach a protected page afterwards without signing in again.
    await page.goto("/");
    await expect(page.getByLabel("Email address")).toBeVisible();
  });

  test("protected page redirects when logged out", async ({ page }) => {
    // Hit the page without auth; the dashboard shell must fall back to Login.
    await page.goto("/");
    await expect(page.getByRole("button", { name: /log in/i })).toBeVisible();
    // No sidebar for an unauthenticated viewer.
    await expect(page.getByRole("button", { name: "Overview" })).not.toBeVisible();
  });

  test("logs in with a case-different email", async ({ page }) => {
    // Backend normalises email; login should work with ANY casing.
    await login(page, ADMIN_EMAIL.toUpperCase(), DEMO_PASSWORD);
    await expect(page.getByText("Admin", { exact: true })).toBeVisible();
  });
});
