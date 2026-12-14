import { Dec } from "@axior/financial-engine";
import type { AssetRecord } from "@axior/asset-registry";
import type { Fill } from "@axior/paper-trading";
import type { ApiOk } from "./api";
import type { PriceMap } from "./types";
import type { StoredReceipt } from "../store/app";

type Mark = { usd: number; observedAt: number };
type Side = "BUY" | "SELL";
type Leg = Pick<AssetRecord, "id" | "coingeckoId" | "verification">;
export interface SpotBenchmark {
  side: Side | null;
  capturedAt: number;
  market: Mark | null;
  sol: Mark | null;
  reason?: "STALE" | "MISSING" | "UNSUPPORTED";
}

// Independent of any authorization policy. Never substitute a later price on the receipt.
const MAX_MARK_AGE_MS = 120_000;
export function captureBenchmark(input: Leg, output: Leg, prices: ApiOk<PriceMap> | undefined, now: number): SpotBenchmark {
  const side = input.id === "usdc" ? "BUY" : output.id === "usdc" ? "SELL" : null;
  const base = side === "BUY" ? output : input;
  const snap: SpotBenchmark = { side, capturedAt: now, market: null, sol: null };
  if (!side || !base.coingeckoId || input.verification !== "VERIFIED" || output.verification !== "VERIFIED") {
    return { ...snap, reason: "UNSUPPORTED" };
  }
  if (!prices || prices.meta?.cacheStatus?.includes("STALE")) return { ...snap, reason: prices ? "STALE" : "MISSING" };

  const read = (id: string): Mark | null => {
    const p = prices.data[id];
    if (!p || !p.usd || p.usd <= 0 || !Number.isFinite(p.usd) || p.usd >= 1e21) return null;
    const at = p.lastUpdatedAt;
    if (!at || !Number.isSafeInteger(at) || at > now || now - at >= MAX_MARK_AGE_MS) return null;
    return { usd: p.usd, observedAt: at };
  };
  const market = read(base.coingeckoId);
  if (!market) return { ...snap, reason: prices.data[base.coingeckoId]?.lastUpdatedAt ? "STALE" : "MISSING" };
  return { ...snap, market, sol: read("solana") };
}

/** Positive means adverse on both sides. The fee is additive to reference cost.
 * Output shortfall vs the Jupiter quote uses a different benchmark and is never added here. */
function compare(side: Side, quantity: Dec, quoteQty: Dec, mark: Dec, fee: Dec | null) {
  if (!quantity.isPositive() || !quoteQty.isPositive() || !mark.isPositive()) return null;
  const referenceNotional = quantity.mul(mark);
  if (!referenceNotional.isPositive()) return null;
  const gap = side === "BUY" ? quoteQty.sub(referenceNotional) : referenceNotional.sub(quoteQty);
  return {
    gap, gapBps: gap.mul("10000").div(referenceNotional),
    total: fee ? gap.add(fee) : null,
  };
}

export function spotQuality(r: StoredReceipt) {
  const input = Dec.fromAtomic(BigInt(r.actualInAtomic), r.inputDecimals);
  const output = Dec.fromAtomic(BigInt(r.actualOutAtomic), r.outputDecimals);
  const quoted = Dec.fromAtomic(BigInt(r.quotedOutAtomic), r.outputDecimals);
  const quotedInput = r.quotedInAtomic ? Dec.fromAtomic(BigInt(r.quotedInAtomic), r.inputDecimals) : null;
  const min = Dec.fromAtomic(BigInt(r.minimumOutAtomic), r.outputDecimals);
  const fee = Dec.fromAtomic(BigInt(r.feeLamports), 9);
  const snap = r.benchmark;
  const feeUsd = snap?.sol ? fee.mul(Dec.fromNumberUnsafe(snap.sol.usd)) : null;
  const buy = snap?.side === "BUY";
  const baseQty = buy ? output : input;
  const quoteQty = buy ? input : output;
  const quotePrice = snap?.side && quotedInput?.isPositive() && quoted.isPositive()
    ? (buy ? quotedInput.div(quoted) : quoted.div(quotedInput)) : null;
  const fillPrice = snap?.side && baseQty.isPositive() && quoteQty.isPositive() ? quoteQty.div(baseQty) : null;
  const reference = snap?.market && snap.side
    ? compare(snap.side, baseQty, quoteQty, Dec.fromNumberUnsafe(snap.market.usd), feeUsd) : null;
  return { input, output, quoted, min, fee, feeUsd, quotePrice, fillPrice, reference };
}

export function paperSpotQuality(f: Fill) {
  if (f.instrument !== "SPOT" || (f.side !== "BUY" && f.side !== "SELL") || !f.referencePrice || !f.fillPrice) return null;
  const quantity = Dec.from(f.quantity);
  return compare(f.side, quantity, quantity.mul(f.fillPrice), Dec.from(f.referencePrice), f.fee ? Dec.from(f.fee) : null);
}
