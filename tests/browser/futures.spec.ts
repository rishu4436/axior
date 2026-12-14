import { expect, test, type Page } from "@playwright/test";

// Synthetic observations exercise the entire demo workflow with no wallet or provider quota.
async function feeds(page: Page, stale = false) {
  const writes: string[] = [];
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (request.method() !== "GET") {
      writes.push(pathname);
      return route.abort();
    }
    const now = Date.now();
    const send = (data: unknown) => route.fulfill({ json: { ok: true, data, meta: { source: "test", fetchedAt: now, cacheStatus: stale ? "STALE" : "HIT" } } });
    if (pathname === "/api/v1/health") return send({ coingecko: { plan: "test", ok: true, restricted: [] }, solanaRpc: { ok: true, publicEndpoint: true }, broadcast: { enabled: false, reason: "Local test" } });
    if (pathname === "/api/v1/prices") {
      const observation = (usd: number) => ({ usd, change24h: 0.75, lastUpdatedAt: now - 10_000 });
      return send({ solana: observation(100), bitcoin: observation(50000), ethereum: observation(2000) });
    }
    if (pathname === "/api/v1/perps/markets") {
      const markets = ["SOL", "BTC", "ETH"].map((asset, i) => ({
        asset, markPrice: ["101", "49990", "2010"][i], baseFeeBps: "6", longBorrowRatePerHour: "0.0002", shortBorrowRatePerHour: "0.0001",
        rateCheck: "MATCH", api: { longBorrowRatePercent: "0.02", shortBorrowRatePercent: "0.01" },
        volume24hUsd: "1000000", permissions: { allowIncreasePosition: true, allowDecreasePosition: true },
        maxRequestExecutionSec: "90",
      }));
      return send({ markets, fetchedAt: now, sources: [] });
    }
    if (pathname.startsWith("/api/v1/charts/")) {
      const coinId = pathname.split("/").pop()!;
      const price = { bitcoin: 50000, ethereum: 2000, solana: 100 }[coinId] ?? 100;
      const candles = Array.from({ length: 48 }, (_, i) => ({
        time: Math.floor(now / 1000) - (48 - i) * 1800,
        open: price, high: price + 2, low: price - 2, close: price + 1,
      }));
      return send({ coinId, days: 1, granularity: "30m", candles, prices: [] });
    }
    if (pathname === "/api/v1/execution/targets") {
      return send({ mainnet: { simulate: true, sign: false, broadcast: false, reason: "Local test", maxTxUsd: "100",
        perps: { open: false, close: false, minCollateralUsd: 10, maxCollateralUsd: "100", maxLeverage: 20, reason: "Local test" } },
        fork: { available: false, reason: "Local test" } });
    }
    return route.fulfill({ status: 503, json: { ok: false, error: { code: "TEST_OFFLINE", message: "Outside fixture" } } });
  });
  return writes;
}

test("futures: switch markets, open a BTC demo short, reload, close and isolate the Live ticket", async ({ page }) => {
  const writes = await feeds(page);
  await page.goto("/futures");
  const workspace = page.getByTestId("futures-workspace");
  await expect(workspace.getByRole("heading", { name: "SOL-PERP order" })).toBeVisible();
  await workspace.getByRole("link", { name: /^BTC\s*-PERP$/ }).click();
  await expect(workspace.getByRole("heading", { name: "BTC-PERP order" })).toBeVisible();
  await expect(workspace.getByRole("img", { name: "Price chart" }).locator("canvas").first()).toBeVisible();
  await expect(workspace).toContainText("$49,990.00");
  await expect(workspace).toContainText("$50,000.00");
  const ticket = workspace.getByTestId("futures-paper-ticket");
  await expect(workspace.getByTestId("perps-ticket")).toHaveCount(0);
  await ticket.getByRole("button", { name: "Short", exact: true }).click();
  await ticket.getByLabel("Collateral (USDC)").fill("250");
  await ticket.getByRole("button", { name: "5×", exact: true }).click();
  await ticket.getByLabel("Take profit").fill("44000");
  await ticket.getByLabel("Stop loss").fill("52500");
  await expect(ticket).toContainText("$1,250.00");
  await ticket.getByRole("button", { name: "Short BTC-PERP · Demo" }).click();
  const positions = workspace.getByTestId("futures-positions");
  await expect(positions).toContainText("Short · 5×");
  await page.reload();
  await expect(positions).toContainText("$44,000.00");
  await expect(positions).toContainText("$52,500.00");
  await positions.getByRole("button", { name: /Close BTC short/ }).click();
  await positions.getByRole("button", { name: /History/ }).click();
  await expect(positions).toContainText("Net P&L");
  await expect(positions).toContainText("Closed");
  const mode = page.getByRole("radiogroup", { name: "Trading mode" });
  await mode.getByRole("radio", { name: "Live" }).click();
  await expect(ticket).toHaveCount(0);
  await expect(workspace.getByTestId("perps-ticket")).toBeVisible();
  await expect(workspace.getByTestId("perps-prepare-btn")).toBeDisabled();
  await mode.getByRole("radio", { name: "Demo" }).click();
  await expect(workspace.getByTestId("perps-ticket")).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("futures: a stale response blocks demo entry and the ETH workspace fits a phone", async ({ page }) => {
  const writes = await feeds(page, true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/futures?market=ETH");
  const workspace = page.getByTestId("futures-workspace");
  await expect(workspace.getByText(/CoinGecko reference missing or stale/)).toBeVisible();
  await expect(workspace.getByRole("button", { name: "Long ETH-PERP · Demo" })).toBeDisabled();
  expect(await workspace.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(writes).toEqual([]);
});
