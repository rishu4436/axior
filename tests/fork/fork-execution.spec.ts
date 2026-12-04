import { test, expect } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { loadOrCreateTestKeypair } from "../../scripts/fork/keygen";
import { fundLamports, fundToken, confirmed, getTx } from "./rpc";
import { installTestWallet, TEST_WALLET_NAME } from "./test-wallet";

const FORK = process.env.FORK_RPC_URL ?? "http://127.0.0.1:8899";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SHOTS = "docs/screenshots";

test("Wallet Standard test wallet: full lifecycle on the Surfpool fork (quote → … → receipt)", async ({ page }) => {
  const kp = loadOrCreateTestKeypair(".fork/test-wallet-ui.json");
  const wallet = kp.publicKey.toBase58();
  await fundLamports(FORK, wallet, 2_000_000_000);
  await fundToken(FORK, wallet, USDC, 200_000_000, "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
  const log = await installTestWallet(page, kp);

  await page.goto("/trade/sol");
  await page.getByRole("radiogroup", { name: "Trading mode" }).getByRole("radio", { name: "Live" }).click();
  await page.getByRole("button", { name: /Connect wallet/ }).click();
  await page.getByRole("menuitem", { name: TEST_WALLET_NAME }).click();
  await expect(page.getByRole("button", { name: new RegExp(wallet.slice(0, 4)) })).toBeVisible();

  const panel = page.getByTestId("live-execution");
  await page.getByPlaceholder("0.0").fill("5");
  await expect(page.getByText("You receive (expected)")).toBeVisible();
  await expect(panel.getByRole("radio", { name: "Local fork" })).toHaveAttribute("aria-checked", "true");
  await panel.getByRole("button", { name: "Prepare & simulate on local fork" }).click();
  await expect(panel.getByTestId("inspection")).toContainText("Inspection passed");
  await expect(panel.getByTestId("inspection")).toContainText("Fork simulation succeeded");
  await panel.getByTestId("authorize").check();
  await page.screenshot({ path: `${SHOTS}/fork-1440-inspection.png` });
  await panel.getByRole("button", { name: /Sign with .* & execute on fork/ }).click();
  const receipt = panel.getByTestId("execution-receipt");
  await expect(receipt).toBeVisible();
  await expect(receipt).toContainText("FORK · local Surfpool");
  const sig = await receipt.getByTestId("receipt-signature").getAttribute("title");
  expect(sig).toMatch(/^[1-9A-HJ-NP-Za-km-z]{80,90}$/);
  await page.screenshot({ path: `${SHOTS}/fork-1440-receipt.png` });

  // Independent check from Node: the signature exists and succeeded on the fork.
  const conf = await confirmed(FORK, sig!);
  expect(conf).not.toBeNull();
  const meta = await getTx(FORK, sig!);
  expect(meta?.meta.err).toBeNull();
  expect(log.signed).toBe(1);
  mkdirSync("docs/evidence/fork", { recursive: true });
  writeFileSync("docs/evidence/fork/browser-wallet-standard-run.json", JSON.stringify({ classification: "FORK", note: "Browser run: headless Wallet Standard test wallet (local test keypair) signed in Playwright; submitted to a LOCAL Surfpool fork. Not mainnet.", wallet, signature: sig, slot: meta?.slot, err: meta?.meta.err, feeLamports: meta?.meta.fee, computeUnits: meta?.meta.computeUnitsConsumed, signRequests: log.signed, ranAt: new Date().toISOString() }, null, 2));
});

test("mainnet target never offers signing", async ({ page }) => {
  const kp = loadOrCreateTestKeypair(".fork/test-wallet-ui.json");
  const log = await installTestWallet(page, kp);
  await page.goto("/trade/sol");
  await page.getByRole("radiogroup", { name: "Trading mode" }).getByRole("radio", { name: "Live" }).click();
  await page.getByRole("button", { name: /Connect wallet/ }).click();
  await page.getByRole("menuitem", { name: TEST_WALLET_NAME }).click();
  const panel = page.getByTestId("live-execution");
  await panel.getByRole("radio", { name: /Mainnet/ }).click();
  await expect(panel.getByRole("button", { name: /Mainnet signing & broadcast disabled/ })).toBeDisabled();
  await expect(panel.getByRole("button", { name: /Sign with/ })).toHaveCount(0);
  expect(log.signed).toBe(0);
});
