import { test, expect } from "@playwright/test";
import { ADMIN_EMAIL, goTo, login } from "./helpers";

// 400 x 800 — matches the responsive breakpoint where the sidebar collapses
// to a horizontal top row. No page should overflow sideways.
test.use({ viewport: { width: 400, height: 800 } });

const pagesToCheck = ["Overview", "Record a visit", "Uploads", "Stories", "Populations", "Accounts"] as const;

test.describe("mobile 400x800", () => {
  test("every page loads with no horizontal scroll", async ({ page }) => {
    await login(page, ADMIN_EMAIL);
    for (const navLabel of pagesToCheck) {
      // At 400 px the sidebar lives at the top of the document; after the
      // fresh-login reveal + per-page remount, the viewport may be scrolled
      // past it. Grab the nav button, scroll it into view, then click.
      const btn = page.getByRole("button", { name: navLabel, exact: true });
      await btn.scrollIntoViewIfNeeded();
      await btn.click();
      await page.waitForTimeout(300);
      const overflow = await page.evaluate(() => {
        const el = document.scrollingElement || document.documentElement;
        return { scrollWidth: el.scrollWidth, innerWidth: window.innerWidth };
      });
      expect.soft(overflow.scrollWidth, `${navLabel} horizontal scroll`).toBeLessThanOrEqual(overflow.innerWidth);
    }
  });
});
