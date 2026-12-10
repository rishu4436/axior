import { test, expect } from "@playwright/test";

const SHOTS = process.env.AXIOR_SHOTS_DIR ?? "docs/screenshots/explain";

test("explain this backtest: the Lab explains its own run; BabyGecko repeats it and never invents one (§15)", async ({ page }) => {
  await page.goto("/trade/sol");
  await page.getByTestId("babygecko-mini").click();
  await page.getByTestId("babygecko-tab-chat").click();
  await page.getByTestId("bg-chat-input").fill("explain this backtest");
  await page.getByTestId("bg-chat-input").press("Enter");
  await expect(page.getByTestId("bg-chat-answer").last()).toContainText("No backtest has been run in this session", { timeout: 30_000 });

  await page.goto("/strategies");
  const ex = page.getByTestId("strategy-explain");
  const res = page.getByTestId("backtest-result");
  await expect(res).toBeVisible({ timeout: 60_000 });
  await expect(ex.or(page.getByText(/rate limit|unavailable/i)).first()).toBeVisible({ timeout: 90_000 });
  if (!(await ex.count())) return; // history throttled: nothing to explain, and the Lab says why
  await expect(ex).toContainText("What it does");
  await expect(ex).toContainText("buy-and-hold");
  await expect(ex).toContainText("Past results do not predict future returns");
  await page.screenshot({ path: `${SHOTS}/desktop-strategy-explain.png`, fullPage: true });

  await page.getByTestId("babygecko-mini").click();
  await page.getByTestId("babygecko-tab-chat").click();
  await page.getByTestId("bg-chat-input").fill("explain this backtest");
  await page.getByTestId("bg-chat-input").press("Enter");
  const ans = page.getByTestId("bg-chat-answer").last();
  await expect(ans).toContainText(/Explaining ".+" as last run in the Strategy Lab/, { timeout: 30_000 });
  await expect(ans).toContainText("buy-and-hold");
  await expect(ans).not.toContainText(/you should|recommend(ed)? (buying|you)/i);
  await page.screenshot({ path: `${SHOTS}/desktop-chat-explain.png` });
});
