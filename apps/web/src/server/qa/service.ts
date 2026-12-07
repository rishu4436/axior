import "server-only";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { resolveQa } from "@axior/config";
import type { BalanceDiff } from "@axior/solana";
import { ctx } from "../context";
import { QaGate, fmtUsd, notionalMicro, type QaEvaluation } from "./gate";
import { FileLedger } from "./ledger";
import { legsFromDiffs, priceIdsFor } from "./pricing";

const g = globalThis as unknown as { __axiorQa?: QaGate };

/** Process-wide QA gate. When QA_MODE is off this is a disabled gate that refuses everything. */
export function qaGate(): QaGate {
  if (!g.__axiorQa) {
    const cfg = resolveQa(ctx().env);
    g.__axiorQa = new QaGate(cfg, new FileLedger(cfg.ledgerPath), { killEngaged: () => existsSync(cfg.killFile) });
  }
  return g.__axiorQa;
}

export const qaEnabled = () => qaGate().cfg.enabled;

/** Engage the kill switch (can only be released by deleting the kill file or restarting without QA_KILL_SWITCH). */
export function engageKill(reason: string) {
  const gate = qaGate();
  if (!gate.cfg.enabled) return false;
  mkdirSync(dirname(gate.cfg.killFile), { recursive: true });
  writeFileSync(gate.cfg.killFile, `${new Date().toISOString()} ${reason.slice(0, 120)}\n`, { mode: 0o600 });
  return true;
}

export interface QaPrepared {
  enabled: boolean;
  eligible: boolean;
  notionalUsd: string | null;
  notionalMicro: string | null;
  remainingUsd: string;
  perTxCapUsd: string;
  codes: string[];
  reasons: string[];
}

/** Evaluate a MAINNET prepared transaction against the QA gate. Never reserves anything. */
export async function evaluatePrepared(p: { wallet: string; diffs: BalanceDiff[]; simulatedOk: boolean }): Promise<QaPrepared> {
  const gate = qaGate();
  if (!gate.cfg.enabled) return { enabled: false, eligible: false, notionalUsd: null, notionalMicro: null, remainingUsd: "0.00", perTxCapUsd: "0.00", codes: ["QA_DISABLED"], reasons: ["QA mode is off"] };
  let micro: bigint | null = null;
  try {
    const env = await ctx().cg.simplePrice(priceIdsFor(p.diffs));
    const prices = Object.fromEntries(Object.entries(env.data).map(([id, v]) => [id, v.usd]));
    const n = notionalMicro(legsFromDiffs(p.diffs, prices));
    micro = n.ok ? n.micro : null;
  } catch {
    micro = null; // price source unavailable: fail closed
  }
  const ev: QaEvaluation = gate.evaluate({ wallet: p.wallet, notionalMicro: micro, simulatedOk: p.simulatedOk });
  return { enabled: true, eligible: ev.allowed, notionalUsd: micro === null ? null : fmtUsd(micro), notionalMicro: micro === null ? null : micro.toString(), remainingUsd: fmtUsd(ev.remainingMicro), perTxCapUsd: fmtUsd(ev.perTxCapMicro), codes: ev.codes, reasons: ev.reasons };
}
