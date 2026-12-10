import { test, expect, type Page } from "@playwright/test";

const SHOTS = "docs/screenshots/research";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"; // AXIOR registry (VERIFIED), SPL Token, 5 decimals
const POPCAT = "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr"; // not in the AXIOR registry

function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|429|402/.test(m.text()) && !/vercel\.live\//.test(m.text())) errors.push(`console: ${m.text()}`); });
  return errors;
}

test("research route: Solana mint page reads on-chain identity and links registry markets to the terminal", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto(`/research/solana/${BONK}`);
  await expect(page.getByTestId("research-page")).toBeVisible();
  const oc = page.getByTestId("research-onchain");
  // On-chain read may be unavailable on a bad RPC day; when present it must be the real mint account.
  if (await oc.getByText("Decimals (on-chain)").count()) {
    await expect(oc).toContainText("Tokenkeg");
    await expect(oc.locator("dd").nth(2)).toHaveText("5");
  }
  await expect(page.getByTestId("research-trade-link")).toHaveAttribute("href", "/trade/bonk");
  await expect(page.getByTestId("research-capabilities").locator('[data-cap="LIVE_ELIGIBLE"]')).toHaveAttribute("data-state", "YES");
  await expect(page.getByTestId("research-capabilities").locator('[data-cap="QUOTE_AVAILABLE"]')).toHaveAttribute("data-state", "NOT_CHECKED");
  await page.screenshot({ path: `${SHOTS}/desktop-research-bonk.png`, fullPage: true });
  expect(errors).toEqual([]);
});

test("research route: a Jupiter-listed token outside the registry is swappable as NOT REVIEWED, with on-chain warnings", async ({ page }) => {
  await page.goto(`/research/solana/${POPCAT}`);
  await expect(page.getByTestId("research-page")).toBeVisible();
  await expect(page.getByTestId("research-trade-link")).toHaveCount(0);
  const live = page.getByTestId("research-capabilities").locator('[data-cap="LIVE_ELIGIBLE"]');
  // Eligibility needs Jupiter search + the on-chain mint read; under upstream throttling the page stays research-only.
  if ((await live.getAttribute("data-state")) === "YES") {
    await expect(page.getByTestId("not-reviewed-badge").first()).toBeVisible();
    await expect(page.getByTestId("unreviewed-swap")).toBeVisible();
    await expect(page.getByTestId("unreviewed-warnings").first()).toContainText("Not reviewed by AXIOR", { timeout: 20_000 });
  } else {
    await expect(page.getByTestId("research-only")).toBeVisible();
  }
  await page.screenshot({ path: `${SHOTS}/desktop-research-popcat.png`, fullPage: true });
});

test("research route: global coin page is research only (BTC is not a Solana market)", async ({ page }) => {
  await page.goto("/research/coin/bitcoin");
  await expect(page.getByTestId("research-page")).toBeVisible();
  await expect(page.getByTestId("research-only")).toBeVisible();
  if (await page.getByTestId("research-unavailable").count()) return; // keyless CoinGecko throttled: page says so, no numbers
  await expect(page.getByTestId("research-title")).toContainText("Bitcoin");
  await expect(page.getByTestId("research-capabilities").locator('[data-cap="LIVE_ELIGIBLE"]')).toHaveAttribute("data-state", "NO");
});

test("research route: invalid ids 404 and the token search API validates input", async ({ page, request }) => {
  // The app shell streams (root loading.tsx), so Next renders the not-found page with noindex rather than a 404 status line.
  for (const u of ["/research/solana/not-a-mint", "/research/other/bitcoin"]) {
    await page.goto(u);
    await expect(page.getByTestId("research-page")).toHaveCount(0);
    expect(await page.locator('meta[name="robots"][content*="noindex"]').count()).toBeGreaterThan(0);
  }
  expect((await request.get("/api/v1/search/tokens?q=a")).status()).toBe(400);
  const r = await request.get("/api/v1/search/tokens?q=bonk");
  expect(r.status()).toBe(200);
  const j = await r.json();
  expect(j.meta.source).toContain("jupiter");
  if (j.data.length) { const b = j.data.find((x: { mint: string }) => x.mint === BONK); if (b) expect(b.registryId).toBe("bonk"); }
});

test("research route: picker sends Jupiter-only tokens to the research page, not the terminal", async ({ page }) => {
  await page.goto("/trade/sol");
  await page.getByTestId("pair-picker-trigger").click();
  await page.getByTestId("pair-picker-input").fill("popcat");
  const row = page.getByTestId("pair-picker-token").first();
  try { await row.waitFor({ timeout: 15000 }); } catch { test.skip(true, "Jupiter search unavailable from this runner"); }
  await expect(row).toContainText("Research only");
  await row.click();
  await expect(page).toHaveURL(/\/research\/solana\/[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  await expect(page.getByTestId("research-page")).toBeVisible();
});
