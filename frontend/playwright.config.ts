// Playwright config for the Basic Needs Impact dashboard e2e suite.
// Assumes the docker e2e stack is already up and seeded — scripts/e2e.ps1
// (and e2e.sh) handle startup + teardown.

import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,         // Tests share the e2e DB; serial keeps results stable.
  workers: 1,
  retries: 0,                    // Strict mode — every test must pass on the first try.
  reporter: [["list"]],
  timeout: 30_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: "http://localhost:5173",
    viewport: { width: 1280, height: 800 },
    actionTimeout: 10_000,
    navigationTimeout: 20_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  ],
});
