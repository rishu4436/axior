import { test, expect } from "@playwright/test";

test("broadcast endpoint always refuses", async ({ request }) => {
  const r = await request.post("/api/v1/transactions/send", { data: { transaction: "AA==" } });
  expect(r.status()).toBe(403);
  expect((await r.json()).error.code).toBe("BROADCAST_DISABLED");
});

test("simulate rejects unverified mints and missing taker", async ({ request }) => {
  const r1 = await request.post("/api/v1/transactions/simulate", { data: { inputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", outputMint: "So11111111111111111111111111111111111111112", amount: "1000000" } });
  expect(r1.status()).toBe(400);
  const r2 = await request.get("/api/v1/quotes?inputMint=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&outputMint=FAKEmint11111111111111111111111111111111111&amount=1000");
  expect(r2.status()).toBe(400);
});

test("wallet endpoint refuses EVM addresses", async ({ request }) => {
  const r = await request.get("/api/v1/wallet/0x52908400098527886E0F7030069857D2E4169EE7/balances");
  expect(r.status()).toBe(400);
});

test("security headers and CSP are set; browser only talks to same origin", async ({ request }) => {
  const r = await request.get("/markets");
  const h = r.headers();
  expect(h["content-security-policy"]).toContain("connect-src 'self'");
  expect(h["x-frame-options"] ?? h["content-security-policy"]).toBeTruthy();
});

test("client bundles contain no server secrets or provider auth headers", async ({ page }) => {
  const bodies: string[] = [];
  page.on("response", async (res) => {
    if (res.url().includes("/_next/static/") && res.url().endsWith(".js")) bodies.push(await res.text().catch(() => ""));
  });
  await page.goto("/trade/sol");
  await page.waitForLoadState("networkidle").catch(() => {});
  const all = bodies.join("\n");
  expect(bodies.length).toBeGreaterThan(0);
  for (const needle of ["x-cg-demo-api-key", "x-cg-pro-api-key", "COINGECKO_API_KEY", "JUPITER_API_KEY", "DATABASE_URL", "SOLANA_MAINNET_RPC_URL"]) {
    expect(all, needle).not.toContain(needle);
  }
});

test("build-version indicator: API and rail footer expose the deployed commit", async ({ request, page }) => {
  const r = await request.get("/api/v1/version");
  expect(r.status()).toBe(200);
  const v = (await r.json()).data;
  expect(v.commit).toMatch(/^[0-9a-f]{40}$/);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/status");
  await expect(page.getByTestId("build-version")).toContainText(v.shortCommit);
  await expect(page.getByTestId("status-build-sha")).toHaveText(v.shortCommit);
});
