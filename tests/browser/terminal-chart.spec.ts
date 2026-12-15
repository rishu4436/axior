import { expect, test, type Page } from "@playwright/test";

function signalBars(end: number) {
  const candles = Array.from({ length: 60 }, (_, i) => {
    const close = 95 + i * 0.09;
    return {
      time: end - (61 - i) * 900,
      open: close - 0.03,
      close,
      high: i === 41 ? 107 : close + 0.25,
      low: i === 54 ? 99.25 : close - 0.25,
      volume: 10000,
    };
  });
  candles.push({ time: end - 900, open: 100, close: 101, high: 101.2, low: 99.3, volume: 18000 });
  return candles;
}

async function terminal(page: Page, fallback = false, stale = false, setup = false) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url()),
      path = url.pathname,
      now = Date.now();
    const send = (data: unknown) =>
      route.fulfill({ json: { ok: true, data, meta: { fetchedAt: now, source: "fixture", cacheStatus: "HIT" } } });
    if (path.endsWith("/health"))
      return send({
        coingecko: { plan: "test", ok: true, restricted: [] },
        solanaRpc: { ok: true, publicEndpoint: true },
        broadcast: { enabled: false },
      });
    if (path.endsWith("/prices")) return send({ solana: { usd: 100, lastUpdatedAt: now - (stale ? 180_000 : 5000), change24h: 1.4 } });
    if (path.endsWith("/markets/activity")) {
      if (url.searchParams.get("view") === "compare")
        return send([{ id: "bitcoin", samples: 120, correlation: 0.64, spread: 1.5, asOf: now }]);
      return send({
        trades: [{ time: now, buy: true, usd: 100, price: 100, wallet: null, tx: "tx", dex: "Orca" }],
        buyers: 1,
        sellers: 0,
        buyUsd: 100,
        sellUsd: 0,
        threshold: null,
        pool: "SOL / USDC",
      });
    }
    if (path.endsWith("/intelligence/asset/sol")) return send({ findings: [] });
    if (path.endsWith("/intelligence/catalysts/solana")) {
      const time = Math.floor(now / 900000) * 900000 - 120000;
      return send({ checkedAt: now, unavailable: [], updates: [
        { time, title: "Software release · v4.5.0", source: "anza-xyz/agave", url: "https://github.com/anza-xyz/agave/releases/tag/v4.5.0" },
      ] });
    }
    if (path.endsWith("/markets"))
      return send([
        {
          id: "solana",
          symbol: "sol",
          name: "Solana",
          price: 100,
          change24h: 1.4,
          change1h: 0.87,
          change7d: -3,
          high24h: 104,
          low24h: 94,
          volume24h: 1234567890,
          marketCap: 55000000000,
        },
      ]);
    if (path.endsWith("/charts/solana")) {
      const bar = url.searchParams.get("bar");
      if (fallback && bar) return send({ granularity: bar, candles: [], unavailable: "Pool offline" });
      const seconds = bar === "5m" ? 300 : bar ? 900 : 1800;
      const last = Math.floor(now / 1000 / seconds) * seconds;
      const value = (i: number) => 99 + 2 * Math.sin(i / 6) + 0.48 * Math.sin(i * 3.1) + 0.014 * (i - 255) + Math.sin(i * 0.74);
      const candles = Array.from({ length: 300 }, (_, i) => {
        const open = value(i - 1),
          close = value(i);
        return {
          time: last - (299 - i) * seconds,
          open,
          close,
          high: Math.max(open, close) + 0.3,
          low: Math.min(open, close) - 0.2,
          ...(bar ? { volume: 10000 + ((i * 5567) % 13000) } : {}),
        };
      });
      return send({
        coinId: "solana",
        granularity: bar ?? "30m",
        seconds,
        source: bar ? "onchain" : "global",
        candles: setup && bar === "15m" ? signalBars(last) : candles,
        volume24hSeries: [{ time: last, value: 9000000 }],
      });
    }
    return route.fulfill({ status: 503, json: { ok: false, error: { code: "TEST_OFFLINE", message: "Outside fixture" } } });
  });
  await page.goto(setup ? "/trade/sol?review=plan" : "/trade/sol");
  await expect(page.getByRole("img", { name: "Price chart" }).locator("canvas").first()).toBeVisible();
  return errors;
}
async function capture(page: Page, name: string) {
  if (process.env.AXIOR_CAPTURE) await page.screenshot({ path: process.env.AXIOR_CAPTURE + "/" + name + ".png" });
}

test("BabyGecko separates observed and replayed setups and matches a timed project release", async ({ page }) => {
  const errors = await terminal(page, false, false, true);
  await expect(page.getByTestId("plan-review")).toBeVisible();
  await page.getByTestId("open-intelligence").click();
  const record = page.getByTestId("track-record");
  await expect(record).toContainText("1 observed");
  const move = page.getByTestId("move-evidence");
  await expect(move).toContainText("Unusual price move");
  await expect(move).toContainText("During the candle");
  await expect(move).toContainText("do not establish");
  await expect(page.getByTestId("primary-updates").getByRole("link")).toHaveAttribute("href", "https://github.com/anza-xyz/agave/releases/tag/v4.5.0");
  await record.getByRole("button", { name: /Setup track record/ }).click();
  await expect(record).toContainText("Watching · Long");
  await record.getByRole("button", { name: "Historical replay" }).click();
  await expect(record).toContainText("Simulated from 0 earlier closes");
  await page.goto("/trade/sol");
  await expect(page.getByRole("img", {name: "Price chart"}).locator("canvas").first()).toBeVisible();
  if (!await record.isVisible()) await page.getByTestId("open-intelligence").click();
  await expect(record).toContainText("1 observed");
  expect(errors).toEqual([]);
});

test("one click shows chart checks, daily context and sourced news without changing an order", async ({page})=>{
  const errors = await terminal(page);
  await page.route("**/intelligence/market-context/solana", route => route.fulfill({ json:{ ok:true, data:{
    market:[], via:"CoinGecko", newsAt:Date.now(),news:[{title:"Test protocol upgrade",url:"https://www.coindesk.com/test",source:"CoinDesk",time:Date.now()-10000}]
  }}}));
  await page.route("**/intelligence/babygecko/sol?*",route=>route.fulfill({json:{ok:true,data:{
    asset:{id:"sol",symbol:"SOL",coingeckoId:"solana"},profile:"major",statements:[],sections:["overview"],alertStatus:[],alerts:[],latest:[],
    generatedAt:new Date().toISOString(),findings:[{id:"sol-levels",title:"Daily levels",kind:"technicals.levels",availability:"AVAILABLE",sources:[],caveats:[],value:{
      to:new Date(Date.now()-3600000).toISOString(),close:100,lookbackBars:120,
      supports:[{low:96,high:97,distancePct:-3,touches:2}],resistances:[{low:107,high:108,distancePct:7,touches:3}],
      breakout:{trigger:109},invalidation:{trigger:95},
    }}],
  }}}));
  await page.getByLabel("Quantity (SOL)").fill("2");
  await page.getByTestId("open-intelligence").click();
  const report = page.getByTestId("pro-brief");
  await expect(report.locator('[data-section="setup"]')).toContainText("15m");
  await expect(report).toContainText("Between zones");
  await expect(report).toContainText("Resistance");
  await expect(report).toContainText("Support");
  await expect(report.getByText("Test protocol upgrade")).toHaveAttribute("href","https://www.coindesk.com/test");
  await expect(report).toContainText("Upcoming events");
  await report.getByRole("button",{name:"Set daily alerts"}).click();
  await expect(report.getByRole("button",{name:"Stop daily alerts"})).toBeVisible();
  await page.getByTestId("babygecko-tab-chat").click();
  await page.getByTestId("babygecko-collapse").click();
  await page.getByTestId("babygecko-mini").click();
  await expect(report).toBeVisible();
  await expect(page.getByLabel("Quantity (SOL)")).toHaveValue("2");
  expect(errors).toEqual([]);
});
test("spot chart keeps the canvas for studies, restores drawings and previews risk without placing an order", async ({ page }) => {
  const errors = await terminal(page);
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  const chart = page.getByRole("img", { name: "Price chart" });
  await expect(page.locator(".chart-readout")).toContainText("RVOL");
  await capture(page, "base");
  await page.getByRole("radio", { name: "5m", exact: true }).click();
  await expect(page.locator(".chart-readout")).toContainText("5m candles");
  await chart.evaluate((node) => node.setAttribute("data-original", "true"));
  await btn("Indicators").click();
  for (const name of ["EMA 9", "VWAP", "RSI 14", "MACD 12,26,9"])
    await page.getByRole("group", { name: "Chart studies" }).getByRole("button", { name, exact: true }).click();
  await btn("Close chart menu").click();
  await expect(chart).toHaveAttribute("data-original", "true");
  await capture(page, "studies");
  await btn("Horizontal line").click();
  await chart.click({ position: { x: 104, y: 72 } });
  await expect(btn("Undo drawing")).toBeEnabled();
  await page.reload();
  await expect(btn("Undo drawing")).toBeEnabled();
  await btn("Undo drawing").click();
  await expect(btn("Undo drawing")).toBeDisabled();
  await page.getByLabel("Quantity (SOL)").fill("2");
  await expect(page.locator(".pro-legend")).toContainText("Demo fill");
  await btn("Plan").click();
  const summary = page.locator(".pro-summary");
  await expect(summary).toContainText("Target P&L");
  const before = await summary.textContent();
  await btn("Move plan stop").press("ArrowUp");
  await expect(summary).not.toHaveText(before!);
  await capture(page, "plan");
  await btn("Close plan").click();
  await expect(page.getByLabel("Quantity (SOL)")).toHaveValue("2");
  expect(errors).toEqual([]);
});
test("mobile global fallback labels its real interval and excludes rolling volume", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await terminal(page, true);
  await expect(page.locator(".chart-readout")).toContainText("30m candles");
  await expect(page.locator(".chart-readout")).not.toContainText("Vol");
  await capture(page, "mobile");
  await page.getByRole("button", { name: "Indicators", exact: true }).click();
  await expect(page.getByRole("button", { name: "VWAP", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Close chart menu" }).click();
  await page.getByRole("button", { name: "Chart data source" }).click();
  await expect(page.getByText("Pool offline")).toBeVisible();
  await page.getByRole("region", { name: "Chart settings" }).getByRole("button", { name: "5m", exact: true }).click();
  await expect(page.getByTestId("chart-unavailable")).toHaveText("Pool offline");
  await page.getByRole("button", { name: "Use global 30m" }).click();
  await expect(page.locator(".chart-readout")).toContainText("30m candles");
  expect(errors).toEqual([]);
});

test("stale marks block demo fills while trades and benchmark tabs remain accessible", async ({ page }) => {
  const errors = await terminal(page, false, true);
  await page.getByLabel("Quantity (SOL)").fill("1");
  await expect(page.getByRole("button", { name: "Buy SOL · Demo" })).toBeDisabled();
  await expect(page.getByText(/Waiting for a fresh CoinGecko price/)).toBeVisible();
  await expect(page.locator(".pro-legend")).not.toContainText("Demo fill");
  await page.getByRole("tab", { name: "Trades", exact: true }).click();
  await expect(page.getByText("SOL / USDC only")).toBeVisible();
  await expect(page.getByRole("cell", { name: "Orca" })).toBeVisible();
  await page.getByRole("tab", { name: "Market", exact: true }).click();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(page.getByText("7d correlation 0.64")).toBeVisible();
  expect(errors).toEqual([]);
});

test("BabyGecko explains generated levels, resizes risk and separates manual changes", async ({ page }) => {
  const errors = await terminal(page, false, false, true);
  const panel = page.getByTestId("plan-review");
  await expect(panel).toContainText("Support bounce · Long");
  for (const reason of [
    "Confirmation close",
    "0.5 ATR buffer",
    "0.1 ATR before resistance",
    "risk budget",
    "1.80× volume",
    "after costs",
  ])
    await expect(panel).toContainText(reason);
  await expect(page.getByRole("button", { name: "Move plan entry" })).toContainText("$101");
  const summary = page.locator(".pro-summary");
  await expect(summary).toContainText("Risk $10");
  await capture(page, "gecko-ready");
  await panel.getByLabel("Risk budget").fill("0.5");
  await expect(summary).toContainText("Risk $5");
  await page.getByRole("button", { name: "Close chart menu" }).click();
  await page.getByRole("button", { name: "Move plan stop" }).press("ArrowUp");
  await expect(page.getByText(/Manual edit/)).toBeVisible();
  await expect(summary).not.toContainText("Why?");
  await expect(page.getByLabel("Quantity (SOL)")).toHaveValue("");
  await page.getByRole("radio", { name: "5m", exact: true }).click();
  await expect(page.getByRole("button", { name: "Move plan stop" })).toHaveCount(0);
  expect(errors).toEqual([]);
});
test("BabyGecko refuses unconfirmed setups and explains the failed checks in chat", async ({ page }) => {
  const errors = await terminal(page);
  await page.getByRole("button", { name: "Generate plan with BabyGecko" }).click();
  await expect(page.getByTestId("plan-review")).toContainText("No valid setup");
  await expect(page.getByRole("button", { name: "Move plan entry" })).toHaveCount(0);
  await capture(page, "gecko-wait");
  await page.getByRole("button", { name: "Close chart menu" }).click();
  await page.getByTestId("babygecko-mini").click();
  await page.getByTestId("babygecko-tab-chat").click();
  const input = page.getByTestId("bg-chat-input");
  await input.fill("Generate a plan for SOL");
  await input.press("Enter");
  const answer = page.getByTestId("bg-chat-answer").last();
  await expect(answer).toContainText("No valid setup");
  await expect(answer).toContainText("Participation");
  await expect(page.getByRole("button", { name: "Move plan entry" })).toHaveCount(0);
  expect(errors).toEqual([]);
});
test("BabyGecko shows missing volume on a phone without inventing levels", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors = await terminal(page, true);
  await page.getByRole("button", { name: "Generate plan with BabyGecko" }).click();
  await expect(page.getByTestId("plan-review")).toContainText("no per-candle volume");
  await expect(page.getByRole("button", { name: "Move plan stop" })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await capture(page, "gecko-phone");
  expect(errors).toEqual([]);
});

test("BabyGecko retires chart levels when the feed ages out", async ({ page }) => {
  await page.clock.install();
  const errors = await terminal(page, false, false, true);
  const review = page.getByTestId("plan-review");
  await expect(review).toContainText("Support bounce · Long");
  await page.clock.fastForward(310_000);
  await expect(review).toContainText("Review expired");
  await expect(page.getByRole("button", { name: "Move plan entry" })).toHaveCount(0);
  await review.getByRole("button", { name: "Recheck" }).click();
  await expect(review).toContainText("The chart feed is stale or its timestamp is missing.");
  expect(errors).toEqual([]);
});
