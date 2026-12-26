import { defineConfig, devices } from "@playwright/test";

/*
 * Opt-in, read-only smoke of the deployed site: `npm run test:live`. Nothing is uploaded or
 * changed (the app has nowhere to upload to, and the tests assert that only GETs are made).
 * Not part of `playwright test` or CI. LIVE_URL points it elsewhere, for example at a preview.
 */
export default defineConfig({
  testDir: "./tests/live",
  forbidOnly: Boolean(process.env.CI),
  retries: 1,
  reporter: [["list"]],
  outputDir: "test-results/live",
  use: {
    baseURL: process.env.LIVE_URL ?? "https://zerobytemode.com",
    trace: "retain-on-failure",
  },
  timeout: 90_000,
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] } },
  ],
});
