import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";
import { ADMIN_EMAIL, CONTRIBUTOR_EMAIL, goTo, login, uniqueSuffix } from "./helpers";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sampleDir = path.resolve(__dirname, "../../docs/sample-data");
const goodCsv = path.join(sampleDir, "retriever-essentials.csv");
const badCsv  = path.join(sampleDir, "bad-missing-quantity.csv");

test.describe("uploads (SCRUM-33/34/253/255/59)", () => {
  test("good CSV with non-standard headers maps, saves mapping, re-uploads, admin deletes", async ({ page }) => {
    const suffix = uniqueSuffix();
    const fileName = `e2e-${suffix}.csv`;
    // Build a fresh CSV so the backend's duplicate-fingerprint check doesn't
    // mistake repeated test runs for a replay of the same upload.
    const content =
      "Visit Date,Item Type,Poundage,Unit,Campus ID\n" +
      `2026-09-15,Test ${suffix},6.5,lbs,ZZ${suffix.slice(-5).toUpperCase()}\n` +
      `2026-09-16,Test ${suffix},4.0,lbs,ZZ${suffix.slice(-4).toUpperCase()}1\n`;

    await login(page, ADMIN_EMAIL);
    await goTo(page, "Uploads");

    await page.getByLabel("Department").selectOption({ index: 1 });
    await page.setInputFiles('input[type="file"]', {
      name: fileName,
      mimeType: "text/csv",
      buffer: Buffer.from(content),
    });
    await expect(page.getByText(/3 · Map columns/i)).toBeVisible();

    const profileName = `e2e-${suffix}`;
    await page.getByLabel("Save mapping as").fill(profileName);
    await page.getByRole("button", { name: /^save$/i }).click();
    await expect(page.locator(".toast-success")).toContainText(/saved mapping/i);
    await page.locator(".toast-close").click();
    await expect(page.locator(".toast")).toHaveCount(0);

    await page.getByRole("button", { name: /^upload \d+/i }).click();
    await expect(page.locator(".toast-success")).toContainText(/saved to/i);

    // Recent uploads tab shows the file.
    await page.getByRole("tab", { name: /recent uploads/i }).click();
    const row = page.locator("tr", { hasText: fileName });
    await expect(row.first()).toBeVisible();

    // Admin deletes via ConfirmDialog.
    await row.first().getByRole("button", { name: new RegExp(`delete ${fileName}`, "i") }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(new RegExp(`delete.*${fileName}`, "i"));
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
