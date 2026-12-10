import "server-only";
import { randomUUID } from "node:crypto";
import { VersionedTransaction } from "@solana/web3.js";
import {
  assembleSwapTransaction, assertForkTarget, forkRefreshRouteAccounts, assertMainnet, associatedTokenAddress, decodeLookupTable, getLatestBlockhash, getMultipleAccounts,
  inspectSemantics, simulateWithBalanceDiff, type LookupTableState, type SemanticInspection, type BalanceDiff,
} from "@axior/solana";
import { resolveTradableMint } from "@axior/asset-registry";
import type { MintWarning } from "@/lib/unreviewed";
import { admitPair } from "./unreviewed";
import { ctx } from "./context";
import { jupiterBuild } from "./jupiter";
import { evaluatePrepared, type QaPrepared } from "./qa/service";
import { evaluateLive, type LivePrepared } from "./live/policy";

export type ExecTarget = "mainnet" | "fork";

export interface PreparedExecution {
  id: string;
  kind?: "swap";
  target: ExecTarget;
  wallet: string;
  inputMint: string;
  outputMint: string;
  quote: { inAmount: string; outAmount: string; minimumOut: string; slippageBps: number; priceImpactPct: string | null; route: string[] };
  unsignedTx: string;
  messageHash: string;
  inspection: SemanticInspection;
  simulation: { ok: boolean; err: unknown; unitsConsumed: number | null; slot: number | null; diffs: BalanceDiff[]; logsTail: string[] };
  /** Output delta the simulation predicts for the wallet's output token account. */
  simulatedOutAtomic: string | null;
  policy: { canSign: boolean; reasons: string[] };
  /** Restricted mainnet QA evaluation (mainnet target only). Absent for fork. */
  qa?: QaPrepared;
  /** Public user-signed mainnet execution evaluation (mainnet target only). Carries the submit ticket when eligible. */
  live?: LivePrepared;
  /** Tokens in this swap that are NOT reviewed by AXIOR, with their on-chain/Jupiter warnings (never blocking). */
  unreviewed: { mint: string; symbol: string; warnings: MintWarning[] }[];
  preparedAt: number;
  expiresAt: number;
}

/** In-memory store (process-local). Prepared transactions expire after 60 s (blockhash lifetime is ~60-90 s). */
type AnyPrepared = PreparedExecution | import("./lending").PreparedLending;
const g = globalThis as unknown as { __axiorPrepared?: Map<string, AnyPrepared> };
const store = (g.__axiorPrepared ??= new Map());
export const PREPARED_TTL_MS = 60_000;
/** Live-policy reasons that duplicate the inspection/simulation reasons already listed. */
export const GENERIC = new Set(["Transaction inspection did not pass", "Mainnet simulation did not succeed"]);

export function putPrepared(p: AnyPrepared) {
  store.set(p.id, p);
  if (store.size > 500) for (const k of [...store.keys()].slice(0, 250)) store.delete(k);
}

export function getPrepared(id: string): AnyPrepared | undefined {
  const p = store.get(id);
  if (p && Date.now() > p.expiresAt) {
    store.delete(id);
    return undefined;
  }
  return p;
}

export function targetRpc(target: ExecTarget): string {
  const c = ctx();
  if (target === "fork") {
    if (!c.env.FORK_RPC_URL) throw Object.assign(new Error("Fork execution is not configured on this server (FORK_RPC_URL unset). It is available only when AXIOR runs locally next to a Surfpool node."), { status: 403 });
    return c.env.FORK_RPC_URL;
  }
  return c.rpcUrl;
}

async function loadTables(url: string, addrs: string[]) {
  const accs = await getMultipleAccounts(url, addrs);
  const m = new Map<string, LookupTableState>();
  accs.forEach((a, i) => { if (a) m.set(addrs[i]!, decodeLookupTable(addrs[i]!, a.owner, a.data)); });
  return m;
}

/** Quote → prepare → inspect → simulate. No signing happens on the server, ever. */
export async function prepareSwap(req: { target: ExecTarget; inputMint: string; outputMint: string; amount: string; slippageBps: number; wallet: string }): Promise<PreparedExecution> {
  const url = targetRpc(req.target);
  if (req.target === "fork") await assertForkTarget(url);
  else await assertMainnet(url);
  // Non-reviewed mints are admitted only by the server's own on-chain + Jupiter-search check (never client input).
  const { admitted, tokens } = await admitPair([req.inputMint, req.outputMint]);
  const build = await jupiterBuild({ inputMint: req.inputMint, outputMint: req.outputMint, amount: req.amount, slippageBps: req.slippageBps, taker: req.wallet, admitted });
  const tables = await loadTables(url, Object.keys(build.addressesByLookupTableAddress ?? {}));
  const { blockhash } = await getLatestBlockhash(url);
  const tx = assembleSwapTransaction(build, req.wallet, blockhash, tables);
  const inspection = await inspectSemantics(tx, { wallet: req.wallet, mints: [req.inputMint, req.outputMint], tables });
  const inA = resolveTradableMint(req.inputMint, admitted), outA = resolveTradableMint(req.outputMint, admitted);
  const ataIn = associatedTokenAddress(req.wallet, req.inputMint, inA.tokenProgram);
  const ataOut = associatedTokenAddress(req.wallet, req.outputMint, outA.tokenProgram);
  const unsignedTx = Buffer.from(tx.serialize()).toString("base64");
  if (req.target === "fork") await forkRefreshRouteAccounts(url, inspection.accounts.map((a) => a.pubkey), req.wallet);
  const sim = await simulateWithBalanceDiff(url, unsignedTx, [{ account: req.wallet, kind: "lamports" }, { account: ataIn, kind: "token" }, { account: ataOut, kind: "token" }]);
  const outDiff = req.outputMint === "So11111111111111111111111111111111111111112" ? null : sim.diffs[2]?.delta ?? null;

  const reasons: string[] = [];
  if (!inspection.ok) reasons.push(...inspection.findings.filter((f) => f.severity === "block").map((f) => f.message));
  if (!sim.ok) reasons.push(`Simulation failed: ${JSON.stringify(sim.err)}`);
  if (sim.ok && outDiff !== null && BigInt(outDiff) < BigInt(build.otherAmountThreshold)) reasons.push(`Simulated output ${outDiff} is below the minimum ${build.otherAmountThreshold}`);
  // Mainnet is simulate-only unless the restricted QA gate (default OFF, never on public production) is enabled and
  // evaluates this exact transaction as eligible. Evaluation only; nothing is reserved or signed here.
  let qa: QaPrepared | undefined;
  let live: LivePrepared | undefined;
  if (req.target === "mainnet") {
    const minOk = !(sim.ok && outDiff !== null && BigInt(outDiff) < BigInt(build.otherAmountThreshold));
    qa = await evaluatePrepared({ wallet: req.wallet, diffs: sim.diffs, simulatedOk: inspection.ok && sim.ok });
    if (qa.enabled) {
      if (!qa.eligible) reasons.push(`Mainnet QA gate: ${qa.reasons.join("; ")}`);
    } else {
      // Public user-signed execution: every guardrail is evaluated server-side; a ticket is issued only when all pass.
      live = await evaluateLive({
        // An unreviewed leg has no trusted price; it trades only against USDC/SOL (validateQuoteRequest), and that
        // reviewed, priced leg sizes the USD cap. The unreviewed mint is excluded from valuation, never priced from Jupiter.
        diffs: sim.diffs, receiptMints: admitted.map((a) => a.mint), inspectionOk: inspection.ok, simulationOk: sim.ok && minOk, slippageBps: build.slippageBps, ttlMs: PREPARED_TTL_MS,
        ticket: { kind: "swap", wallet: req.wallet, messageHash: inspection.messageHash, swap: { inputMint: req.inputMint, outputMint: req.outputMint, inAmount: build.inAmount, outAmount: build.outAmount, minimumOut: build.otherAmountThreshold } },
      });
      reasons.push(...live.reasons.filter((r) => !GENERIC.has(r)));
    }
  }
  const now = Date.now();
  const p: PreparedExecution = {
    id: randomUUID(),
    kind: "swap",
    target: req.target,
    wallet: req.wallet,
    inputMint: req.inputMint,
    outputMint: req.outputMint,
    quote: { inAmount: build.inAmount, outAmount: build.outAmount, minimumOut: build.otherAmountThreshold, slippageBps: build.slippageBps, priceImpactPct: build.priceImpactPct ?? null, route: build.routePlan.map((r) => `${r.swapInfo.label ?? "?"} ${r.percent ?? "?"}%`) },
    unsignedTx,
    messageHash: inspection.messageHash,
    inspection,
    simulation: { ok: sim.ok, err: sim.err, unitsConsumed: sim.unitsConsumed, slot: sim.slot, diffs: sim.diffs, logsTail: sim.logs.slice(-8) },
    simulatedOutAtomic: outDiff,
    policy: { canSign: reasons.length === 0, reasons },
    qa,
    live,
    unreviewed: tokens.map((t) => ({ mint: t.mint, symbol: t.record.symbol, warnings: t.warnings })),
    preparedAt: now,
    expiresAt: now + PREPARED_TTL_MS,
  };
  putPrepared(p);
  return p;
}

export function deserialize(b64: string) {
  return VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
}
