import { defineConfig, devices } from "@playwright/test";

/**
 * Surfpool fork browser tests. Requires a local `surfpool start --network mainnet` on 127.0.0.1:8899.
 * Starts AXIOR on :3101 with FORK_RPC_URL pointing at the fork. Never runs in CI or on Vercel.
 */
export default defineConfig({
  testDir: "tests/fork",
  timeout: 180_000,
  expect: { timeout: 60_000 },
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:3101", colorScheme: "dark" },
  webServer: {
    command: "pnpm --filter @axior/web exec next start -p 3101",
    url: "http://localhost:3101/api/v1/registry",
    reuseExistingServer: false,
    timeout: 60_000,
    env: { FORK_RPC_URL: process.env.FORK_RPC_URL ?? "http://127.0.0.1:8899" },
  },
  projects: [{ name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
});
