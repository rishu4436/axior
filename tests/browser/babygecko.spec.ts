import { test, expect, type Page } from "@playwright/test";

/** Screenshots go to AXIOR_SHOTS_DIR when set (release evidence), else docs/screenshots/babygecko. */
const SHOTS = process.env.AXIOR_SHOTS_DIR ?? "docs/screenshots/babygecko";
const ASSETS = ["sol", "bonk", "nvdax"] as const;

async function fresh(page: Page) {
  await page.addInitScript(() => { if (!sessionStorage.getItem("bg-init")) { localStorage.removeItem("axior:babygecko:v1"); sessionStorage.setItem("bg-init", "1"); } });
}

test("BabyGecko API: every tab returns real findings with sources, or explicit availability", async ({ request }) => {
  for (const tab of ["brief", "levels", "news", "onchain", "events"]) {
    const r = await request.get(`/api/v1/intelligence/babygecko/sol?tab=${tab}`);
    expect(r.status()).toBe(200);
    expect(r.headers()["cache-control"]).toContain("s-maxage");
    const d = (await r.json()).data;
    expect(d.asset.symbol).toBe("SOL");
    expect(d.findings.length).toBeGreaterThan(0);
    for (const f of d.findings) expect(typeof f.availability).toBe("string");
    for (const s of d.statements) { expect(s.source.endpoint).toBeTruthy(); expect(s.findingId).toBeTruthy(); }
  }
  const nv = (await (await request.get("/api/v1/intelligence/babygecko/nvdax?tab=brief")).json()).data;
  expect(nv.profile).toBe("tokenized_equity");
  expect(nv.sections[0]).toBe("rwa");
  const bonk = (await (await request.get("/api/v1/intelligence/babygecko/bonk?tab=brief")).json()).data;
  expect(bonk.profile).toBe("memecoin");
  const usdc = (await (await request.get("/api/v1/intelligence/babygecko/usdc?tab=levels")).json()).data;
  expect(usdc.findings.find((f: { kind: string }) => f.kind === "technicals.levels").availability).toBe("NOT_APPLICABLE");
  expect((await request.get("/api/v1/intelligence/babygecko/sol?tab=nope")).status()).toBe(400);
  expect((await request.get("/api/v1/intelligence/babygecko/SOL!!")).status()).toBe(400);
  expect((await request.get("/api/v1/intelligence/babygecko/nope?tab=brief")).status()).toBe(404);
});

test("nav: Intelligence is no longer a primary destination; research routes still work", async ({ page }) => {
  await page.goto("/markets");
  const rail = page.getByRole("navigation", { name: "Primary", exact: true });
  await expect(rail.getByRole("link", { name: "Markets" })).toBeVisible();
  await expect(rail.getByRole("link", { name: "Intelligence" })).toHaveCount(0);
  await expect(page.getByTestId("rail-babygecko")).toContainText("Available across all workspaces");
  await page.goto("/intelligence/asset/sol");
  await expect(page.getByRole("tab", { name: "Overview" })).toBeVisible();
});

test.describe("desktop 1440", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  for (const id of ASSETS) {
    test(`modes on ${id}`, async ({ page }) => {
      await fresh(page);
      await page.goto(`/trade/${id}`);
      // Quick brief auto-opens for a newly selected ticker and docks beside the chart and the ticket.
      const panel = page.getByTestId("babygecko");
      await expect(panel).toHaveAttribute("data-mode", "brief");
      await expect(panel).toContainText("Your market intelligence assistant");
      await expect(page.getByTestId("babygecko-footer")).toContainText("Powered by CoinGecko & AXIOR Intelligence");
      await expect(page.getByTestId("babygecko-brief").locator("[data-section] li").first()).toBeVisible({ timeout: 60_000 });
      const box = await panel.boundingBox(), ticket = await page.getByRole("complementary", { name: "Order entry" }).boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(ticket!.x + ticket!.width - 1); // never covers the order controls
      await page.waitForTimeout(800);
      await page.screenshot({ path: `${SHOTS}/desktop-1440-${id}-brief.png` });
      for (const t of ["levels", "news", "onchain", "events"]) {
        await page.getByTestId(`babygecko-tab-${t}`).click();
        await expect(page.getByTestId("babygecko-loading")).toHaveCount(0, { timeout: 60_000 });
      }
      await page.getByTestId("babygecko-tab-levels").click();
      await expect(page.getByTestId("babygecko-loading")).toHaveCount(0, { timeout: 60_000 });
      await page.screenshot({ path: `${SHOTS}/desktop-1440-${id}-levels.png` });
      await page.getByTestId("babygecko-expand").click();
      await expect(panel).toHaveAttribute("data-mode", "deep");
      await page.getByRole("button", { name: "Where are the key levels?" }).click();
      await expect(page.getByTestId("babygecko-answer")).toBeVisible();
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${SHOTS}/desktop-1440-${id}-deep.png` });
      await page.getByTestId("babygecko-collapse").click();
      await expect(page.getByTestId("babygecko-mini")).toBeVisible();
      await page.screenshot({ path: `${SHOTS}/desktop-1440-${id}-mini.png` });
      // Collapsed stays collapsed for the same ticker after reload (persisted).
      await page.reload();
      await expect(page.getByTestId("babygecko-mini")).toBeVisible();
    });
  }
  test("auto-open can be disabled and is persisted", async ({ page }) => {
    await fresh(page);
    await page.goto("/trade/sol");
    await page.getByTestId("babygecko-autoopen").uncheck();
    await page.getByTestId("babygecko-collapse").click();
    await page.goto("/trade/bonk");
    await page.waitForTimeout(1500);
    await expect(page.getByTestId("babygecko-mini")).toBeVisible();
    await expect(page.getByTestId("babygecko")).toHaveCount(0);
  });
});

test.describe("mobile 390", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  for (const id of ASSETS) {
    test(`bottom sheet on ${id}`, async ({ page }) => {
      await fresh(page);
      await page.goto(`/trade/${id}`);
      const mini = page.getByTestId("babygecko-mini");
      await expect(mini).toBeVisible(); // never auto-expands over the chart on mobile
      await page.waitForTimeout(1500);
      await page.screenshot({ path: `${SHOTS}/mobile-390-${id}-mini.png` });
      await mini.click();
      const sheet = page.getByTestId("babygecko");
      await expect(sheet).toHaveAttribute("data-mode", "brief");
      await expect(page.getByTestId("babygecko-brief").locator("[data-section] li").first()).toBeVisible({ timeout: 60_000 });
      await page.screenshot({ path: `${SHOTS}/mobile-390-${id}-brief.png` });
      await page.getByTestId("babygecko-expand").click();
      await expect(sheet).toHaveAttribute("data-mode", "deep");
      await page.getByTestId("babygecko-tab-levels").click();
      await expect(page.getByTestId("babygecko-loading")).toHaveCount(0, { timeout: 60_000 });
      await page.screenshot({ path: `${SHOTS}/mobile-390-${id}-deep.png` });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    });
  }
});
