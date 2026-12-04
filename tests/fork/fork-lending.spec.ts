import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { loadOrCreateTestKeypair } from "../../scripts/fork/keygen";
import { fundLamports, fundToken, getTx } from "./rpc";
import { installTestWallet, TEST_WALLET_NAME } from "./test-wallet";

const FORK = process.env.FORK_RPC_URL ?? "http://127.0.0.1:8899";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const NVDAX = "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh";
const SHOTS = "docs/screenshots";

async function connect(page: Page, wallet: string) {
  await page.getByRole("radiogroup", { name: "Trading mode" }).getByRole("radio", { name: "Live" }).click();
  await page.getByRole("button", { name: /Connect wallet/ }).first().click();
  await page.getByRole("menuitem", { name: TEST_WALLET_NAME }).click();
  await expect(page.getByRole("button", { name: new RegExp(wallet.slice(0, 4)) }).first()).toBeVisible();
}
async function execute(page: Page, shot?: string) {
  const ex = page.getByTestId("lending-execution");
  await expect(ex.getByRole("radio", { name: "Local fork" })).toHaveAttribute("aria-checked", "true");
  await ex.getByTestId("lending-prepare").click();
  await expect(ex.getByTestId("lending-inspection")).toContainText("Inspection passed");
  await expect(ex.getByTestId("lending-inspection")).toContainText("Fork simulation succeeded");
  await ex.getByTestId("lending-authorize").check();
  if (shot) await page.screenshot({ path: `${SHOTS}/${shot}-inspection.png` });
  await ex.getByTestId("lending-sign").click();
  const rc = ex.getByTestId("lending-receipt");
  await expect(rc).toContainText("FORK · local Surfpool");
  if (shot) await page.screenshot({ path: `${SHOTS}/${shot}-receipt.png` });
  const sig = (await rc.getByTestId("lending-receipt-signature").getAttribute("title"))!;
  const meta = await getTx(FORK, sig);
  expect(meta?.meta.err).toBeNull();
  return { signature: sig, slot: meta?.slot, feeLamports: meta?.meta.fee, computeUnits: meta?.meta.computeUnitsConsumed, receiptText: (await rc.innerText()).split("\n") };
}

test("Earn & Borrow: live markets render with protocol units", async ({ page }) => {
  await page.goto("/earn");
  await expect(page.getByTestId("borrow-table")).toBeVisible();
  await page.getByTestId("xstock-only").check();
  await expect(page.locator('[data-market="jupiter-lend:80"]')).toContainText("NVDAx");
  await expect(page.locator('[data-market="jupiter-lend:80"]')).toContainText("65%");
  await expect(page.locator('[data-market="jupiter-lend:80"]')).toContainText("75%");
});

test("Jupiter Lend on the fork via Wallet Standard: earn supply, then NVDAx-collateral borrow and close", async ({ page }) => {
  const kp = loadOrCreateTestKeypair(".fork/test-wallet-ui-lend.json");
  const wallet = kp.publicKey.toBase58();
  await fundLamports(FORK, wallet, 2_000_000_000);
  await fundToken(FORK, wallet, USDC, 200_000_000, "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
  await fundToken(FORK, wallet, NVDAX, 200_000_000, "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
  const log = await installTestWallet(page, kp);
  await page.goto("/earn");
  await connect(page, wallet);
  const runs: Record<string, unknown> = {};

  await page.getByRole("radiogroup", { name: "View" }).getByRole("radio", { name: "Earn" }).click();
  await page.locator('[data-market^="jupiter-lend:"]', { hasText: "jlUSDC" }).first().click();
  await page.getByTestId("earn-amount").fill("10");
  runs.earnSupply10Usdc = await execute(page, "lend-1440-earn");

  await page.getByRole("radiogroup", { name: "View" }).getByRole("radio", { name: "Borrow" }).click();
  await page.locator('[data-market="jupiter-lend:80"]').click();
  await page.getByTestId("col-qty").fill("1");
  await page.getByTestId("debt-qty").fill("20");
  await expect(page.getByTestId("capacity")).toContainText("Liquidation price");
  runs.openNvdaxBorrow20Usdc = await execute(page, "lend-1440-borrow");

  await page.getByRole("radiogroup", { name: "Operation" }).getByRole("radio", { name: "Close" }).click();
  runs.closeRepayAllWithdrawAll = await execute(page);
  expect(log.signed).toBe(3);
  mkdirSync("docs/evidence/fork", { recursive: true });
  writeFileSync("docs/evidence/fork/browser-jupiter-lend-run.json", JSON.stringify({ classification: "FORK", note: "Browser run on /earn: headless Wallet Standard test wallet (local test keypair) signed in Playwright; submitted to a LOCAL Surfpool fork. Not mainnet.", wallet, runs, signRequests: log.signed, ranAt: new Date().toISOString() }, null, 2));
});
