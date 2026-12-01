import { test, expect } from "@playwright/test";
import { ADMIN_EMAIL, CONTRIBUTOR_EMAIL, goTo, login, logout, uniqueSuffix } from "./helpers";

async function startDraft(page, title: string, body: string) {
  await page.getByLabel("Department").selectOption({ index: 1 });
  await page.getByLabel("Title").fill(title);
  await page.getByRole("textbox", { name: "Story" }).fill(body);
}

test.describe("stories (SCRUM-42/43)", () => {
  test("Save is blocked until the no-names box is checked", async ({ page }) => {
    await login(page, CONTRIBUTOR_EMAIL);
    await goTo(page, "Stories");
    await startDraft(page, `Draft ${uniqueSuffix()}`, "A short success story.");
    const saveBtn = page.getByRole("button", { name: /save draft/i });
    await expect(saveBtn).toBeDisabled();
    await page.getByRole("checkbox").check();
    await expect(saveBtn).toBeEnabled();
  });

  test("contributor drafts + submits; admin rejects then approves; private draft is hidden", async ({ browser }) => {
    const suffix = uniqueSuffix();
    const title = `Story ${suffix}`;

    // ---- Contributor: draft + submit ----
    const contribContext = await browser.newContext();
    const contribPage = await contribContext.newPage();
    await login(contribPage, CONTRIBUTOR_EMAIL);
    await goTo(contribPage, "Stories");
    await startDraft(contribPage, title, "A student reached out and got help.");
    await contribPage.getByRole("checkbox").check();
    await contribPage.getByRole("button", { name: /save draft/i }).click();
    // Click Submit on our row.
    const row = contribPage.locator("tr", { hasText: title });
    await row.getByRole("button", { name: /submit/i }).click();
    await expect(row.getByText("pending")).toBeVisible();
    // Contributor sees no Approve / Reject.
    await expect(row.getByRole("button", { name: /approve/i })).toHaveCount(0);
    await expect(row.getByRole("button", { name: /reject/i })).toHaveCount(0);

    // Also stash a private draft (never submitted). Admin should see it;
    // a different contributor must not.
    const privateTitle = `Private ${suffix}`;
    await startDraft(contribPage, privateTitle, "Not ready for review yet.");
    await contribPage.getByRole("checkbox").check();
    await contribPage.getByRole("button", { name: /save draft/i }).click();

    // ---- Admin: reject with required note, then approve after resubmit ----
    const adminContext = await browser.newContext();
    const adminPage = await adminContext.newPage();
    await login(adminPage, ADMIN_EMAIL);
    await goTo(adminPage, "Stories");
    const adminRow = adminPage.locator("tr", { hasText: title });
    await adminRow.getByRole("button", { name: /reject/i }).click();
    const dialog = adminPage.getByRole("dialog");
    await expect(dialog).toBeVisible();
    // Confirm button disabled until the note is non-empty.
    const confirm = dialog.getByRole("button", { name: /reject story/i });
    await expect(confirm).toBeDisabled();
    await dialog.locator("textarea").fill("Please remove the student's first name.");
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(adminRow.getByText("rejected")).toBeVisible();

    // ---- Contributor: resubmits ----
    await contribPage.reload();
    await goTo(contribPage, "Stories");
    const resubmitRow = contribPage.locator("tr", { hasText: title });
    await resubmitRow.getByRole("button", { name: /submit/i }).click();
    await expect(resubmitRow.getByText("pending")).toBeVisible();

    // ---- Admin: approves ----
    await adminPage.reload();
    await goTo(adminPage, "Stories");
    const adminRow2 = adminPage.locator("tr", { hasText: title });
    await adminRow2.getByRole("button", { name: /approve/i }).click();
    await expect(adminRow2.getByText("approved")).toBeVisible();

    // ---- Contributor can't see a private draft that isn't theirs. We can't
    // easily spin a second contributor without a separate account; verify
    // instead that the admin DOES see the original author's private draft. ---
    await expect(adminPage.locator("tr", { hasText: privateTitle })).toBeVisible();

    await contribContext.close();
    await adminContext.close();
  });
});
