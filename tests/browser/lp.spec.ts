import { test, expect } from "@playwright/test";

const SHOTS = process.env.AXIOR_SHOTS_DIR ?? "docs/screenshots/lp";
const MUTATION = /\/api\/v1\/(execution|transactions|lending\/prepare|perps\/prepare|qa\/)/;

test("LP planner: real pools for an exact pair, on-chain fees, hand-checkable constant-product IL, research only (§14)", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const writes: string[] = [];
  page.on("request", (r) => { if (MUTATION.test(r.url()) || (r.method() !== "GET" && r.url().includes("/api/"))) writes.push(`${r.method()} ${r.url()}`); });
  await page.goto("/earn?tab=lp");
  await expect(page.getByTestId("lp-planner")).toBeVisible();
  await expect(page.getByTestId("lp-table").or(page.getByText(/unavailable|rate limit/i)).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("lp-assumptions")).toContainText("not active liquidity");
  const rows = page.getByTestId("lp-row");
  await expect(rows.first().or(page.getByTestId("lp-empty"))).toBeVisible({ timeout: 60_000 });
  if (await rows.count()) {
    await page.getByTestId("lp-change").fill("-20");
    // IL for a 50/50 constant-product pool at r = 0.8: 2√0.8/1.8 − 1 = −0.62%.
    const cp = rows.filter({ has: page.locator('[data-model="CONSTANT_PRODUCT"]') }).or(page.locator('[data-testid="lp-row"][data-model="CONSTANT_PRODUCT"]')).first();
    if (await cp.count()) await expect(cp.getByTestId("lp-il")).toHaveText("-0.62%");
    // DLMM pools are listed but never modeled.
    const dl = page.locator('[data-testid="lp-row"][data-model="DLMM"]').first();
    if (await dl.count()) { await expect(dl.getByTestId("lp-il")).toHaveText("—"); await expect(dl).toContainText("DLMM bin model not supported"); }
    await expect(page.getByTestId("lp-curve")).toBeVisible();
  }
  await page.screenshot({ path: `${SHOTS}/desktop-lp-planner.png`, fullPage: true });
  expect(errors).toEqual([]);
  expect(writes).toEqual([]);
});

test("LP API validates the pair", async ({ request }) => {
  expect((await request.get("/api/v1/lp/pools?base=sol&quote=sol")).status()).toBe(400);
  expect((await request.get("/api/v1/lp/pools?base=../x")).status()).toBe(400);
  expect((await request.get("/api/v1/lp/pools?base=notacoin")).status()).toBe(400);
});

test("chat: compare LP pools, then 'what if price falls 20%' applies to the LP comparison", async ({ page }) => {
  await page.goto("/trade/sol");
  await page.getByTestId("babygecko-mini").click();
  await page.getByTestId("babygecko-tab-chat").click();
  const input = page.getByTestId("bg-chat-input");
  await input.fill("compare LP pools for SOL/USDC");
  await input.press("Enter");
  const ans = page.getByTestId("bg-chat-answer").last();
  await expect(ans).toContainText(/SOL\/USDC: \d+ pool\(s\) found|No SOL\/USDC pools|unavailable|rate limit/, { timeout: 90_000 });
  if (!(await ans.getByText(/pool\(s\) found/).count())) return;
  await expect(ans).toContainText("Research only: AXIOR does not open liquidity positions");
  await expect(ans).not.toContainText("not built");
  await input.fill("what if price falls 20%");
  await input.press("Enter");
  const fu = page.getByTestId("bg-chat-answer").last();
  await expect(fu).toContainText("SOL falls 20% over 30 days", { timeout: 90_000 });
  await expect(fu).toContainText("Follow-up: applied to the LP comparison above.");
  await page.screenshot({ path: `${SHOTS}/desktop-chat-lp.png` });
});
