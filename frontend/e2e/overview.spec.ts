import { test, expect } from "@playwright/test";
import { ADMIN_EMAIL, login } from "./helpers";

test.describe("overview", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, ADMIN_EMAIL);
  });

  test("KPI tiles show numbers", async ({ page }) => {
    // Three or four KPIs; "Students served" is always present.
    const kpi = page.locator(".kpi").filter({ hasText: /students served|students reached/i });
    await expect(kpi).toBeVisible();
    // The value text in a KPI is a number (or "<5").
    const text = await kpi.locator(".kpi-value").first().textContent();
    expect(text).toMatch(/\d|<5/);
  });

  test("clicking a KPI opens the data-sources dialog; Esc closes it", async ({ page }) => {
    const studentsKpi = page.locator(".kpi").filter({ hasText: /students served|students reached/i });
    const clickable = studentsKpi.locator(".kpi-value");
    await clickable.first().click();
    // Dialog opens with provenance list.
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(/data sources/i);
    // Esc closes.
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
  });

  test("charts render", async ({ page }) => {
    // Recharts renders SVGs; a healthy render has at least one path or rect.
    await expect(page.locator("svg.recharts-surface").first()).toBeVisible();
  });

  test("department filter changes the numbers", async ({ page }) => {
    const studentsKpi = page.locator(".kpi").filter({ hasText: /students served|students reached/i });
    const before = (await studentsKpi.locator(".kpi-value").first().textContent())?.trim();
    // Pick the first non-"All" option on the department filter.
    const deptSelect = page.getByLabel("Department");
    const options = await deptSelect.locator("option").allTextContents();
    const first = options.find((o) => o && !/^all /i.test(o)) ?? options[1];
    await deptSelect.selectOption({ label: first });
    // Give the page a moment to refetch and re-render.
    await page.waitForTimeout(500);
    const after = (await studentsKpi.locator(".kpi-value").first().textContent())?.trim();
    expect(after).not.toBe(before);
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
