import { test, expect } from "@playwright/test";
import { CONTRIBUTOR_EMAIL, goTo, login, uniqueSuffix } from "./helpers";

test.describe("record (SCRUM-32)", () => {
  test.beforeEach(async ({ page }) => {
    await login(page, CONTRIBUTOR_EMAIL);
    await goTo(page, "Record a visit");
  });

  test("future date shows plain-English error toast", async ({ page }) => {
    const future = new Date();
    future.setFullYear(future.getFullYear() + 1);
    const iso = future.toISOString().slice(0, 10);
    await page.getByLabel("Department").selectOption({ index: 1 });
    await page.getByLabel("Program / service").fill(`Future test ${uniqueSuffix()}`);
    await page.getByLabel("Date").fill(iso);
    await page.getByLabel("Quantity").fill("1");
    await page.getByRole("button", { name: /record interaction/i }).click();
    await expect(page.locator(".toast-error")).toContainText(/date can't be in the future/i);
  });

  test("valid entry succeeds", async ({ page }) => {
    await page.getByLabel("Department").selectOption({ index: 1 });
    await page.getByLabel("Program / service").fill(`Valid test ${uniqueSuffix()}`);
    await page.getByLabel("Date").fill("2026-09-15");
    await page.getByLabel("Quantity").fill("3");
    await page.getByRole("button", { name: /record interaction/i }).click();
    await expect(page.locator(".toast-success")).toContainText(/recorded/i);
  });

  test("existing program locks the unit", async ({ page }) => {
    // Pantry visit is seeded with unit "lbs". Picking Retriever Essentials
    // and typing "Pantry visit" should disable the Unit select.
    const deptSelect = page.getByLabel("Department");
    const retriever = (await deptSelect.locator("option").allTextContents()).find((o) =>
      /retriever essentials/i.test(o),
    );
    if (retriever) {
      await deptSelect.selectOption({ label: retriever });
      await page.getByLabel("Program / service").fill("Pantry visit");
      // Give the useEffect a tick to resolve the program lookup.
      await page.waitForTimeout(500);
      await expect(page.getByLabel("Unit")).toBeDisabled();
      await expect(page.getByText(/uses this program's unit/i)).toBeVisible();
    } else {
      test.skip(true, "Retriever Essentials seed not present");
    }
  });
});
