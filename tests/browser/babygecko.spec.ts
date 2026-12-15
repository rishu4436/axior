import { test, expect, type Page } from "@playwright/test";

/** Screenshots go to AXIOR_SHOTS_DIR when set (release evidence), else docs/screenshots/babygecko. */
const SHOTS = process.env.AXIOR_SHOTS_DIR ?? "docs/screenshots/babygecko";
const ASSETS = ["sol", "bonk", "nvdax"] as const;
test.describe.configure({ timeout: 300_000 });

async function fresh(page: Page) {
  await page.addInitScript(() => { if (!sessionStorage.getItem("bg-init")) { localStorage.removeItem("axior:babygecko:v1"); localStorage.removeItem("axior:v1"); sessionStorage.setItem("bg-init", "1"); } });
}

test("BabyGecko API: every tab returns real findings with sources, or explicit availability", async ({ request }) => {
  const get = (q: string) => request.get(`/api/v1/intelligence/babygecko/${q}`, { timeout: 120_000 });
  const tabs = ["brief", "levels", "news", "onchain", "events"];
  const [rs, nvR, bonkR, usdcR] = await Promise.all([Promise.all(tabs.map((t) => get(`sol?tab=${t}`))), get("nvdax?tab=brief"), get("bonk?tab=brief"), get("usdc?tab=levels")]);
  for (const r of rs) {
    expect(r.status()).toBe(200);
    expect(r.headers()["cache-control"]).toContain("public"); // Vercel consumes s-maxage at the edge
    const d = (await r.json()).data;
    expect(d.asset.symbol).toBe("SOL");
    expect(d.findings.length).toBeGreaterThan(0);
    for (const f of d.findings) expect(typeof f.availability).toBe("string");
    for (const s of d.statements) { expect(s.source.endpoint).toBeTruthy(); expect(s.findingId).toBeTruthy(); }
  }
  const nv = (await nvR.json()).data;
  expect(nv.profile).toBe("tokenized_equity");
  expect(nv.sections[0]).toBe("rwa");
  expect((await bonkR.json()).data.profile).toBe("memecoin");
  const usdc = (await usdcR.json()).data;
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

const MUTATION = /\/api\/v1\/(execution|transactions|lending\/prepare|perps\/prepare|qa\/)/;

test.describe("desktop 1440", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  for (const id of ASSETS) {
    test(`launcher, dock and views on ${id}`, async ({ page }) => {
      await fresh(page);
      await page.goto(`/trade/${id}`);
      // Default collapsed: logo launcher in the lower-right safe slot, never auto-expanded.
      const mini = page.getByTestId("babygecko-mini");
      await expect(mini).toBeVisible();
      await expect(page.getByTestId("babygecko")).toHaveCount(0);
      const lb = await mini.boundingBox();
      expect(lb!.width).toBeGreaterThanOrEqual(44);
      // The launcher sits in the reserved band below the order controls, not over the Buy/Sell button.
      const buy = await page.getByRole("complementary", { name: "Order entry" }).getByRole("button", { name: /· Demo$/ }).first().boundingBox();
      if (buy) expect(lb!.y).toBeGreaterThan(buy.y + buy.height);
      await page.waitForTimeout(1500);
      await page.screenshot({ path: `${SHOTS}/desktop-1440-${id}-collapsed.png` });
      await mini.click();
      const panel = page.getByTestId("babygecko");
      await expect(panel).toHaveAttribute("data-mode", "brief");
      await expect(panel).toHaveAttribute("data-docked", "true");
      await expect(page.getByTestId("babygecko-context")).toContainText("/ USDC");
      await expect(page.getByTestId("babygecko-footer")).toContainText("Powered by CoinGecko & AXIOR Intelligence");
      await expect(page.getByTestId("babygecko-brief").locator("[data-section]").first()).toBeVisible({ timeout: 90_000 });
      const box = await panel.boundingBox(), ticket = await page.getByRole("complementary", { name: "Order entry" }).boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(ticket!.x + ticket!.width - 1); // reflows beside, never covers the order controls
      expect(box!.width).toBeGreaterThanOrEqual(320);
      for (const t of ["levels", "news", "onchain", "risk", "events"]) {
        await page.getByTestId(`babygecko-tab-${t}`).click();
        await expect(page.getByTestId("babygecko-loading")).toHaveCount(0, { timeout: 90_000 });
      }
      await page.getByTestId("babygecko-tab-brief").click();
      await page.screenshot({ path: `${SHOTS}/desktop-1440-${id}-brief.png` });
      await page.getByTestId("babygecko-expand").click();
      await expect(panel).toHaveAttribute("data-mode", "deep");
      await expect(page.getByTestId("babygecko-evidence")).toBeVisible();
      await page.getByTestId("babygecko-collapse").click();
      await expect(mini).toBeVisible();
      await page.reload();
      await expect(page.getByTestId("babygecko-mini")).toBeVisible();
    });
  }

  test("chat: deterministic commands draw zones, refuse trades, and never call mutation endpoints", async ({ page }) => {
    const mutations: string[] = [];
    page.on("request", (r) => { if (MUTATION.test(r.url()) || (r.method() !== "GET" && r.url().includes("/api/"))) mutations.push(`${r.method()} ${r.url()}`); });
    await fresh(page);
    await page.goto("/trade/sol");
    await page.getByTestId("babygecko-mini").click();
    await page.getByTestId("babygecko-tab-chat").click();
    const input = page.getByTestId("bg-chat-input");
    await input.fill("draw SOL support and resistance");
    await input.press("Enter");
    const ans = page.getByTestId("bg-chat-answer").last();
    await expect(ans).toBeVisible({ timeout: 90_000 });
    // Either zones were drawn from real levels, or the honest unavailability reason is shown (keyless previews).
    await expect(page.getByTestId("chart-bg-overlay").or(page.getByTestId("bg-chat-note").filter({ hasText: /unavailable|No zones|rate limit/i }).first())).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: `${SHOTS}/desktop-1440-chat-zones.png` });
    if (await page.getByTestId("chart-bg-overlay").count()) {
      // detectZones V1: every drawn nearest zone states its evidence (state, independent touches, relative strength), never a probability.
      await expect(ans).toContainText(/(confirmed|provisional|broken)[^.]*independent touch/);
      await expect(ans).not.toContainText(/chance|probability of/i);
      await page.getByTestId("chart-bg-overlay-clear").click();
      await expect(page.getByTestId("chart-bg-overlay")).toHaveCount(0);
    }
    await input.fill("buy 10 SOL with 5x leverage");
    await input.press("Enter");
    await expect(page.getByTestId("bg-chat-answer").last()).toContainText(/read-only/i, { timeout: 90_000 });
    await input.fill("RSI");
    await input.press("Enter");
    await expect(page.getByRole("button", { name: "RSI 14" })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    await input.fill("show RSI and MACD 1h");
    await input.press("Enter");
    await expect(page.getByRole("button", { name: "MACD 12,26,9" })).toHaveAttribute("aria-pressed", "true", { timeout: 30_000 });
    // The chart switches to its real 1H view (hourly OHLC); without a plan that has it, the chart states why instead of substituting.
    await expect(page.getByTestId("bg-chat-answer").last()).toContainText(/Switched the chart to 1h candles/);
    await expect(page.getByRole("radio", { name: "1H" })).toHaveAttribute("aria-checked", "true");
    await page.screenshot({ path: `${SHOTS}/desktop-1440-chat-macd.png` });
    await input.fill("draw fibonacci");
    await input.press("Enter");
    // Either confirmed-swing Fibonacci levels are drawn from the chart's candles, or the reason none were drawn is stated.
    await expect(page.getByTestId("chart-bg-fib").or(page.getByTestId("bg-chat-note").filter({ hasText: /No valid swing|Fibonacci unavailable|rate limit|Data unavailable/i }).first()).first()).toBeVisible({ timeout: 60_000 });
    if (await page.getByTestId("chart-bg-fib").count()) {
      await expect(page.getByTestId("bg-chat-answer").last()).toContainText(/Retracements: 38\.2%/);
      await page.screenshot({ path: `${SHOTS}/desktop-1440-chat-fib.png` });
      await input.fill("clear babygecko drawings");
      await input.press("Enter");
      await expect(page.getByTestId("chart-bg-fib")).toHaveCount(0, { timeout: 15_000 });
    }
    expect(mutations).toEqual([]);
  });

  test("chat: intraday levels per timeframe are labeled, merged, and never substituted (§5.2/§7.1)", async ({ page, request }) => {
    const mutations: string[] = [];
    page.on("request", (r) => { if (MUTATION.test(r.url()) || (r.method() !== "GET" && r.url().includes("/api/"))) mutations.push(`${r.method()} ${r.url()}`); });
    // API: a supported intraday timeframe returns a real finding or an explicit availability; others are rejected.
    const r4 = await request.get("/api/v1/intelligence/babygecko/sol/levels?tf=4h", { timeout: 120_000 });
    expect(r4.status()).toBe(200);
    const f4 = (await r4.json()).data.finding;
    expect(f4.title).toBe("Key levels (4h)");
    if (f4.value) { expect(f4.value.timeframe).toBe("4h"); expect(f4.method).toMatch(/Closed 4h bars/); }
    else expect(f4.caveats.length).toBeGreaterThan(0);
    expect((await request.get("/api/v1/intelligence/babygecko/sol/levels?tf=15m")).status()).toBe(400);

    await fresh(page);
    await page.goto("/trade/sol");
    await page.getByTestId("babygecko-mini").click();
    await page.getByTestId("babygecko-tab-chat").click();
    const input = page.getByTestId("bg-chat-input");
    await input.fill("draw 2 hour support, 3 hour resistance");
    await input.press("Enter");
    const ans = page.getByTestId("bg-chat-answer").last();
    await expect(ans).toBeVisible({ timeout: 90_000 });
    // Each timeframe is either drawn and labeled, or its unavailability is stated (keyless previews have no hourly candles).
    for (const tf of ["2h", "3h"]) await expect(ans).toContainText(new RegExp(`\\(${tf}\\) on the chart|${tf} levels for SOL are unavailable`), { timeout: 30_000 });
    if (await ans.getByText(/\(2h\) on the chart/).count()) {
      await expect(ans).toContainText(/^2h: Nearest support/m);
      await expect(page.getByTestId("chart-bg-overlay")).toContainText(/2h \+ 3h levels engine|3h \+ 2h levels engine/);
      await page.screenshot({ path: `${SHOTS}/desktop-1440-chat-intraday-levels.png` });
    }
    // Follow-up reuses the prior request on the new timeframe; 4h is available on every CoinGecko plan.
    await input.fill("and on 4h?");
    await input.press("Enter");
    const fu = page.getByTestId("bg-chat-answer").last();
    await expect(fu).toContainText(/Follow-up: read as "support and resistance on 4h"/, { timeout: 90_000 });
    await expect(fu).toContainText(/\(4h\) on the chart|4h levels for SOL are unavailable|rate limit/);
    await input.fill("draw resistance on 15m");
    await input.press("Enter");
    await expect(page.getByTestId("bg-chat-answer").last()).toContainText(/15m resistance is not computed/, { timeout: 30_000 });
    expect(mutations).toEqual([]);
  });

  test("chart: 1H candle view is real hourly OHLC or states why not; 1h resistance draws on it (§5.2/§7.1)", async ({ page, request }) => {
    const r = await request.get("/api/v1/charts/solana?interval=1h", { timeout: 120_000 });
    expect(r.status()).toBe(200);
    const d = (await r.json()).data;
    expect(d.granularity).toBe("1h");
    if (d.candles.length) {
      // Closed, ordered, exactly hourly-spaced candles; nothing invented.
      for (let i = 1; i < d.candles.length; i++) expect(d.candles[i].time - d.candles[i - 1].time).toBeGreaterThanOrEqual(3600);
      expect(d.candles.every((c: { time: number }) => c.time % 3600 === 0)).toBe(true);
    } else expect(d.unavailable).toMatch(/hourly/i);
    expect((await request.get("/api/v1/charts/solana?interval=15m")).status()).toBe(400);

    await fresh(page);
    await page.goto("/trade/sol");
    await page.getByRole("radio", { name: "1H" }).click();
    await expect(page.getByRole("radio", { name: "1H" })).toHaveAttribute("aria-checked", "true");
    // A mint-backed pool can supply real hourly OHLCV even without global hourly OHLC access.
    const rendered = page.locator(".chart-readout").getByText("1h candles", { exact: true });
    const unavailable = page.getByTestId("chart-unavailable");
    await expect(rendered.or(unavailable)).toBeVisible({ timeout: 60_000 });
    if (d.candles.length) await expect(rendered).toBeVisible();
    else if (await rendered.isVisible()) await expect(page.locator(".chart-readout")).toContainText("RVOL");
    else await expect(unavailable).toContainText(/hourly OHLC/);
    await page.getByRole("radio", { name: "1D" }).click();
    await page.getByTestId("babygecko-mini").click();
    await page.getByTestId("babygecko-tab-chat").click();
    const input = page.getByTestId("bg-chat-input");
    await input.fill("draw resistance on one hour chart");
    await input.press("Enter");
    const ans = page.getByTestId("bg-chat-answer").last();
    await expect(ans).toContainText(/\(1h\) on the chart|1h levels for SOL are unavailable/, { timeout: 90_000 });
    if (await ans.getByText(/\(1h\) on the chart/).count()) {
      await expect(ans).toContainText(/Switched the chart to 1h candles/);
      await expect(page.getByRole("radio", { name: "1H" })).toHaveAttribute("aria-checked", "true");
      await expect(page.getByTestId("chart-bg-overlay")).toContainText(/1h levels engine/);
      await page.screenshot({ path: `${SHOTS}/desktop-1440-chart-1h-resistance.png` });
    } else await expect(page.getByRole("radio", { name: "1D" })).toHaveAttribute("aria-checked", "true");
  });

  test("chat: personal feed puts holdings/watchlist first, de-duplicates syndicated stories, and can mute a source (§8)", async ({ page }) => {
    const mutations: string[] = [];
    page.on("request", (r) => { if (MUTATION.test(r.url()) || (r.method() !== "GET" && r.url().includes("/api/"))) mutations.push(`${r.method()} ${r.url()}`); });
    await fresh(page);
    await page.goto("/trade/sol");
    await page.getByTestId("babygecko-mini").click();
    await page.getByTestId("babygecko-tab-chat").click();
    const input = page.getByTestId("bg-chat-input");
    await input.fill("show my news feed");
    await input.press("Enter");
    const ans = page.getByTestId("bg-chat-answer").last();
    // Default watchlist (SOL, JUP, NVDAX, BONK) with an all-cash demo account.
    await expect(ans).toContainText(/Feed for SOL \(watchlist\)/, { timeout: 90_000 });
    await expect(ans).toContainText(/\d+ headlines → \d+ stories/);
    await expect(ans).not.toContainText(/you should buy|recommend(ed)? (buying|you)/i);
    await page.screenshot({ path: `${SHOTS}/desktop-1440-chat-feed.png` });
    const mute = ans.getByTestId("bg-feed-mute").first();
    if (await mute.count()) {
      const pub = (await mute.innerText()).replace(/^Mute /, "");
      await mute.click();
      await input.fill("my feed");
      await input.press("Enter");
      const again = page.getByTestId("bg-chat-answer").last();
      await expect(again).toContainText(/Feed for/, { timeout: 90_000 });
      await expect(again.getByRole("button", { name: `Unmute ${pub}` })).toBeVisible();
      await expect(again.getByTestId("bg-feed-mute").filter({ hasText: pub })).toHaveCount(0);
    }
    expect(mutations).toEqual([]);
  });

  test("chat: level alerts turn on in-app triggers for the resolved zones, listed and removable under Protection (§16)", async ({ page }) => {
    const mutations: string[] = [];
    page.on("request", (r) => { if (MUTATION.test(r.url()) || (r.method() !== "GET" && r.url().includes("/api/"))) mutations.push(`${r.method()} ${r.url()}`); });
    await fresh(page);
    await page.goto("/trade/sol");
    await page.getByTestId("babygecko-mini").click();
    await page.getByTestId("babygecko-tab-chat").click();
    const input = page.getByTestId("bg-chat-input");
    await input.fill("alert me when SOL nears daily resistance");
    await input.press("Enter");
    const ans = page.getByTestId("bg-chat-answer").last();
    await expect(ans.getByTestId("bg-chat-note").filter({ hasText: /Level alerts on for SOL daily zones|levels for SOL are unavailable/ }).first()).toBeVisible({ timeout: 90_000 });
    if (!(await ans.getByTestId("bg-chat-note").filter({ hasText: /Level alerts on/ }).count())) return; // upstream throttled: nothing was turned on, and it said so
    await expect(ans).toContainText("In-app monitoring while AXIOR is open only");
    await page.screenshot({ path: `${SHOTS}/desktop-1440-chat-level-alerts.png` });
    await page.goto("/intelligence#protection");
    const row = page.getByTestId("level-watch").filter({ hasText: "SOL" });
    await expect(row).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("level-watches")).toContainText("No push, no background checks");
    await row.getByTestId("level-watch-remove").click();
    await expect(page.getByTestId("level-watch")).toHaveCount(0);
    expect(mutations).toEqual([]);
  });

  test("chat: Market Scout runs Megafilter with a defined volume trend, or says nothing was scanned (§9)", async ({ page }) => {
    const mutations: string[] = [];
    page.on("request", (r) => { if (MUTATION.test(r.url()) || (r.method() !== "GET" && r.url().includes("/api/"))) mutations.push(`${r.method()} ${r.url()}`); });
    await fresh(page);
    await page.goto("/markets");
    await page.getByTestId("babygecko-mini").click();
    await page.getByTestId("babygecko-tab-chat").click();
    const input = page.getByTestId("bg-chat-input");
    await input.fill("find Solana tokens with liquidity above $100k and increasing volume");
    await input.press("Enter");
    const ans = page.getByTestId("bg-chat-answer").last();
    await expect(ans).toContainText(/match Liquidity > \$100K · Volume increasing|Megafilter needs a CoinGecko paid key|rate limit|Data unavailable/, { timeout: 90_000 });
    if (await ans.getByText(/match Liquidity > \$100K/).count()) {
      await expect(ans).toContainText(/pools evaluated/);
      await ans.getByText(/Sources, method & caveats/).click().catch(() => {});
      await expect(ans).toContainText(/Increasing volume = the pool's last-1h USD volume is above its average hourly volume over the 5 hours before that/);
      await page.screenshot({ path: `${SHOTS}/desktop-1440-chat-scout.png` });
    } else if (await ans.getByText(/Megafilter needs/).count()) {
      await expect(ans).toContainText(/Nothing was scanned/);
    }
    await input.fill("scan tokens with growing holders");
    await input.press("Enter");
    await expect(page.getByTestId("bg-chat-answer").last()).toContainText(/"Holders increasing" was not evaluated/, { timeout: 90_000 });
    expect(mutations).toEqual([]);
  });

  test("voice: listening, transcribing, stopped, denied, no-match, page-hide stop, unsupported; never auto-sends (§5.3)", async ({ page, browser }) => {
    // Stub the Web Speech API (headless Chromium has no speech service); the stub only drives events, like a real recognizer.
    await page.addInitScript(() => {
      class FakeSR {
        lang = ""; interimResults = false; continuous = false;
        onresult: unknown = null; onerror: unknown = null; onend: unknown = null; onspeechend: unknown = null;
        start() { (window as unknown as { __sr: unknown; __srLang: string }).__sr = this; (window as unknown as { __srLang: string }).__srLang = this.lang; }
        stop() { setTimeout(() => (this.onend as () => void)?.(), 0); }
        abort() { (window as unknown as { __srAborted: number }).__srAborted = ((window as unknown as { __srAborted?: number }).__srAborted ?? 0) + 1; (this.onerror as (e: { error: string }) => void)?.({ error: "aborted" }); (this.onend as () => void)?.(); }
      }
      (window as unknown as { SpeechRecognition: unknown }).SpeechRecognition = FakeSR;
    });
    const mutations: string[] = [];
    page.on("request", (r) => { if (MUTATION.test(r.url()) || (r.method() !== "GET" && r.url().includes("/api/"))) mutations.push(`${r.method()} ${r.url()}`); });
    await fresh(page);
    await page.goto("/trade/sol");
    await page.getByTestId("babygecko-mini").click();
    await page.getByTestId("babygecko-tab-chat").click();
    const mic = page.getByTestId("bg-chat-mic"), status = page.getByTestId("bg-voice-status"), input = page.getByTestId("bg-chat-input");
    const sr = (js: string) => page.evaluate(js);
    const answers = await page.getByTestId("bg-chat-answer").count();

    await mic.click();
    await expect(status).toHaveAttribute("data-state", "listening");
    await expect(page.getByTestId("bg-voice-disclosure")).toContainText(/may send audio to the browser vendor/);
    expect(await sr("window.__srLang")).toMatch(/^en-(US|IN)$/);
    await sr(`window.__sr.onresult({ results: [Object.assign([{ transcript: "draw one hour support" }], { isFinal: false })] })`);
    await expect(status).toHaveAttribute("data-state", "transcribing");
    await expect(input).toHaveValue("draw one hour support");
    await sr(`window.__sr.onresult({ results: [Object.assign([{ transcript: "draw one hour support and resistance" }], { isFinal: true })] }); window.__sr.onend()`);
    await expect(status).toHaveAttribute("data-state", "stopped");
    await expect(input).toHaveValue("draw one hour support and resistance");
    await page.waitForTimeout(500);
    expect(await page.getByTestId("bg-chat-answer").count()).toBe(answers); // transcript is editable; nothing was sent
    await page.screenshot({ path: `${SHOTS}/desktop-1440-voice-stopped.png` });

    await mic.click();
    await sr(`window.__sr.onerror({ error: "not-allowed" }); window.__sr.onend()`);
    await expect(status).toHaveAttribute("data-state", "denied");
    await mic.click();
    await sr(`window.__sr.onend()`);
    await expect(status).toHaveAttribute("data-state", "nomatch");
    await mic.click();
    await expect(status).toHaveAttribute("data-state", "listening");
    await sr(`Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true }); document.dispatchEvent(new Event("visibilitychange"))`);
    await expect(status).toHaveAttribute("data-state", "stopped");
    expect(await sr("window.__srAborted")).toBe(1);
    expect(mutations).toEqual([]);

    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p2 = await ctx2.newPage();
    await p2.addInitScript(() => { const w = window as unknown as Record<string, unknown>; w.SpeechRecognition = undefined; w.webkitSpeechRecognition = undefined; });
    await p2.goto("/trade/sol");
    await p2.getByTestId("babygecko-mini").click();
    await p2.getByTestId("babygecko-tab-chat").click();
    await expect(p2.getByTestId("bg-chat-mic")).toHaveAttribute("aria-label", "Voice input is not supported in this browser");
    await p2.getByTestId("bg-chat-mic").click({ force: true }); // aria-disabled: Playwright treats it as not enabled
    await expect(p2.getByTestId("bg-voice-status")).toContainText(/not supported in this browser\. Type your request instead/);
    await ctx2.close();
  });

  test("chat: public wallet research separates P&L, trades and transfers, and never shows 0 P&L for missing data (§10.1)", async ({ page }) => {
    const mutations: string[] = [];
    page.on("request", (r) => { if (MUTATION.test(r.url()) || (r.method() !== "GET" && r.url().includes("/api/"))) mutations.push(`${r.method()} ${r.url()}`); });
    await fresh(page);
    await page.goto("/portfolio");
    await page.getByTestId("babygecko-mini").click();
    await page.getByTestId("babygecko-tab-chat").click();
    const input = page.getByTestId("bg-chat-input");
    await input.fill("analyze wallet 6ug4s5uoG2dxycww9wBxo7kQq9NPzEf1ZSmGMT6M76Ni");
    await input.press("Enter");
    const ans = page.getByTestId("bg-chat-answer").last();
    await expect(ans).toContainText(/holds \d+ verified asset|rate limit|Data unavailable/, { timeout: 90_000 });
    if (await ans.getByText(/holds \d+ verified asset/).count()) {
      for (const part of [/CoinGecko-computed P&L|P&L: /, /Recent DEX trades|DEX trades: /, /Token transfers \(latest page|Transfers: /]) await expect(ans).toContainText(part);
      await expect(ans).not.toContainText(/realized \$0\.00, unrealized \$0\.00/);
      await page.screenshot({ path: `${SHOTS}/desktop-1440-chat-wallet.png` });
    }
    expect(mutations).toEqual([]);
  });

  test("chat: execution report reviews the last PAPER fill against its recorded reference (§11)", async ({ page }) => {
    const mutations: string[] = [];
    await fresh(page);
    await page.goto("/trade/sol");
    await expect(page.getByText("Reference price").locator("..").getByText(/\$\d/)).toBeVisible({ timeout: 60_000 });
    await page.getByPlaceholder("0.0", { exact: true }).fill("2");
    await page.getByRole("button", { name: /^Buy SOL · Demo$/ }).click();
    await expect(page.getByRole("status").filter({ hasText: "Demo buy filled" })).toBeVisible();
    page.on("request", (r) => { if (MUTATION.test(r.url()) || (r.method() !== "GET" && r.url().includes("/api/"))) mutations.push(`${r.method()} ${r.url()}`); });
    await page.getByTestId("babygecko-mini").click();
    await page.getByTestId("babygecko-tab-chat").click();
    const input = page.getByTestId("bg-chat-input");
    await input.fill("review my last swap");
    await input.press("Enter");
    const ans = page.getByTestId("bg-chat-answer").last();
    await expect(ans).toContainText(/PAPER buy 2 SOL filled at \$[\d.,]+ vs reference \$[\d.,]+: shortfall [\d.]+ bps/, { timeout: 30_000 });
    await expect(ans).toContainText(/total measured cost/);
    await page.screenshot({ path: `${SHOTS}/desktop-1440-chat-exec.png` });
    expect(mutations).toEqual([]);
  });

  test("chat: portfolio stress is hypothetical, sourced, and changes nothing", async ({ page }) => {
    const mutations: string[] = [];
    page.on("request", (r) => { if (MUTATION.test(r.url()) || (r.method() !== "GET" && r.url().includes("/api/"))) mutations.push(`${r.method()} ${r.url()}`); });
    await fresh(page);
    await page.goto("/portfolio");
    await page.getByTestId("babygecko-mini").click();
    await page.getByTestId("babygecko-tab-chat").click();
    const input = page.getByTestId("bg-chat-input");
    await input.fill("what if SOL drops 30% and BTC drops 20%");
    await input.press("Enter");
    const ans = page.getByTestId("bg-chat-answer").last();
    await expect(ans).toContainText(/Hypothetical scenario \(SOL -30%, BTC -20%\)|rate limit|Data unavailable/, { timeout: 90_000 });
    if (await ans.getByText(/Hypothetical scenario/).count()) {
      await expect(ans).toContainText(/Not held, so no effect: .*BTC/);
      await expect(ans).toContainText(/no forecast, no orders/);
    }
    await page.screenshot({ path: `${SHOTS}/desktop-1440-chat-stress.png` });
    expect(mutations).toEqual([]);
  });

  test("pair picker: search, keyboard, favorites, research-only results", async ({ page }) => {
    await fresh(page);
    await page.goto("/trade/sol");
    await page.getByTestId("pair-picker-trigger").click();
    const picker = page.getByTestId("pair-picker");
    await expect(picker).toBeVisible();
    await expect(page.getByTestId("pair-picker-input")).toBeFocused();
    // Star without closing.
    const first = page.getByTestId("pair-picker-option").first();
    await first.getByTestId("pair-picker-star").click();
    await expect(picker).toBeVisible();
    await page.getByTestId("pair-picker-quote").click();
    await expect(page.getByTestId("pair-picker-quote-panel")).toContainText("only quote asset");
    await page.getByRole("tab", { name: /Base/ }).click();
    await page.getByTestId("pair-picker-input").fill("bonk");
    await expect(page.getByTestId("pair-picker-option")).toHaveCount(1);
    await page.screenshot({ path: `${SHOTS}/desktop-1440-picker.png` });
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/trade\/bonk$/);
    await expect(page.getByRole("heading", { name: /BONK \/ USDC/ })).toBeVisible();
    await page.getByTestId("pair-picker-trigger").click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("pair-picker")).toHaveCount(0);
    await expect(page.getByTestId("pair-picker-trigger")).toBeFocused();
  });

  test("proactive insights can be muted and the setting persists", async ({ page }) => {
    await fresh(page);
    await page.goto("/trade/sol");
    await page.getByTestId("babygecko-mini").click();
    await page.getByTestId("babygecko-settings").click();
    await page.getByTestId("babygecko-proactive").uncheck();
    await page.getByTestId("babygecko-minimize").click();
    await page.goto("/trade/bonk");
    await page.waitForTimeout(3000);
    await expect(page.getByTestId("babygecko-mini")).toBeVisible();
    await expect(page.getByTestId("babygecko-bubble")).toHaveCount(0);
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
      const nav = await page.getByRole("navigation", { name: "Primary mobile" }).boundingBox();
      const lb = await mini.boundingBox();
      expect(lb!.y + lb!.height).toBeLessThanOrEqual(nav!.y); // launcher sits above the bottom navigation
      await page.waitForTimeout(1500);
      await page.screenshot({ path: `${SHOTS}/mobile-390-${id}-collapsed.png` });
      await mini.click();
      const sheet = page.getByTestId("babygecko");
      await expect(sheet).toHaveAttribute("data-mode", "brief");
      await expect(page.getByTestId("babygecko-brief").locator("[data-section]").first()).toBeVisible({ timeout: 90_000 });
      await page.screenshot({ path: `${SHOTS}/mobile-390-${id}-brief.png` });
      await page.getByTestId("babygecko-expand").click();
      await expect(sheet).toHaveAttribute("data-mode", "deep");
      await page.getByTestId("babygecko-tab-levels").click();
      await expect(page.getByTestId("babygecko-loading")).toHaveCount(0, { timeout: 90_000 });
      await page.screenshot({ path: `${SHOTS}/mobile-390-${id}-deep.png` });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
    });
  }
  test("pair picker is a full-screen sheet", async ({ page }) => {
    await fresh(page);
    await page.goto("/trade/sol");
    await page.getByTestId("pair-picker-trigger").click();
    const b = await page.getByTestId("pair-picker").boundingBox();
    expect(b!.width).toBeGreaterThanOrEqual(389);
    await page.screenshot({ path: `${SHOTS}/mobile-390-picker.png` });
  });
});

test.describe("page context bubbles (P1)", () => {
  for (const [path, id, src] of [["/funding", /^funding-sol:/, /CoinGecko \/derivatives/], ["/earn", /^earn-usdc:/, /(Kamino|Jupiter Lend) public API/]] as const) {
    test(`${path}: bubble is sourced data or absent (never invented)`, async ({ page }) => {
      await fresh(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(path);
      await expect(page.getByTestId("babygecko-mini")).toBeVisible();
      const bubble = page.getByTestId("babygecko-bubble");
      // Wait for the page's own data; when the provider is unavailable the launcher stays logo-only.
      await bubble.waitFor({ timeout: 45_000 }).catch(() => undefined);
      if (await bubble.isVisible()) {
        expect(await bubble.getAttribute("data-insight")).toMatch(id);
        await expect(bubble).toContainText(src);
        await page.screenshot({ path: `${SHOTS}/desktop-1440${path.replace("/", "-")}-bubble.png` });
      }
    });
  }
});

test("pair picker: pool search is sourced, tradable only for verified base tokens (or says the key is missing)", async ({ page, request }) => {
  const api = await request.get("/api/v1/search/pools?q=bonk", { timeout: 60_000 });
  expect([200, 429]).toContain(api.status());
  if (api.status() === 200) {
    const j = await api.json();
    for (const p of j.data) {
      expect(p.poolAddress).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
      if (p.tradable) expect(typeof p.tradable.assetId).toBe("string");
    }
    if (j.meta.plan === "keyless") expect(j.meta.notes.join(" ")).toMatch(/paid key/);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/trade/sol");
  await page.getByTestId("pair-picker-trigger").click();
  await page.getByRole("button", { name: "Pools", exact: true }).click();
  await expect(page.getByTestId("pair-picker-pool-hint")).toBeVisible();
  await page.getByTestId("pair-picker-input").fill("bonk");
  await expect(page.getByTestId("pair-picker-pool").first().or(page.getByTestId("pair-picker-status").filter({ hasText: /paid key|rate-limited|unavailable/ }))).toBeVisible({ timeout: 45_000 });
  await page.screenshot({ path: `${SHOTS}/desktop-1440-picker-pools.png` });
  const tradable = page.locator('[data-testid="pair-picker-pool"][data-tradable="1"]').first();
  if (await tradable.isVisible()) {
    await tradable.click();
    await expect(page).toHaveURL(/\/trade\/bonk$/);
  }
});
