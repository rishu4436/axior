import { Keypair, VersionedTransaction } from "@solana/web3.js";
import {
  assembleSwapTransaction, assertForkTarget, forkRefreshAccounts, associatedTokenAddress, decodeLookupTable, fetchTransactionMeta, forkSendTransaction,
  getJupiterBuild, getLatestBlockhash, getMultipleAccounts, inspectSemantics, reconcile, simulateWithBalanceDiff, validateSignedAgainstPrepared,
  waitForConfirmation, type LookupTableState,
} from "../../packages/solana/src/index";
import { requireVerifiedMint } from "../../packages/asset-registry/src/index";

export const FORK_RPC = process.env.FORK_RPC_URL ?? "http://127.0.0.1:8899";

export async function loadTables(url: string, addrs: string[]): Promise<Map<string, LookupTableState>> {
  const accs = await getMultipleAccounts(url, addrs);
  const m = new Map<string, LookupTableState>();
  accs.forEach((a, i) => { if (a) m.set(addrs[i]!, decodeLookupTable(addrs[i]!, a.owner, a.data)); });
  return m;
}

/** Full lifecycle against the fork. Every step's output is recorded for evidence. */
export async function forkSwap(kp: Keypair, inputMint: string, outputMint: string, amount: string, slippageBps = 50) {
  const wallet = kp.publicKey.toBase58();
  const steps: Record<string, unknown> = {};
  const t0 = Date.now();
  steps.target = { rpc: FORK_RPC, ...(await assertForkTarget(FORK_RPC)) };
  // 1. quote+prepare (Jupiter /build: real mainnet route, instructions only)
  const build = await getJupiterBuild({ inputMint, outputMint, amount, slippageBps, taker: wallet });
  steps.quote = { inAmount: build.inAmount, outAmount: build.outAmount, otherAmountThreshold: build.otherAmountThreshold, slippageBps: build.slippageBps, priceImpactPct: build.priceImpactPct, route: build.routePlan.map((r) => `${r.swapInfo.label}:${r.percent}%`) };
  // 2. assemble with ON-CHAIN lookup tables and the fork's blockhash
  const tables = await loadTables(FORK_RPC, Object.keys(build.addressesByLookupTableAddress ?? {}));
  const { blockhash } = await getLatestBlockhash(FORK_RPC);
  const tx = assembleSwapTransaction(build, wallet, blockhash, tables);
  // 3. inspect
  const inspection = await inspectSemantics(tx, { wallet, mints: [inputMint, outputMint], tables });
  steps.inspection = { ok: inspection.ok, messageHash: inspection.messageHash, signers: inspection.signers, instructions: inspection.instructions.map((i) => `${i.program}:${i.kind}`), transfers: inspection.transfers, authorityChanges: inspection.authorityChanges, lookupTables: inspection.lookupTables, findings: inspection.findings };
  if (!inspection.ok) throw Object.assign(new Error("inspection blocked"), { steps });
  // 4. simulate with balance diffs on the wallet's accounts
  const inA = requireVerifiedMint(inputMint), outA = requireVerifiedMint(outputMint);
  const ataOut = associatedTokenAddress(wallet, outputMint, outA.tokenProgram);
  const ataIn = associatedTokenAddress(wallet, inputMint, inA.tokenProgram);
  const serialized = Buffer.from(tx.serialize()).toString("base64");
  steps.forkRefresh = { accountsResynced: await forkRefreshAccounts(FORK_RPC, inspection.accounts.map((a) => a.pubkey), new Set([wallet, ataIn, ataOut])) };
  const sim = await simulateWithBalanceDiff(FORK_RPC, serialized, [{ account: wallet, kind: "lamports" }, { account: ataIn, kind: "token" }, { account: ataOut, kind: "token" }]);
  steps.simulation = { ok: sim.ok, err: sim.err, unitsConsumed: sim.unitsConsumed, slot: sim.slot, diffs: sim.diffs };
  if (!sim.ok) throw Object.assign(new Error("simulation failed"), { steps, logs: sim.logs });
  // 5. authorization is explicit in the UI; here the test harness authorizes the inspected hash.
  steps.authorization = { authorizedMessageHash: inspection.messageHash, by: "test harness (local test keypair)" };
  // 6. sign (local test keypair)
  tx.sign([kp]);
  const signed = Buffer.from(tx.serialize()).toString("base64");
  await validateSignedAgainstPrepared(signed, inspection.messageHash);
  // 7. submit (fork only), 8. confirm
  const signature = await forkSendTransaction(FORK_RPC, signed);
  const conf = await waitForConfirmation(FORK_RPC, signature);
  steps.confirmation = { signature, ...conf };
  // 9. reconcile, 10. receipt
  const meta = await fetchTransactionMeta(FORK_RPC, signature);
  if (!meta) throw Object.assign(new Error("transaction not found after confirmation"), { steps });
  const receipt = reconcile(meta, { classification: "FORK", cluster: "surfpool-fork-of-mainnet-beta (local)", signature, wallet, inputMint, outputMint, quotedInAtomic: build.inAmount, quotedOutAtomic: build.outAmount, minimumOutAtomic: build.otherAmountThreshold, messageHash: inspection.messageHash, now: Date.now() });
  steps.receipt = receipt;
  steps.elapsedMs = Date.now() - t0;
  return { steps, receipt, tx: tx as VersionedTransaction };
}
