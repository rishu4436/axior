import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const SHOTS = process.env.AXIOR_SHOTS_DIR ?? "docs/screenshots/journal";
const MUTATION = /\/api\/v1\/(execution|transactions|lending\/prepare|perps\/prepare|qa\/)/;

async function fresh(page: Page) {
  await page.addInitScript(() => { if (!sessionStorage.getItem("j-init")) { localStorage.removeItem("axior:v1"); localStorage.removeItem("axior-journal"); sessionStorage.setItem("j-init", "1"); } });
}

test("journal (§11): on demand from own PAPER fills, notes + tags, filter, escaped CSV export, clear; chat summary; nothing mutates", async ({ page }) => {
  await fresh(page);
  await page.goto("/trade/sol");
  await expect(page.getByText("Reference price").locator("..").getByText(/\$\d/)).toBeVisible({ timeout: 60_000 });
  await page.getByPlaceholder("0.0", { exact: true }).fill("2");
  await page.getByRole("button", { name: /^Buy SOL · Demo$/ }).click();
  await expect(page.getByRole("status").filter({ hasText: "Demo buy filled" })).toBeVisible();
  const mutations: string[] = [];
  page.on("request", (r) => { if (MUTATION.test(r.url()) || (r.method() !== "GET" && r.url().includes("/api/"))) mutations.push(`${r.method()} ${r.url()}`); });

  await page.goto("/portfolio#journal");
  const j = page.getByTestId("journal");
  await expect(j).toBeVisible({ timeout: 30_000 });
  await expect(j.getByTestId("journal-row")).toHaveCount(1);
  await expect(j.getByTestId("journal-row").first()).toContainText("buy 2 SOL");
  await expect(j.getByTestId("journal-row").first()).toContainText("PAPER");
  await expect(j.getByTestId("journal-report")).toContainText("Trades");
  await expect(j.getByTestId("journal-report")).toContainText("None recorded"); // one buy: no realized result is invented
  await expect(j.getByTestId("journal-patterns")).toContainText("fewer than 10");

  await j.getByTestId("journal-execution").click();
  const detail = j.getByRole("dialog", { name: "Execution details" });
  await expect(detail.getByTestId("paper-execution-report")).toContainText("CoinGecko");
  await expect(detail).toContainText("Simulated shortfall");
  await expect(detail).toContainText("Paper fee");
  await detail.getByRole("button", { name: "Close execution details" }).click();
  await expect(detail).toBeHidden();

  await j.getByTestId("journal-edit-note").click();
  await j.getByTestId("journal-note-input").fill("=cmd|' /C calc'!A0 breakout entry");
  await j.getByTestId("journal-tags-input").fill("#Breakout, plan");
  await j.getByTestId("journal-note-save").click();
  await expect(j.getByTestId("journal-note")).toContainText("breakout entry");
  await j.getByTestId("journal-filter-tag").selectOption("breakout");
  await expect(j.getByTestId("journal-row")).toHaveCount(1);
  await j.getByTestId("journal-filter-text").fill("nothing-matches");
  await expect(j.getByTestId("journal-empty")).toBeVisible();
  await j.getByTestId("journal-filter-text").fill("");

  const [dl] = await Promise.all([page.waitForEvent("download"), j.getByTestId("journal-export-csv").click()]);
  const csv = readFileSync((await dl.path())!, "utf8");
  expect(csv.split("\n")[0]).toContain("signature");
  expect(csv).toContain("'=cmd"); // formula injection neutralized
  expect(csv).toContain("PAPER");
  await j.getByTestId("journal-filter-tag").selectOption("");
  await page.screenshot({ path: `${SHOTS}/desktop-journal.png`, fullPage: true });

  await j.getByTestId("journal-label-MAINNET_SETTLED").click();
  await expect(j.getByTestId("journal-empty")).toContainText(/Connect a wallet|No MAINNET_SETTLED/);
  await j.getByTestId("journal-label-PAPER").click();

  await page.getByTestId("babygecko-mini").click();
  await page.getByTestId("babygecko-tab-chat").click();
  await page.getByTestId("bg-chat-input").fill("show my trading journal this week");
  await page.getByTestId("bg-chat-input").press("Enter");
  const ans = page.getByTestId("bg-chat-answer").last();
  await expect(ans).toContainText(/PAPER, last 7 days: 1 trade/, { timeout: 30_000 });
  await expect(ans).toContainText("Realized (average cost): none recorded");
  await expect(ans).not.toContainText("not built");
  await page.screenshot({ path: `${SHOTS}/desktop-chat-journal.png` });

  await j.getByTestId("journal-clear").click();
  await j.getByTestId("journal-clear-confirm").click();
  await expect(j.getByTestId("journal-note")).toHaveCount(0);
  await expect(j.getByTestId("journal-row")).toHaveCount(1); // demo fills untouched
  expect(mutations).toEqual([]);
});

test("journal on a phone: report and table scroll, no overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/portfolio#journal");
  await expect(page.getByTestId("journal")).toBeVisible({ timeout: 30_000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.getByTestId("journal").scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/mobile-390-journal.png` });
});
