import { Dec } from "./decimal";

/** Basis points denominator. */
export const BPS = 10_000n;

/** Shared by the paper order planner and execution ledger. */
export function simulatedFillPrice(side: "BUY" | "SELL", reference: Dec, slippageBps: number): Dec {
  const f = Dec.from(BigInt(slippageBps)).div("10000");
  return side === "BUY" ? reference.mul(Dec.ONE.add(f), "CEIL") : reference.mul(Dec.ONE.sub(f), "FLOOR");
}

export function simulatedSpotAmounts(qty: Dec, fillPrice: Dec, feeBps: number) {
  const gross = qty.mul(fillPrice);
  const fee = Dec.fromRaw(feeAtomic(gross.raw, feeBps));
  return { gross, fee };
}

/** Cap gross spend before converting to units so the rounded-up fee also fits. */
export function affordableSpotQuantity(budget: Dec, fillPrice: Dec, feeBps: number, decimals: number): Dec {
  const gross = budget.div(Dec.ONE.add(Dec.from(BigInt(feeBps)).div("10000")), "FLOOR");
  return gross.div(fillPrice, "FLOOR").round(decimals, "FLOOR");
}

/**
 * Minimum output given a quoted output (atomic units) and slippage tolerance
 * in bps. Rounds DOWN so the user-protecting threshold is never overstated.
 * Matches Jupiter's `otherAmountThreshold` semantics for ExactIn swaps.
 */
export function minimumReceived(quotedOutAtomic: bigint, slippageBps: number): bigint {
  if (quotedOutAtomic < 0n) throw new RangeError("quotedOut must be >= 0");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 10_000) {
    throw new RangeError("slippageBps must be an integer in [0, 10000]");
  }
  return (quotedOutAtomic * (BPS - BigInt(slippageBps))) / BPS; // bigint division floors for positives
}

/** Fee in atomic units for an amount and fee bps, rounded UP (fees are never understated). */
export function feeAtomic(amountAtomic: bigint, feeBps: number): bigint {
  if (feeBps < 0 || !Number.isInteger(feeBps)) throw new RangeError("feeBps must be a non-negative integer");
  const n = amountAtomic * BigInt(feeBps);
  return n === 0n ? 0n : (n + BPS - 1n) / BPS;
}

/** Execution price = quote-asset amount per base-asset unit. */
export function executionPrice(baseAmount: Dec, quoteAmount: Dec): Dec {
  if (baseAmount.isZero()) throw new RangeError("baseAmount must be non-zero");
  return quoteAmount.div(baseAmount);
}

/**
 * Signed execution shortfall versus a reference price, in bps.
 * Positive = worse than reference for the trader.
 * BUY: (exec - ref)/ref ; SELL: (ref - exec)/ref.
 */
export function shortfallBps(side: "BUY" | "SELL", execPrice: Dec, referencePrice: Dec): Dec {
  if (!referencePrice.isPositive()) throw new RangeError("referencePrice must be positive");
  const diff = side === "BUY" ? execPrice.sub(referencePrice) : referencePrice.sub(execPrice);
  return diff.div(referencePrice).mul("10000");
}

export interface Lot {
  quantity: Dec;
  /** Total cost basis including fees, in quote currency. */
  costBasis: Dec;
}

/** Weighted-average-cost position after a buy. */
export function applyBuy(lot: Lot, qty: Dec, totalCost: Dec): Lot {
  if (!qty.isPositive()) throw new RangeError("qty must be positive");
  return { quantity: lot.quantity.add(qty), costBasis: lot.costBasis.add(totalCost) };
}

/**
 * Average-cost sell. Returns the remaining lot and realized PnL.
 * Cost removed is proportional (qty / quantity) of the basis, rounded HALF_EVEN.
 */
export function applySell(lot: Lot, qty: Dec, netProceeds: Dec): { lot: Lot; realizedPnl: Dec; costRemoved: Dec } {
  if (!qty.isPositive()) throw new RangeError("qty must be positive");
  if (qty.gt(lot.quantity)) throw new RangeError("Cannot sell more than held");
  const costRemoved = qty.eq(lot.quantity) ? lot.costBasis : lot.costBasis.mul(qty).div(lot.quantity);
  return {
    lot: { quantity: lot.quantity.sub(qty), costBasis: lot.costBasis.sub(costRemoved) },
    realizedPnl: netProceeds.sub(costRemoved),
    costRemoved,
  };
}

export function averageEntry(lot: Lot): Dec | null {
  return lot.quantity.isZero() ? null : lot.costBasis.div(lot.quantity);
}

export function unrealizedSpotPnl(lot: Lot, markPrice: Dec): Dec {
  return lot.quantity.mul(markPrice).sub(lot.costBasis);
}
