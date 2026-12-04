/**
 * Jupiter Lend fork evidence (classification FORK): Earn deposit/withdraw and an xStock-collateral
 * borrow lifecycle (create position + deposit NVDAx + borrow USDC, then repay-all + withdraw-all),
 * built from the real Jupiter Lend API, executed on a LOCAL Surfpool fork with a LOCAL TEST keypair.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Connection, type Keypair, type TransactionInstruction } from "@solana/web3.js";
import BN from "bn.js";
import { getOperateIx } from "@jup-ag/lend/borrow";
import { loadOrCreateTestKeypair } from "./keygen";
import { FORK_RPC, loadTables } from "./lib";
import {
  assembleFromInstructions, assertForkTarget, fetchTransactionMeta, forkRefreshRouteAccounts, forkSendTransaction, forkSetLamports, forkSetTokenBalance,
  getLatestBlockhash, inspectSemantics, simulateWithBalanceDiff, validateSignedAgainstPrepared, waitForConfirmation, walletDeltas, associatedTokenAddress, PROGRAMS, type RawIx,
} from "../../packages/solana/src/index";
import { JUP_LEND } from "../../packages/lending/src/index";
const toRaw = (ix: TransactionInstruction): RawIx => ({ programId: ix.programId.toBase58(), accounts: ix.keys.map((k) => ({ pubkey: k.pubkey.toBase58(), isSigner: k.isSigner, isWritable: k.isWritable })), data: Buffer.from(ix.data).toString("base64") });

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const NVDAX = "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh";
const post = async (path: string, body: unknown) => {
  const r = await fetch(`${JUP_LEND}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`${path} ${r.status}: ${JSON.stringify(j).slice(0, 300)}`);
  return j as { instructions: RawIx[]; addressLookupTableAddresses?: string[]; nftId?: number };
};

const DIRTY_FILE = process.env.FORK_STATE_FILE ?? join(tmpdir(), "axior-fork-dirty.json");
const dirty = new Set<string>((() => { try { return JSON.parse(readFileSync(DIRTY_FILE, "utf8")) as string[]; } catch { return []; } })());
async function run(kp: Keypair, label: string, built: { instructions: RawIx[]; addressLookupTableAddresses?: string[] }, mints: string[]) {
  const wallet = kp.publicKey.toBase58();
  const alts = built.addressLookupTableAddresses ?? [];
  const tables = await loadTables(FORK_RPC, alts);
  const { blockhash } = await getLatestBlockhash(FORK_RPC);
  const tx = assembleFromInstructions(built.instructions, wallet, blockhash, tables, alts);
  const inspection = await inspectSemantics(tx, { wallet, mints, tables });
  if (!inspection.ok) throw Object.assign(new Error(`${label}: inspection blocked`), { findings: inspection.findings });
  await forkRefreshRouteAccounts(FORK_RPC, inspection.accounts.map((a) => a.pubkey), wallet, fetch, dirty);
  const sim = await simulateWithBalanceDiff(FORK_RPC, Buffer.from(tx.serialize()).toString("base64"), [{ account: wallet, kind: "lamports" }]);
  if (!sim.ok) throw Object.assign(new Error(`${label}: simulation failed ${JSON.stringify(sim.err)}`), { logs: sim.logs.slice(-12) });
  tx.sign([kp]);
  const signed = Buffer.from(tx.serialize()).toString("base64");
  await validateSignedAgainstPrepared(signed, inspection.messageHash);
  const signature = await forkSendTransaction(FORK_RPC, signed);
  for (const a of inspection.accounts) if (a.writable) dirty.add(a.pubkey);
  writeFileSync(DIRTY_FILE, JSON.stringify([...dirty]));
  const conf = await waitForConfirmation(FORK_RPC, signature);
  const meta = await fetchTransactionMeta(FORK_RPC, signature);
  return {
    label,
    classification: "FORK",
    signature,
    confirmation: conf.status,
    slot: meta?.slot,
    err: meta?.meta.err ?? null,
    computeUnits: meta?.meta.computeUnitsConsumed ?? null,
    inspection: { ok: inspection.ok, messageHash: inspection.messageHash, instructions: inspection.instructions.map((i) => `${i.program}:${i.kind}`), findings: inspection.findings.filter((f) => f.severity !== "info"), lookupTables: inspection.lookupTables },
    simulatedUnits: sim.unitsConsumed,
    walletDeltas: meta ? walletDeltas(meta, wallet) : null,
  };
}

await assertForkTarget(FORK_RPC);
const kp = loadOrCreateTestKeypair(process.env.LEND_WALLET ?? ".fork/test-wallet-lend-2.json");
const wallet = kp.publicKey.toBase58();
await forkSetLamports(FORK_RPC, wallet, 3_000_000_000n);
await forkSetTokenBalance(FORK_RPC, wallet, USDC, 1_000_000_000n, PROGRAMS.TOKEN);
await forkSetTokenBalance(FORK_RPC, wallet, NVDAX, 200_000_000n, PROGRAMS.TOKEN_2022); // 2 NVDAx (8 decimals)
const results: unknown[] = [];
const JL_USDC = "9BEcn9aPEmhSPbPQeFGjidRiEKki46fVQDyPpSQXPA2D"; // jlUSDC share mint (from /lend/v1/earn/tokens)
/** The Earn API expects the share-token ATA to exist; prepend an idempotent ATA create owned by the wallet. */
const withShareAta = (b: { instructions: RawIx[]; addressLookupTableAddresses?: string[] }) => ({
  ...b,
  instructions: [{
    programId: PROGRAMS.ASSOCIATED_TOKEN,
    accounts: [
      { pubkey: wallet, isSigner: true, isWritable: true },
      { pubkey: associatedTokenAddress(wallet, JL_USDC, PROGRAMS.TOKEN), isSigner: false, isWritable: true },
      { pubkey: wallet, isSigner: false, isWritable: false },
      { pubkey: JL_USDC, isSigner: false, isWritable: false },
      { pubkey: PROGRAMS.SYSTEM, isSigner: false, isWritable: false },
      { pubkey: PROGRAMS.TOKEN, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([1]).toString("base64"),
  }, ...b.instructions],
});
const step = async (label: string, f: () => Promise<{ instructions: RawIx[]; addressLookupTableAddresses?: string[]; nftId?: number }>, mints: string[]) => {
  try {
    const built = await f();
    const r = await run(kp, label, built, mints);
    results.push({ ...r, nftId: built.nftId ?? null });
    console.log(label, "→", r.signature, r.confirmation, JSON.stringify(r.walletDeltas?.tokens));
    return built;
  } catch (e: any) {
    results.push({ label, classification: "FORK", outcome: "BLOCKED_BEFORE_SUBMIT", error: e.message, findings: e.findings, logs: e.logs });
    console.error(label, "FAILED", e.message, (e.logs ?? []).join("\n"));
    return null;
  } finally {
    await new Promise((r) => setTimeout(r, 1500));
  }
};
await step("earn-deposit-50-usdc", async () => withShareAta(await post("/earn/deposit-instructions", { asset: USDC, signer: wallet, amount: "50000000" })), [USDC, JL_USDC]);
await step("earn-withdraw-25-usdc", () => post("/earn/withdraw-instructions", { asset: USDC, signer: wallet, amount: "25000000" }), [USDC, JL_USDC]);
// Borrow: positions created on the fork do not exist on mainnet, so the hosted API (which reads mainnet)
// cannot build follow-up operations. Use the official @jup-ag/lend SDK with a Connection to the FORK so it
// reads fork state (the fork lazily mirrors mainnet for everything else).
const conn = new Connection(FORK_RPC, "confirmed");
const sdk = async (positionId: number, col: BN, debt: BN, modes: { col?: "max"; debt?: "max" } = {}) => {
  const r = await getOperateIx({ vaultId: 80, positionId, colAmount: col, debtAmount: debt, connection: conn, signer: kp.publicKey, includeATASetup: true, colAmountMode: modes.col ?? "exact", debtAmountMode: modes.debt ?? "exact" });
  return { nftId: r.nftId, instructions: r.ixs.map(toRaw), addressLookupTableAddresses: r.addressLookupTableAddresses.map((a) => a.toBase58()) };
};
const open = await step("borrow-open-position-1-nvdax-borrow-20-usdc", () => sdk(0, new BN(100_000_000), new BN(20_000_000)), [NVDAX, USDC]);
if (open?.nftId) {
  await step("borrow-repay-partial-5-usdc", () => sdk(open.nftId!, new BN(0), new BN(-5_000_000)), [NVDAX, USDC]);
  await step("borrow-repay-all-and-withdraw-all", () => sdk(open.nftId!, new BN(0), new BN(-20_000_000), { col: "max", debt: "max" }), [NVDAX, USDC]);
}
mkdirSync("docs/evidence/fork", { recursive: true });
writeFileSync("docs/evidence/fork/jupiter-lend.json", JSON.stringify({ note: "LOCAL Surfpool fork of mainnet-beta; locally generated test keypair funded by cheatcodes. Not mainnet.", wallet, ranAt: new Date().toISOString(), results }, null, 2));
