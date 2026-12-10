import { test, expect } from "@playwright/test";

const SHOTS = process.env.AXIOR_SHOTS_DIR ?? "docs/screenshots/perps";

test("perps ticket: beta-labelled leverage ticket (default 2x, $10 min collateral), no wallet → nothing is prepared or submitted", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const writes: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET" && r.url().includes("/api/v1/perps")) writes.push(`${r.method()} ${r.url()}`); });
  await page.goto("/funding");
  const t = page.getByTestId("perps-ticket");
  await expect(t).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Beta · unverified").first()).toBeVisible();
  await expect(t.getByRole("radio", { name: "2×" })).toHaveAttribute("aria-checked", "true");
  await t.getByTestId("perps-collateral").fill("5");
  await expect(t.getByText("Collateral must be at least $10.")).toBeVisible();
  await expect(t.getByTestId("perps-prepare-btn")).toBeDisabled();
  await t.getByTestId("perps-collateral").fill("10");
  await expect(t.getByTestId("perps-prepare-btn")).toBeDisabled(); // no wallet connected
  await expect(page.getByTestId("perps-market-data").or(page.getByText(/unavailable/i)).first()).toBeVisible({ timeout: 60_000 });
  await t.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/desktop-perps-ticket.png`, fullPage: false });
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test("perps submit refuses without a valid ticket; status validates input", async ({ request }) => {
  const r = await request.post("/api/v1/perps/submit", { data: { ticket: "x.y", signedTx: "AAAA" } });
  expect([403, 422]).toContain(r.status()); // 403 when the kill switch is off on this deployment
  const s = await request.get("/api/v1/perps/status?txid=nope");
  expect(s.status()).toBe(400);
});
