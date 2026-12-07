import "server-only";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Connection, PublicKey, type TransactionInstruction } from "@solana/web3.js";
import {
  assembleFromInstructions, assertForkTarget, assertMainnet, associatedTokenAddress, decodeLookupTable, forkRefreshRouteAccounts, getLatestBlockhash, getMultipleAccounts,
  inspectSemantics, simulateWithBalanceDiff, PROGRAMS, type BalanceDiff, type LookupTableState, type RawIx, type SemanticInspection,
} from "@axior/solana";
import { fetchJupiterLend, fetchKamino, JUP_LEND, KAMINO_MARKETS, validateOperate, type BorrowMarket, type EarnMarket } from "@axior/lending";
import { targetRpc, putPrepared, PREPARED_TTL_MS, GENERIC, type ExecTarget } from "./execution";
import { evaluatePrepared, type QaPrepared } from "./qa/service";
import { evaluateLive, type LivePrepared } from "./live/policy";

/* ───────────── live markets (LIVE_DATA) ───────────── */
export interface LendingSnapshot {
  borrow: BorrowMarket[];
  earn: EarnMarket[];
  sources: { name: string; ok: boolean; error?: string; fetchedAt: number }[];
}
const g = globalThis as unknown as { __axiorLending?: { at: number; data: LendingSnapshot }; __axiorForkDirty?: Set<string> };
const MARKET_TTL_MS = 60_000;

export async function getLendingMarkets(): Promise<LendingSnapshot> {
  if (g.__axiorLending && Date.now() - g.__axiorLending.at < MARKET_TTL_MS) return g.__axiorLending.data;
  const [jl, km, kx] = await Promise.allSettled([fetchJupiterLend(), fetchKamino(KAMINO_MARKETS.main), fetchKamino(KAMINO_MARKETS.xstocks)]);
  const now = Date.now();
  const data: LendingSnapshot = { borrow: [], earn: [], sources: [] };
  const add = (name: string, r: PromiseSettledResult<{ borrow: BorrowMarket[]; earn: EarnMarket[] }>) => {
    if (r.status === "fulfilled") {
      data.borrow.push(...r.value.borrow);
      data.earn.push(...r.value.earn);
      data.sources.push({ name, ok: true, fetchedAt: now });
    } else data.sources.push({ name, ok: false, error: String((r.reason as Error)?.message ?? r.reason), fetchedAt: now });
  };
  add("jupiter-lend", jl);
  add("kamino-main", km);
  add("kamino-xstocks", kx);
  if (data.sources.some((s) => s.ok)) g.__axiorLending = { at: now, data };
  return data;
}

/* ───────────── transaction preparation ───────────── */
export type LendingAction =
  | { kind: "earn-deposit" | "earn-withdraw"; asset: string; amount: string }
  | { kind: "borrow-operate"; vaultId: number; positionId: number; colAmount: string; debtAmount: string; colMax?: boolean; debtMax?: boolean };

export interface PreparedLending {
  id: string;
  kind: "lending";
  target: ExecTarget;
  wallet: string;
  action: LendingAction;
  description: string;
  nftId: number | null;
  watchedMints: string[];
  unsignedTx: string;
  messageHash: string;
  inspection: SemanticInspection;
  simulation: { ok: boolean; err: unknown; unitsConsumed: number | null; slot: number | null; diffs: BalanceDiff[]; logsTail: string[] };
  policy: { canSign: boolean; reasons: string[] };
  qa?: QaPrepared;
  live?: LivePrepared;
  preparedAt: number;
  expiresAt: number;
}

const toRaw = (ix: TransactionInstruction): RawIx => ({ programId: ix.programId.toBase58(), accounts: ix.keys.map((k) => ({ pubkey: k.pubkey.toBase58(), isSigner: k.isSigner, isWritable: k.isWritable })), data: Buffer.from(ix.data).toString("base64") });
const isAmount = (s: string) => /^\d+$/.test(s) && BigInt(s) > 0n;

async function loadTables(url: string, addrs: string[]) {
  const accs = await getMultipleAccounts(url, addrs);
  const m = new Map<string, LookupTableState>();
  accs.forEach((a, i) => { if (a) m.set(addrs[i]!, decodeLookupTable(addrs[i]!, a.owner, a.data)); });
  return m;
}

/** Earn (Jupiter Lend REST). The API expects the jlToken ATA to exist, so an idempotent create (owned by the wallet) is prepended. */
async function buildEarn(a: Extract<LendingAction, { kind: "earn-deposit" | "earn-withdraw" }>, wallet: string) {
  if (!isAmount(a.amount)) throw Object.assign(new Error("amount must be a positive integer in atomic units"), { status: 400 });
  const snap = await getLendingMarkets();
  const market = snap.earn.find((e) => e.venue === "jupiter-lend" && e.asset.mint === a.asset);
  if (!market?.shareToken) throw Object.assign(new Error("No Jupiter Lend Earn market for this asset"), { status: 400 });
  const r = await fetch(`${JUP_LEND}/earn/${a.kind === "earn-deposit" ? "deposit" : "withdraw"}-instructions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ asset: a.asset, signer: wallet, amount: a.amount }), signal: AbortSignal.timeout(15_000) });
  const j = (await r.json()) as { instructions?: RawIx[]; addressLookupTableAddresses?: string[]; message?: string };
  if (!r.ok || !j.instructions) throw new Error(`Jupiter Lend ${r.status}: ${j.message ?? "no instructions"}`);
  const share = market.shareToken.mint;
  const ata: RawIx = {
    programId: PROGRAMS.ASSOCIATED_TOKEN,
    accounts: [
      { pubkey: wallet, isSigner: true, isWritable: true },
      { pubkey: associatedTokenAddress(wallet, share, PROGRAMS.TOKEN), isSigner: false, isWritable: true },
      { pubkey: wallet, isSigner: false, isWritable: false },
      { pubkey: share, isSigner: false, isWritable: false },
      { pubkey: PROGRAMS.SYSTEM, isSigner: false, isWritable: false },
      { pubkey: PROGRAMS.TOKEN, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([1]).toString("base64"),
  };
  const sym = market.asset.symbol;
  return { instructions: [ata, ...j.instructions], alts: j.addressLookupTableAddresses ?? [], nftId: null, mints: [a.asset, share], receiptMints: [share], description: `${a.kind === "earn-deposit" ? "Supply" : "Withdraw"} ${a.amount} atomic ${sym} ${a.kind === "earn-deposit" ? "to" : "from"} Jupiter Lend Earn` };
}

/**
 * Borrow vault operate via the official @jup-ag/lend SDK, reading state from the TARGET cluster
 * (so positions created on a local fork can be repaid/withdrawn there; the hosted API reads mainnet only).
 */
async function buildBorrow(a: Extract<LendingAction, { kind: "borrow-operate" }>, wallet: string, url: string) {
  const colAmount = a.colMax ? "-1" : a.colAmount;
  const debtAmount = a.debtMax ? "-1" : a.debtAmount;
  validateOperate({ vaultId: a.vaultId, positionId: a.positionId, signer: wallet, colAmount, debtAmount });
  const snap = await getLendingMarkets();
  const vault = snap.borrow.find((b) => b.venue === "jupiter-lend" && b.id === String(a.vaultId));
  if (!vault) throw Object.assign(new Error(`Unknown Jupiter Lend vault ${a.vaultId}`), { status: 400 });
  const [{ getOperateIx }, { default: BN }] = await Promise.all([import("@jup-ag/lend/borrow"), import("bn.js")]);
  const r = await getOperateIx({
    vaultId: a.vaultId, positionId: a.positionId, colAmount: new BN(colAmount), debtAmount: new BN(debtAmount),
    connection: new Connection(url, "confirmed"), signer: new PublicKey(wallet), includeATASetup: true,
    colAmountMode: a.colMax ? "max" : "exact", debtAmountMode: a.debtMax ? "max" : "exact",
  });
  const parts: string[] = [];
  if (a.colMax) parts.push(`withdraw all ${vault.collateral.symbol}`);
  else if (colAmount !== "0") parts.push(`${colAmount.startsWith("-") ? "withdraw" : "deposit"} ${colAmount.replace("-", "")} atomic ${vault.collateral.symbol}`);
  if (a.debtMax) parts.push(`repay all ${vault.debt.symbol}`);
  else if (debtAmount !== "0") parts.push(`${debtAmount.startsWith("-") ? "repay" : "borrow"} ${debtAmount.replace("-", "")} atomic ${vault.debt.symbol}`);
  return { instructions: r.ixs.map(toRaw), alts: r.addressLookupTableAddresses.map((x) => x.toBase58()), nftId: r.nftId, mints: [vault.collateral.mint, vault.debt.mint], receiptMints: [] as string[], description: `Jupiter Lend vault ${a.vaultId} (${vault.collateral.symbol}→${vault.debt.symbol}) position ${a.positionId === 0 ? "new" : `#${a.positionId}`}: ${parts.join(", ")}` };
}

/**
 * Accounts written by fork transactions (fork-wide, all wallets). Persisted to a local file next to the fork
 * (FORK_STATE_FILE, default <os tmp>/axior-fork-dirty.json) so a server restart or the CLI evidence scripts
 * share the same view. A stale entry after a Surfpool restart only skips a re-sync, which is harmless.
 */
const forkStateFile = () => process.env.FORK_STATE_FILE ?? join(tmpdir(), "axior-fork-dirty.json");
export function forkDirty(): Set<string> {
  if (!g.__axiorForkDirty) {
    g.__axiorForkDirty = new Set();
    try { for (const k of JSON.parse(readFileSync(forkStateFile(), "utf8")) as string[]) g.__axiorForkDirty.add(k); } catch { /* none yet */ }
  }
  return g.__axiorForkDirty;
}
export function markForkDirty(keys: string[]) {
  const d = forkDirty();
  for (const k of keys) d.add(k);
  try { writeFileSync(forkStateFile(), JSON.stringify([...d])); } catch { /* best effort */ }
}

async function warmAccounts(url: string, keys: string[]) {
  const uniq = [...new Set(keys)];
  for (let i = 0; i < uniq.length; i += 16) {
    await Promise.all(uniq.slice(i, i + 16).map((k) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [k, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }] }) }).catch(() => undefined)));
  }
}

/** prepare → inspect → simulate. The server never signs. Mainnet results are simulation-only. */
export async function prepareLending(req: { target: ExecTarget; wallet: string; action: LendingAction }): Promise<PreparedLending> {
  const url = targetRpc(req.target);
  if (req.target === "fork") await assertForkTarget(url);
  else await assertMainnet(url);
  const build = () => (req.action.kind === "borrow-operate" ? buildBorrow(req.action, req.wallet, url) : buildEarn(req.action, req.wallet));
  let built = await build();
  if (req.target === "fork") {
    // Re-sync protocol accounts this operation touches from mainnet, except accounts already written on this fork
    // session (forkDirty), so fork-created positions stay consistent with the vault state that created them.
    // Surfpool re-fetches reset/cold accounts lazily and a cold batch read can report an existing account as missing,
    // which makes the SDK add an InitTick for a tick that exists. So: reset, warm every account individually, then rebuild.
    const touched = built.instructions.flatMap((i) => i.accounts.map((a) => a.pubkey));
    for (const t of (await loadTables(url, built.alts)).values()) touched.push(...t.addresses);
    await forkRefreshRouteAccounts(url, touched, req.wallet, fetch, forkDirty());
    if (req.action.kind === "borrow-operate") {
      await warmAccounts(url, touched);
      built = await build();
      await warmAccounts(url, built.instructions.flatMap((i) => i.accounts.map((a) => a.pubkey)));
      built = await build();
    }
  }
  const tables = await loadTables(url, built.alts);
  const { blockhash } = await getLatestBlockhash(url);
  const tx = assembleFromInstructions(built.instructions, req.wallet, blockhash, tables, built.alts);
  const inspection = await inspectSemantics(tx, { wallet: req.wallet, mints: built.mints, tables });
  const unsignedTx = Buffer.from(tx.serialize()).toString("base64");
  // Watch the wallet's ATAs for the involved mints (both token programs; the one that exists reports).
  const watch: { account: string; kind: "lamports" | "token" }[] = [{ account: req.wallet, kind: "lamports" }];
  for (const m of built.mints) for (const prog of [PROGRAMS.TOKEN, PROGRAMS.TOKEN_2022]) watch.push({ account: associatedTokenAddress(req.wallet, m, prog), kind: "token" });
  const sim = await simulateWithBalanceDiff(url, unsignedTx, watch);
  const reasons: string[] = [];
  if (!inspection.ok) reasons.push(...inspection.findings.filter((f) => f.severity === "block").map((f) => f.message));
  if (!sim.ok) reasons.push(`Simulation failed: ${JSON.stringify(sim.err)}`);
  // Mainnet is simulate-only unless the restricted QA gate (default OFF, never on public production) is enabled and
  // evaluates this exact transaction as eligible. Evaluation only; nothing is reserved or signed here.
  let qa: QaPrepared | undefined;
  let live: LivePrepared | undefined;
  if (req.target === "mainnet") {
    qa = await evaluatePrepared({ wallet: req.wallet, diffs: sim.diffs, simulatedOk: inspection.ok && sim.ok });
    if (qa.enabled) {
      if (!qa.eligible) reasons.push(`Mainnet QA gate: ${qa.reasons.join("; ")}`);
    } else {
      live = await evaluateLive({
        diffs: sim.diffs, receiptMints: built.receiptMints, inspectionOk: inspection.ok, simulationOk: sim.ok, ttlMs: PREPARED_TTL_MS,
        ticket: { kind: "lending", wallet: req.wallet, messageHash: inspection.messageHash, lending: { description: built.description, nftId: built.nftId, vaultId: req.action.kind === "borrow-operate" ? req.action.vaultId : null } },
      });
      // When off: "Mainnet signing and broadcast are disabled" (MAINNET_BROADCAST_ENABLED is the kill switch).
      reasons.push(...live.reasons.filter((r) => !GENERIC.has(r)));
    }
  }
  const now = Date.now();
  const p: PreparedLending = {
    id: randomUUID(), kind: "lending", target: req.target, wallet: req.wallet, action: req.action, description: built.description, nftId: built.nftId, watchedMints: built.mints,
    unsignedTx, messageHash: inspection.messageHash, inspection,
    simulation: { ok: sim.ok, err: sim.err, unitsConsumed: sim.unitsConsumed, slot: sim.slot, diffs: sim.diffs.filter((d) => d.before !== "0" || d.after !== "0" || d.kind === "lamports"), logsTail: sim.logs.slice(-8) },
    policy: { canSign: reasons.length === 0, reasons }, qa, live, preparedAt: now, expiresAt: now + PREPARED_TTL_MS,
  };
  putPrepared(p);
  return p;
}
