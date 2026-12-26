import { defineConfig, devices } from "@playwright/test";

/*
 * `chromium` runs everything at 1440×900. The other viewports run the journeys tagged
 * @responsive. Firefox and WebKit run the @core journeys, in CI only, where their browsers
 * are installed. The read-only smoke against the live site is playwright.live.config.ts.
 */
const viewport = (width: number, height: number, touch = false) => ({
  testDir: "./tests/e2e",
  grep: /@responsive/,
  use: { ...devices["Desktop Chrome"], viewport: { width, height }, hasTouch: touch, isMobile: touch },
});

const core = (name: string, device: string) => ({
  name,
  testDir: "./tests/e2e",
  grep: /@core/,
  // Keep the failed attempt's trace: these browsers only run in CI, so it is the only evidence.
  use: { ...devices[device], trace: "retain-on-failure" as const },
});

export default defineConfig({
  testDir: "./tests",
  testIgnore: "**/live/**",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }],
  ],
  use: {
    baseURL: "http://127.0.0.1:3000",
    trace: "on-first-retry",
  },
  timeout: 60_000,
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "phone-360", ...viewport(360, 780) },
    { name: "phone-390", ...viewport(390, 844, true) },
    { name: "tablet-820", ...viewport(820, 1180) },
    ...(process.env.CI ? [core("firefox", "Desktop Firefox"), core("webkit", "Desktop Safari")] : []),
  ],
  webServer: {
    command: "node scripts/serve-static.mjs",
    url: "http://127.0.0.1:3000",
    reuseExistingServer: false,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 30_000,
  },
});
