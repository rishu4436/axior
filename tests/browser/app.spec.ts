import { test, expect, type Page } from "@playwright/test";

const SHOTS = "docs/screenshots";

function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    // Vercel preview deployments inject the vercel.live feedback widget; our CSP correctly blocks it. Not app code.
    if (m.type() === "error" && !/Failed to load resource|429|402/.test(m.text()) && !/vercel\.live\//.test(m.text())) errors.push(`console: ${m.text()}`);
  });
  return errors;
}


test("markets: crypto table loads with live CoinGecko data", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/markets?tab=crypto");
  await expect(page.getByRole("heading", { name: "Markets" })).toBeVisible();
  await expect(page.locator("tbody tr").first()).toBeVisible();
  expect(await page.locator("tbody tr").count()).toBeGreaterThan(20);
  await page.screenshot({ path: `${SHOTS}/desktop-1440-markets.png` });
  expect(errors).toEqual([]);
});

test("markets: long-tail tab shows pools with quality flags", async ({ page }) => {
  await page.goto("/markets?tab=longtail");
  // Keyless onchain access can be refused from some networks (e.g. shared CI IPs).
  // Either real pools render, or the UI must say so honestly (never an empty table).
  const table = page.getByText("Quality score is a transparent heuristic");
  const restricted = page.getByRole("alert").filter({ hasText: "Unavailable on current data plan" });
  await expect(table.or(restricted)).toBeVisible();
  if (await table.isVisible()) await expect(page.locator("tbody tr").first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/desktop-1440-markets-longtail.png` });
});

test("trade terminal: demo spot market buy creates fill + ledger entries", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/trade/sol");
  await expect(page.getByRole("heading", { name: /SOL \/ USDC/ })).toBeVisible();
  await expect(page.getByRole("img", { name: "Price chart" }).locator("canvas").first()).toBeVisible();
  // Wait for a reference price before trading.
  await expect(page.getByText("Reference price").locator("..").getByText(/\$\d/)).toBeVisible();
  await page.getByPlaceholder("0.0", { exact: true }).fill("2");
  await page.getByRole("button", { name: /^Buy SOL · Demo$/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Demo buy filled" })).toBeVisible();
  await page.getByRole("tab", { name: /Fills/ }).click();
  await expect(page.locator("td", { hasText: "coingecko:simple/price" }).first()).toBeVisible();
  await page.getByRole("tab", { name: /Ledger/ }).click();
  await expect(page.getByText("TRADE_DEBIT").first()).toBeVisible();
  await page.getByRole("tab", { name: /Positions/ }).click();
  await page.screenshot({ path: `${SHOTS}/desktop-1440-trade-demo.png` });
  expect(errors).toEqual([]);
});

test("trade terminal: demo limit order rests as open order", async ({ page }) => {
  await page.goto("/trade/sol");
  await expect(page.getByText("Reference price").locator("..").getByText(/\$\d/)).toBeVisible();
  await page.getByRole("radio", { name: "Limit" }).click();
  await page.getByLabel("Limit price (USDC)").fill("1");
  await page.getByPlaceholder("0.0", { exact: true }).fill("1");
  await page.getByRole("button", { name: /Place limit SOL/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Demo limit buy placed" })).toBeVisible();
  await page.getByRole("tab", { name: /Open orders/ }).click();
  await expect(page.getByRole("button", { name: "Cancel" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).first().click();
  await expect(page.getByText("No open demo orders")).toBeVisible();
});

test("trade terminal: demo perp opens with liquidation estimate and chart lines", async ({ page }) => {
  await page.goto("/trade/sol");
  await page.getByRole("radio", { name: "Perp (sim)" }).click();
  await page.getByLabel("Collateral (USDC)").fill("500");
  await expect(page.getByText("Est. liquidation").locator("..").getByText(/\$\d/)).toBeVisible();
  await page.getByRole("button", { name: /Long SOL-PERP · Demo/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Demo long opened" })).toBeVisible();
  await page.getByRole("tab", { name: /Positions/ }).click();
  await expect(page.getByText("SOL-PERP").first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/desktop-1440-trade-perp.png` });
});

test("trade terminal: live mode fetches a real Jupiter quote with true-cost breakdown", async ({ page }) => {
  await page.goto("/trade/sol");
  await page.getByRole("radiogroup", { name: "Trading mode" }).getByRole("radio", { name: "Live" }).click();
  await expect(page.getByText("Jupiter Swap V2 quote")).toBeVisible();
  await page.getByPlaceholder("0.0", { exact: true }).fill("25");
  await expect(page.getByText("Minimum received")).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText("True cost")).toBeVisible();
  // Without a wallet, the execution panel offers no signing at all (prepare/simulate needs a connected wallet).
  await expect(page.getByText(/Connect a Solana wallet to prepare/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Sign with/ })).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/desktop-1440-trade-live-quote.png` });
  // Return to demo for later tests.
  await page.getByRole("radiogroup", { name: "Trading mode" }).getByRole("radio", { name: "Demo" }).click();
});

test("tokenized equity terminal (NVDAx)", async ({ page }) => {
  await page.goto("/trade/nvdax");
  await expect(page.getByText("Tokenized equity").first()).toBeVisible();
  await expect(page.getByText("NASDAQ:NVDA").first()).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/desktop-1440-trade-nvdax.png` });
});

for (const [path, name] of [["/rwa", "rwa"], ["/portfolio", "portfolio"], ["/funding", "funding"], ["/status", "status"], ["/settings", "settings"], ["/earn", "earn"], ["/strategies", "strategies"], ["/intelligence", "intelligence"]] as const) {
  test(`page renders: ${path}`, async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto(path);
    await expect(page.locator("main h1").first()).toBeVisible();
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${SHOTS}/desktop-1440-${name}.png` });
    expect(errors).toEqual([]);
  });
}

test("earn & borrow: live Jupiter Lend + Kamino markets, xStock collateral, capacity math", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/earn");
  await expect(page.getByTestId("borrow-table").locator("tbody tr").first()).toBeVisible();
  await page.getByTestId("xstock-only").check();
  const rows = page.getByTestId("borrow-table").locator("tbody tr");
  await expect(rows.first()).toContainText(/[A-Z]+x/);
  // Kamino xStocks market and Jupiter Lend xStock vaults both appear, from their own APIs
  await expect(page.getByTestId("borrow-table")).toContainText("Kamino");
  await expect(page.getByTestId("borrow-table")).toContainText("Jupiter Lend");
  await page.locator('[data-market="jupiter-lend:80"]').click();
  await page.getByTestId("col-qty").fill("2");
  await page.getByTestId("debt-qty").fill("50");
  const cap = page.getByTestId("capacity");
  await expect(cap).toContainText("Liquidation price");
  await expect(cap).toContainText("Health");
  await page.screenshot({ path: `${SHOTS}/desktop-1440-earn-borrow-detail.png` });
  await page.getByRole("radiogroup", { name: "View" }).getByRole("radio", { name: "Earn" }).click();
  await expect(page.getByTestId("earn-table")).toContainText("jlUSDC");
  expect(errors).toEqual([]);
});

test("demo: simulated leveraged buy on a Jupiter Lend vault snapshot; loan shows health and liquidation; close returns collateral", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/earn?collateral=SOL");
  await page.locator('[data-market="jupiter-lend:1"]').click();
  const panel = page.getByTestId("demo-loan");
  await expect(panel).toBeVisible();
  await panel.getByLabel("Demo equity").fill("500");
  await panel.getByLabel("Demo leverage").fill("2");
  await panel.getByTestId("demo-lever").click();
  await expect(panel.getByRole("status")).toContainText("Opened 2× SOL");
  const loans = panel.getByTestId("demo-loans");
  await expect(loans.locator("tbody tr")).toHaveCount(1);
  await expect(loans).toContainText("$500.00");
  await page.screenshot({ path: `${SHOTS}/desktop-1440-demo-leveraged.png` });
  await page.goto("/portfolio");
  await expect(page.getByText("Simulated loans (net)")).toBeVisible();
  await page.goto("/earn?collateral=SOL");
  await page.locator('[data-market="jupiter-lend:1"]').click();
  await page.getByTestId("demo-loans").getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("demo-loan").getByRole("status")).toContainText("collateral returned");
  await expect(page.getByTestId("demo-loans")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("strategy lab: CoinGecko backtest after costs, next-bar fills, replay, report, rebalance, confirm-to-run demo execution", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/strategies");
  const report = page.getByTestId("report-table");
  await expect(report).toContainText("Out-of-sample", { timeout: 30_000 });
  await expect(page.getByTestId("equity-chart")).toBeVisible();
  // trend preset on SOL: every fill row says when it was decided (the bar before)
  await expect(page.getByTestId("rules-summary")).toContainText("SMA(20) crosses above SMA(50)");
  const fills = page.getByTestId("fills-table");
  if (await fills.count()) await expect(fills).toContainText("decided");
  await page.screenshot({ path: `${SHOTS}/desktop-1440-strategy-lab.png` });
  // replay moves the state back in time
  const before = await page.getByTestId("replay-state").textContent();
  await page.locator("#replay").fill("60");
  await expect(page.getByTestId("replay-state")).not.toHaveText(before ?? "");
  // rebalance across SOL + JUP
  await page.getByRole("radio", { name: "Rebalance" }).click();
  await expect(page.getByTestId("rebalance-weights")).toContainText("JUP");
  await expect(page.getByTestId("fills-table")).toContainText("initial allocation", { timeout: 30_000 });
  expect(Number((await page.getByTestId("report-fees").textContent())!.replace(/[$,]/g, ""))).toBeGreaterThan(0);
  // DCA every day always has a pending scheduled buy → plan → confirm → demo order
  await page.getByRole("radio", { name: "DCA" }).click();
  await page.getByLabel("DCA every").fill("1");
  await expect(page.getByTestId("pending-signal")).toContainText("Scheduled buy");
  await page.getByTestId("strategy-demo-run").click();
  await expect(page.getByTestId("strategy-demo").getByRole("status")).toContainText("Executed 1 demo order");
  expect(errors).toEqual([]);
});

test("protection: a 20× demo perp raises a deterministic liquidation alert in the bell and the protection center; held scope is personalised", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/trade/sol");
  await page.getByRole("radio", { name: "Perp (sim)" }).click();
  await page.locator('input[type="range"]').first().fill("20");
  await page.getByLabel("Collateral (USDC)").fill("200");
  await expect(page.getByText("Est. liquidation").locator("..").getByText(/\$\d/)).toBeVisible();
  await page.getByRole("button", { name: /Long SOL-PERP · Demo/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Demo long opened" })).toBeVisible();
  await page.getByTestId("alerts-bell").click();
  const menu = page.getByTestId("alerts-menu");
  await expect(menu.locator('[data-alert="LIQUIDATION_RISK"][data-severity="critical"]')).toContainText("from liquidation");
  await page.keyboard.press("Escape");
  await page.goto("/intelligence");
  const pc = page.getByTestId("protection-center");
  await expect(pc.getByTestId("active-alerts")).toContainText("from liquidation");
  await expect(pc.getByTestId("monitor-scope")).toContainText("SOL");
  await expect(pc.getByTestId("alert-history")).toContainText("raised");
  await expect(pc.getByTestId("channels")).toContainText("Not configured");
  await page.screenshot({ path: `${SHOTS}/desktop-1440-protection.png`, fullPage: false });
  expect(errors).toEqual([]);
});

test("perps + true cost: Jupiter Perps markets cross-checked on-chain; spot vs lend vs perps comparison", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/funding");
  const t = page.getByTestId("perps-markets");
  await expect(t).toBeVisible();
  await expect(t.locator("tr[data-perp]")).toHaveCount(3);
  await expect(t.locator("tr[data-perp='SOL']")).toContainText("%/h");
  await expect(page.getByTestId("perps-prepare")).toContainText("Connect a Solana wallet to prepare");
  const cost = page.getByTestId("true-cost-panel").last();
  await cost.getByTestId("cost-compare").click();
  const table = cost.getByTestId("cost-table");
  await expect(table.locator("tr[data-strategy]")).toHaveCount(3, { timeout: 60_000 });
  await expect(cost.getByTestId("cost-total-perp")).toContainText("$");
  await expect(cost.getByTestId("cost-best")).toContainText("Lowest estimated 7-day cost");
  await table.locator("tr[data-strategy='perp'] button").click();
  await expect(table).toContainText("Open fee (6 bps of size)");
  await expect(table).toContainText("known");
  await expect(cost.getByTestId("refinancing")).toContainText(/saves|costs|Unavailable/);
  await page.screenshot({ path: `${SHOTS}/desktop-1440-perps-true-cost.png`, fullPage: true });
  expect(errors).toEqual([]);
});

test("rwa: issuer, on-chain controls, collateral eligibility; premium is shown when the Pyth reference is fresh, otherwise an explicit STALE/MISSING/MARKET_CLOSED reason", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/rwa");
  await expect(page.getByTestId("rwa-table")).toContainText("LTV");
  await page.getByTestId("rwa-table").locator("tr", { hasText: "NVDAX" }).first().click();
  const intel = page.getByTestId("rwa-intel-nvdax");
  await expect(intel).toBeVisible();
  await expect(intel.getByTestId("rwa-collateral")).toContainText("Jupiter Lend");
  // Either a premium (fresh reference during US hours) or an explicit blocked reason, never a silent number.
  const blocked = await intel.getByTestId("premium-reason").count();
  if (blocked) await expect(intel.getByTestId("premium-reason")).toContainText(/STALE|MISSING|MARKET_CLOSED|NOT_ENTITLED/);
  else await expect(intel.getByTestId("premium-value")).toHaveText(/^[+-]?\d/);
  await intel.getByText("On-chain controls (Token-2022)").click();
  await expect(intel).toContainText("Permanent delegate");
  await intel.getByText(/Issuer: Backed Assets \(JE\) Limited/).click();
  await page.screenshot({ path: `${SHOTS}/desktop-1440-rwa-intel.png` });
  await intel.getByText("Inspect borrowing capacity").click();
  await expect(page).toHaveURL(/\/earn\?collateral=/);
  await expect(page.getByTestId("borrow-table")).toContainText("NVDAx");
  expect(errors).toEqual([]);
});

test("command palette opens with Ctrl+K and navigates", async ({ page }) => {
  await page.goto("/markets");
  await expect(page.locator("tbody tr").first()).toBeVisible();
  // The Ctrl+K listener is attached in a client effect. Wait until the search
  // control is interactive so we don't press the shortcut before hydration.
  const search = page.getByRole("button", { name: "Search markets and commands" });
  await expect(search).toBeVisible();
  await search.click();
  await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Command palette" })).toBeHidden();
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();
  await page.keyboard.type("nvda");
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${SHOTS}/desktop-1440-command-palette.png` });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Command palette" })).toBeHidden();
});

test("light theme renders", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("radio", { name: "Light" }).click();
  await page.goto("/trade/sol");
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${SHOTS}/desktop-1440-trade-light.png` });
  await page.goto("/settings");
  await page.getByRole("radio", { name: "Dark" }).click();
});

test.describe("1280 laptop", () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test("trade at 1280", async ({ page }) => {
    await page.goto("/trade/sol");
    await expect(page.getByRole("img", { name: "Price chart" }).locator("canvas").first()).toBeVisible();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${SHOTS}/desktop-1280-trade.png` });
  });
  for (const p of ["/strategies", "/intelligence", "/earn?collateral=SOL", "/funding"]) {
    test(`no horizontal overflow at 1280: ${p}`, async ({ page }) => {
      await page.goto(p);
      await page.waitForTimeout(2000);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    });
  }
});

test.describe("mobile", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  for (const [path, name] of [["/trade/sol", "trade"], ["/markets", "markets"], ["/rwa", "rwa"], ["/portfolio", "portfolio"], ["/earn", "earn"], ["/strategies", "strategies"], ["/intelligence", "intelligence"], ["/funding", "funding"]] as const) {
    test(`mobile ${path}`, async ({ page }) => {
      await page.goto(path);
      await page.waitForTimeout(2500);
      await page.screenshot({ path: `${SHOTS}/mobile-390-${name}.png`, fullPage: true });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    });
  }
});
