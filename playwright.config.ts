import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests/browser",
  timeout: 90_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: process.env.AXIOR_BASE_URL ?? "http://localhost:3100", colorScheme: "dark" },
  webServer: process.env.AXIOR_BASE_URL
    ? undefined
    : { command: "pnpm --filter @axior/web start", url: "http://localhost:3100/api/v1/registry", reuseExistingServer: true, timeout: 60_000 },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
  ],
});
