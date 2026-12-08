import { test, expect, type Page } from "@playwright/test";

const SHOTS = "docs/screenshots/intel";
// A public Solana address (an active NVDAx trader observed in the CoinGecko audit, 2026-12-05). Read-only use.
const PUBLIC_WALLET = "6ug4s5uoG2dxycww9wBxo7kQq9NPzEf1ZSmGMT6M76Ni";

function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|429|402/.test(m.text()) && !/vercel\.live\//.test(m.text())) errors.push(`console: ${m.text()}`); });
  return errors;
}

test("P4 portfolio: wallet intelligence runs only on request and labels every finding", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/portfolio");
  const panel = page.getByTestId("portfolio-intel");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Nothing loads until you ask");
  await page.getByTestId("portfolio-intel-address").fill(PUBLIC_WALLET);
  await page.getByTestId("portfolio-intel-run").click();
  await expect(panel.getByText("Wallet composition").first()).toBeVisible({ timeout: 60_000 });
  await expect(panel.getByText("Trading performance (CoinGecko)").first()).toBeVisible();
  await expect(panel.getByText("Recent DEX trades").first()).toBeVisible();
  await panel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/desktop-1440-portfolio-intel.png`, fullPage: true });
  expect(errors).toEqual([]);
});

test("P4 pre-trade: optional check on the terminal, collapsed by default, never blocks the order panel", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/trade/nvdax");
  const box = page.getByTestId("pretrade-check");
  await expect(box).toBeVisible();
  await expect(page.getByTestId("pretrade-run")).toBeHidden();
  await box.locator("summary").click();
  await page.getByTestId("pretrade-size").fill("250000");
  await page.getByTestId("pretrade-run").click();
  await expect(box.getByText("Pre-trade check: buy NVDAx")).toBeVisible({ timeout: 60_000 });
  await expect(box).toContainText(/Advisory only/);
  await box.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/desktop-1440-pretrade-nvdax.png` });
  expect(errors).toEqual([]);
});

test("P4 API: input validation and unknown assets", async ({ request }) => {
  expect((await request.get("/api/v1/intelligence/pretrade?asset=sol&sizeUsd=-1")).status()).toBe(400);
  expect((await request.get("/api/v1/intelligence/pretrade?asset=nope&sizeUsd=10")).status()).toBe(404);
  expect((await request.get("/api/v1/intelligence/portfolio?address=0xabc")).status()).toBe(400);
});

test("P4 mobile 390: portfolio and pre-trade render", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/portfolio");
  await expect(page.getByTestId("portfolio-intel")).toBeVisible();
  await page.getByTestId("portfolio-intel").scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/mobile-390-portfolio-intel.png` });
  await page.goto("/trade/sol");
  await page.getByTestId("pretrade-check").locator("summary").click();
  await page.getByTestId("pretrade-run").click();
  await expect(page.getByTestId("pretrade-check").getByText("Pre-trade check: buy SOL")).toBeVisible({ timeout: 60_000 });
  await page.getByTestId("pretrade-check").scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/mobile-390-pretrade-sol.png` });
});

for (const vp of [{ name: "desktop-1440", width: 1440, height: 900 }, { name: "mobile-390", width: 390, height: 844 }]) {
  test(`P3 latest insight card on Overview (${vp.name}): attributed, dated in IST, explicit status otherwise`, async ({ page }) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto("/intelligence/asset/sol");
    const card = page.getByTestId("latest-insight");
    await expect(card).toBeVisible();
    await expect(card.getByTestId("latest-insight-attribution")).toHaveText("by CoinGecko");
    // Either a real insight (title, IST time, age) or an explicit availability status. Never silently hidden.
    await expect(card.getByTestId("latest-insight-title").or(card.getByTestId("latest-insight-status"))).toBeVisible({ timeout: 60_000 });
    if (await card.getByTestId("latest-insight-title").isVisible()) {
      await expect(card.getByTestId("latest-insight-time")).toContainText(/IST · \d+[smhd] ago/);
      await expect(card).toContainText(/not AXIOR analysis/);
    }
    await page.screenshot({ path: `${SHOTS}/${vp.name}-latest-insight.png` });
    await card.getByTestId("latest-insight-see-all").click();
    await expect(page.getByLabel("Research sections").getByRole("tab", { name: "News" })).toHaveAttribute("aria-selected", "true");
    expect(errors).toEqual([]);
  });
}
