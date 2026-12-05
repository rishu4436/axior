import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests/browser",
  timeout: 90_000,
  expect: { timeout: 30_000 },
  workers: 1,
  // Preview deploys can hydrate slowly (large client bundle); a couple of retries
  // absorb the remaining keyboard/timing flakes without hiding consistent failures.
  retries: process.env.AXIOR_BASE_URL ? 2 : 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.AXIOR_BASE_URL ?? "http://localhost:3100",
    colorScheme: "dark",
    // Vercel injects its Toolbar into preview deployments; AXIOR's CSP blocks it (console error).
    // Vercel documents this header for automated tests to skip the toolbar.
    extraHTTPHeaders: process.env.AXIOR_BASE_URL ? { "x-vercel-skip-toolbar": "1" } : undefined,
  },
  webServer: process.env.AXIOR_BASE_URL
    ? undefined
    : { command: "pnpm --filter @axior/web start", url: "http://localhost:3100/api/v1/registry", reuseExistingServer: true, timeout: 60_000 },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
  ],
});
