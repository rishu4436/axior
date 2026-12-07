import "server-only";
import { resolveLive, type LiveConfig } from "@axior/config";
import type { BalanceDiff } from "@axior/solana";
import { ctx } from "../context";
// Pure valuation helpers shared with the QA gate (no gate state, no broadcast capability).
import { fmtUsd, notionalMicro, toMicro } from "../qa/gate";
import { legsFromDiffs, priceIdsFor } from "../qa/pricing";
import { issueTicket, type TicketBody } from "./ticket";

export interface LivePrepared {
  enabled: boolean;
  eligible: boolean;
  notionalUsd: string | null;
  maxTxUsd: string;
  reasons: string[];
  /** Present only when eligible: the HMAC-bound ticket the submit route requires. */
  ticket?: string;
  ticketExpiresAt?: number;
}

export const liveConfig = (): LiveConfig => resolveLive(ctx().env);

/** Value a simulated transaction in USD from the wallet's balance changes. Unknown prices fail closed (null). */
export async function valueDiffs(diffs: BalanceDiff[]): Promise<bigint | null> {
  try {
    const env = await ctx().cg.simplePrice(priceIdsFor(diffs));
    const prices = Object.fromEntries(Object.entries(env.data).map(([id, v]) => [id, v.usd]));
    const n = notionalMicro(legsFromDiffs(diffs, prices));
    return n.ok ? n.micro : null;
  } catch {
    return null;
  }
}

/** Pure guardrail decision (unit-tested). */
export function decideLive(cfg: LiveConfig, x: { inspectionOk: boolean; simulationOk: boolean; notionalMicro: bigint | null; slippageBps?: number }): { eligible: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!cfg.enabled) reasons.push(cfg.reason);
  if (!x.inspectionOk) reasons.push("Transaction inspection did not pass");
  if (!x.simulationOk) reasons.push("Mainnet simulation did not succeed");
  if (x.slippageBps !== undefined && x.slippageBps > cfg.maxSlippageBps) reasons.push(`Slippage ${x.slippageBps} bps exceeds the maximum ${cfg.maxSlippageBps} bps`);
  if (x.notionalMicro === null) reasons.push("The transaction's USD value could not be determined from trusted prices (fails closed)");
  else if (x.notionalMicro > toMicro(cfg.maxTxUsd)) reasons.push(`Transaction value ~$${fmtUsd(x.notionalMicro)} exceeds the per-transaction limit of $${cfg.maxTxUsd}`);
  return { eligible: reasons.length === 0, reasons };
}

/**
 * Drop balance changes in protocol receipt tokens (e.g. Jupiter Lend jlUSDC share tokens) from valuation. They have no
 * independent price, and the underlying-asset leg of the same transaction (priced) sizes the operation. Only mints the
 * server itself derived from the protocol market are ever passed here; any other unpriced token still fails closed.
 */
export function valuableDiffs(diffs: BalanceDiff[], receiptMints: string[] = []): BalanceDiff[] {
  const skip = new Set(receiptMints);
  return diffs.filter((d) => !(d.kind === "token" && d.mint && skip.has(d.mint)));
}

export async function evaluateLive(p: { diffs: BalanceDiff[]; receiptMints?: string[]; inspectionOk: boolean; simulationOk: boolean; slippageBps?: number; ticket: Omit<TicketBody, "v" | "notionalUsd" | "exp">; ttlMs: number }): Promise<LivePrepared> {
  const cfg = liveConfig();
  if (!cfg.enabled) return { enabled: false, eligible: false, notionalUsd: null, maxTxUsd: cfg.maxTxUsd, reasons: [cfg.reason] };
  const micro = p.simulationOk ? await valueDiffs(valuableDiffs(p.diffs, p.receiptMints)) : null;
  const d = decideLive(cfg, { inspectionOk: p.inspectionOk, simulationOk: p.simulationOk, notionalMicro: micro, slippageBps: p.slippageBps });
  const out: LivePrepared = { enabled: true, eligible: d.eligible, notionalUsd: micro === null ? null : fmtUsd(micro), maxTxUsd: cfg.maxTxUsd, reasons: d.reasons };
  if (d.eligible && micro !== null) {
    const exp = Date.now() + p.ttlMs;
    out.ticket = issueTicket({ v: 1, ...p.ticket, notionalUsd: fmtUsd(micro), exp }, ctx().env.EXECUTION_TICKET_SECRET!);
    out.ticketExpiresAt = exp;
  }
  return out;
}
