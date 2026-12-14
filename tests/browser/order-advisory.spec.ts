import { expect, test } from "@playwright/test";

test("spot checks follow the ticket and Jupiter price, while a what-if stays independent", async ({ page }) => {
  const checks: string[] = [], writes: string[] = [];
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const { pathname, searchParams: params } = new URL(request.url());
    if (request.method() !== "GET") { writes.push(pathname); return route.abort(); }
    const now = Date.now(), generatedAt = new Date(now).toISOString();
    const respond = (data: unknown) => route.fulfill({ json: { ok: true, data, meta: { source: "fixture", fetchedAt: now } } });
    if (pathname === "/api/v1/prices") return respond({ solana: { usd: 100, lastUpdatedAt: now - 5000 } });
    if (pathname === "/api/v1/execution/targets") return respond({ mainnet: { simulate: false, sign: false }, fork: { available: false } });
    if (pathname === "/api/v1/quotes") return respond({
      inputAsset: { mint: params.get("inputMint"), decimals: 6 }, outputAsset: { mint: params.get("outputMint"), decimals: 9 },
      inAmountAtomic: params.get("amount"), outAmountAtomic: "500000000", minimumReceivedAtomic: "497500000", route: [],
      quotedAt: now, expiresAt: now + 30_000,
    });
    if (pathname === "/api/v1/intelligence/pretrade") {
      const side = params.get("side"), sizeUsd = Number(params.get("sizeUsd"));
      checks.push(params.toString());
      return respond({ generatedAt, finding: {
        title: `Pre-trade check: ${side} SOL`, availability: "AVAILABLE", sources: [{ sourceTimestamp: generatedAt }], caveats: [],
        value: { side, sizeUsd, refPriceUsd: 100, cpImpactPct: 0.01, sizeOfReservesPct: 0.001, sizeOfVolumePct: 0.002,
          quoteVsRefBps: params.has("quotePriceUsd") ? 400 : null,
          flags: [{ level: "caution", code: "impact_estimate", text: "Example liquidity warning" }] },
      } });
    }
    return route.fulfill({ status: 503, json: { ok: false, error: { code: "OFFLINE", message: "Outside fixture" } } });
  });
  await page.goto("/trade/sol");
  const ticket = page.getByRole("complementary", { name: "Order entry" });
  const result = ticket.getByTestId("pretrade-order-result");
  const quantity = ticket.getByLabel("Quantity (SOL)");
  await expect(quantity).toBeVisible();
  await expect(result).toHaveCount(0);
  await quantity.fill("1");
  await quantity.fill("2");
  await expect(result).toContainText("Example liquidity warning");
  expect(checks.at(-1)).toBe("asset=sol&side=buy&sizeUsd=200.2");
  await ticket.getByRole("radio", { name: "Sell", exact: true }).click();
  await expect(result).toContainText("sell $199.80");
  expect(checks.at(-1)).toBe("asset=sol&side=sell&sizeUsd=199.8");
  await ticket.getByTestId("pretrade-check").locator("summary").click();
  await ticket.getByTestId("pretrade-size").fill("320");
  await ticket.getByTestId("pretrade-run").click();
  await expect(ticket.getByTestId("pretrade-scenario-result")).toContainText("buy SOL");
  await expect(result).toContainText("sell $199.80");
  await expect(quantity).toHaveValue("2");
  await page.getByRole("radiogroup", { name: "Trading mode" }).getByRole("radio", { name: "Live" }).click();
  await expect(result).toHaveCount(0);
  await ticket.getByLabel("You pay (USDC)").fill("52");
  await expect(result).toContainText("400 bps worse");
  expect(checks.at(-1)).toBe("asset=sol&side=buy&sizeUsd=52&quotePriceUsd=104");
  await ticket.getByRole("radio", { name: "Sell", exact: true }).click();
  await expect(ticket.getByLabel("You pay (SOL)")).toHaveValue("");
  await expect(result).toHaveCount(0);
  await expect(ticket.getByText(/Minimum received/)).toHaveCount(0);
  await page.getByRole("radiogroup", { name: "Trading mode" }).getByRole("radio", { name: "Demo" }).click();
  await ticket.getByRole("button", { name: "Max", exact: true }).click();
  await expect(result).toContainText("Pre-trade · buy");
  await page.getByTestId("pair-picker-trigger").click();
  await page.getByTestId("pair-picker-input").fill("bonk");
  await page.getByTestId("pair-picker-option").filter({ hasText: "BONK" }).first().click();
  await expect(page).toHaveURL(/\/trade\/bonk$/);
  await expect(ticket.getByLabel("Quantity (BONK)")).toHaveValue("");
  await expect(result).toHaveCount(0);
  expect(writes).toEqual([]);
});
