import { test, expect } from "@playwright/test";

const SHOTS = "docs/screenshots/intel";

test("P5 explain API: disabled without a provider, validates input, refuses cross-origin and non-allow-listed hosts", async ({ request }) => {
  const r = await request.post("/api/v1/intelligence/explain", { data: { assetId: "sol", tab: "overview" } });
  expect(r.status()).toBe(200);
  const d = (await r.json()).data;
  // The preview/prod deployments have no AI provider configured; core intelligence never depends on one.
  expect(d.status).toBe("NOT_CONFIGURED");
  expect(d.answer).toBeNull();
  expect((await request.post("/api/v1/intelligence/explain", { data: { assetId: "sol", tab: "nope" } })).status()).toBe(400);
  expect((await request.post("/api/v1/intelligence/explain", { data: { assetId: "SOL!!", tab: "overview" } })).status()).toBe(400);
  expect((await request.post("/api/v1/intelligence/explain", { data: { assetId: "sol" }, headers: { origin: "https://evil.example" } })).status()).toBe(403);
  const bad = await request.post("/api/v1/intelligence/explain", { data: { assetId: "sol", tab: "overview" }, headers: { "x-axior-ai-key": "sk-not-real", "x-axior-ai-base-url": "https://169.254.169.254/v1", "x-axior-ai-model": "m" } });
  const bd = (await bad.json()).data;
  expect(bd.status).toBe("INVALID_CONFIG");
  expect(JSON.stringify(bd)).not.toContain("sk-not-real");
});

test("P5 UI: AI is optional; explain panel shows not-configured state; settings stores a key locally only", async ({ page }) => {
  await page.goto("/intelligence/asset/sol");
  const panel = page.getByTestId("explain-panel");
  await expect(panel).toBeVisible({ timeout: 60_000 });
  await panel.locator("summary").click();
  await page.getByTestId("explain-run").click();
  await expect(page.getByTestId("explain-result")).toContainText(/not configured/i, { timeout: 30_000 });
  await expect(page.getByTestId("explain-reason")).toContainText(/Deterministic findings remain fully available/);
  await panel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/desktop-1440-explain-not-configured.png` });

  await page.goto("/settings");
  await expect(page.getByTestId("ai-settings")).toBeVisible();
  await page.getByTestId("ai-model").fill("test-model");
  await page.getByTestId("ai-key").fill("sk-local-only");
  await page.getByTestId("ai-save").click();
  await expect(page.getByRole("status")).toContainText("saved in this browser");
  await page.getByTestId("ai-settings").scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/desktop-1440-settings-ai.png` });
  await expect(page.getByTestId("ai-key")).toHaveValue(""); // never re-rendered
  await page.getByTestId("ai-clear").click();
  expect(await page.evaluate(() => localStorage.getItem("axior.ai.v1"))).toBeNull();
});
