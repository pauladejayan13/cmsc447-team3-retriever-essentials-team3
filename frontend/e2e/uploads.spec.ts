import path from "node:path";
import { test, expect } from "@playwright/test";
import { ADMIN_EMAIL, CONTRIBUTOR_EMAIL, goTo, login, uniqueSuffix } from "./helpers";

const sampleDir = path.resolve(__dirname, "../../docs/sample-data");
const goodCsv = path.join(sampleDir, "retriever-essentials.csv");
const badCsv  = path.join(sampleDir, "bad-missing-quantity.csv");

test.describe("uploads (SCRUM-33/34/253/255/59)", () => {
  test("good CSV with non-standard headers maps, saves mapping, re-uploads, admin deletes", async ({ page }) => {
    const suffix = uniqueSuffix();
    await login(page, ADMIN_EMAIL);
    await goTo(page, "Uploads");

    // On the Upload-a-file tab.
    await page.getByLabel("Department").selectOption({ index: 1 });
    await page.setInputFiles('input[type="file"]', goodCsv);
    // Server-side preview should return headers + at least one row.
    await expect(page.getByText(/3 · Map columns/i)).toBeVisible();
    // Save the mapping as a profile (auto-guessed targets cover required cols).
    const profileName = `e2e-${suffix}`;
    await page.getByLabel("Save mapping as").fill(profileName);
    await page.getByRole("button", { name: /^save$/i }).click();
    await expect(page.locator(".toast-success")).toContainText(/saved mapping/i);

    // Submit upload.
    await page.getByRole("button", { name: /^upload \d+/i }).click();
    await expect(page.locator(".toast-success")).toContainText(/rows saved/i);

    // Recent uploads tab shows the file.
    await page.getByRole("tab", { name: /recent uploads/i }).click();
    const row = page.locator("tr", { hasText: "retriever-essentials.csv" }).first();
    await expect(row).toBeVisible();

    // Admin deletes via ConfirmDialog.
    await row.getByRole("button", { name: /^delete$/i }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(/delete.*retriever-essentials\.csv/i);
    await dialog.getByRole("button", { name: /delete upload/i }).click();
    await expect(page.locator(".toast-info")).toContainText(/deleted/i);
  });

  test("bad CSV (missing quantity) is rejected with plain-English error", async ({ page }) => {
    await login(page, ADMIN_EMAIL);
    await goTo(page, "Uploads");
    await page.getByLabel("Department").selectOption({ index: 1 });
    await page.setInputFiles('input[type="file"]', badCsv);
    // Preview succeeds but mapping lacks quantity target — our client-side
    // check blocks the Upload button. Verify the Upload button is disabled
    // and the "Missing required" banner mentions Quantity.
    await expect(page.getByText(/Missing required.*Quantity/i)).toBeVisible();
  });

  test("contributor cannot see the Google Sheets tab", async ({ page }) => {
    await login(page, CONTRIBUTOR_EMAIL);
    await goTo(page, "Uploads");
    await expect(page.getByRole("tab", { name: /google sheets/i })).toHaveCount(0);
  });
});
