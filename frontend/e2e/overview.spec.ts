import { test, expect } from "@playwright/test";
import { ADMIN_EMAIL, login } from "./helpers";

test.describe("overview", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, ADMIN_EMAIL);
  });

  test("KPI tiles show numbers", async ({ page }) => {
    // Wait for the loading skeleton to drop out, then read the first number.
    const kpiValue = page.locator(".kpi .kpi-value").first();
    await expect(kpiValue).not.toHaveClass(/skeleton/);
    // Also wait until no skeleton is inside (API fetch finished).
    await expect(kpiValue.locator(".skeleton")).toHaveCount(0);
    const text = (await kpiValue.textContent())?.trim() ?? "";
    expect(text).toMatch(/\d|<5/);
  });

  test("clicking a KPI opens the data-sources dialog; Esc closes it", async ({ page }) => {
    // Wait until at least one KPI has rendered its provenance click target.
    const clickable = page.locator(".kpi .kpi-value[role='button']").first();
    await expect(clickable).toBeVisible();
    await clickable.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(/data sources/i);
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
  });

  test("charts render", async ({ page }) => {
    // Recharts renders SVGs; a healthy render has at least one path or rect.
    await expect(page.locator("svg.recharts-surface").first()).toBeVisible();
  });

  test("department filter changes the numbers", async ({ page }) => {
    // Interactions is always a numeric KPI (not subject to "<5" suppression)
    // and never changes its label across the service/engagement/all layouts
    // in the first position, so it's the most stable pivot for this assertion.
    const kpiValue = page.locator(".kpi", { hasText: "Interactions" }).locator(".kpi-value").first();
    await expect(kpiValue).not.toBeEmpty();
    const before = (await kpiValue.textContent())?.trim();
    const deptSelect = page.getByLabel("Department");
    const options = await deptSelect.locator("option").allTextContents();
    const first = options.find((o) => o && !/^all /i.test(o)) ?? options[1];
    await deptSelect.selectOption({ label: first });
    await expect(async () => {
      await expect(kpiValue).not.toBeEmpty();
      const after = (await kpiValue.textContent())?.trim();
      expect(after).not.toBe(before);
    }).toPass({ timeout: 10_000 });
  });

  test("Export CSV downloads a CSV with the right header row", async ({ page }) => {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: /export csv/i }).click(),
    ]);
    const path = await download.path();
    expect(path).toBeTruthy();
    const fs = await import("fs/promises");
    const text = await fs.readFile(path!, "utf-8");
    const header = text.split(/\r?\n/)[0];
    expect(header).toBe(
      "department,program,unit,interactions,total_quantity,students_served,estimated_value_usd",
    );
  });
});
