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

test("BabyGecko works out of the box: no AI key prompt anywhere in the UI", async ({ page }) => {
  for (const path of ["/intelligence/asset/sol", "/settings"]) {
    await page.goto(path);
    await page.waitForTimeout(1500);
    const text = (await page.locator("body").innerText()).toLowerCase();
    expect(text).not.toMatch(/add your own|bring your own|your own (ai|openai)|api key you add/);
    expect(text).not.toMatch(/ai (explanations )?not configured/);
    await expect(page.getByTestId("explain-panel")).toHaveCount(0);
    await expect(page.getByTestId("ai-settings")).toHaveCount(0);
  }
});
