import { Dec } from "@axior/financial-engine";
import { bpsOf, linearImpactFeeBps } from "./math";
import type { PerpTrade } from "./api";

export interface ReconcileCheck {
  item: string;
  expected: string | null;
  reported: string;
  /** Within one cent (API values are rounded to cents). */
  match: boolean | null;
  note?: string;
}

/**
 * Settlement reconciliation of one executed Jupiter Perps trade (a keeper
 * fill, as reported by perps-api /v1/trades) against the program parameters
 * AXIOR used to estimate it. Shows exactly which fee components the estimate
 * reproduces. Inputs are the custody's base-fee BPS and impact scalar at the
 * time of evaluation; if Jupiter changed them since the fill, the check flags it.
 */
export function reconcilePerpTrade(t: PerpTrade, params: { baseFeeBps: bigint; tradeImpactFeeScalar: bigint }): ReconcileCheck[] {
  const size = Dec.from(t.size);
  const cent = Dec.from("0.01");
  const near = (a: Dec, b: Dec) => a.sub(b).abs().lte(cent);
  const out: ReconcileCheck[] = [];
  const base = bpsOf(size, params.baseFeeBps);
  out.push({ item: `Base fee (${params.baseFeeBps} bps of size)`, expected: base.toString(2), reported: t.baseFee, match: near(base, Dec.from(t.baseFee)) });
  const implBps = linearImpactFeeBps(size, params.tradeImpactFeeScalar);
  if (implBps === null) out.push({ item: "Linear price impact fee", expected: null, reported: t.priceImpactFee, match: null, note: "stable custody: no linear impact" });
  else {
    const imp = bpsOf(size, implBps);
    out.push({
      item: `Linear price impact fee (${implBps} bps)`,
      expected: imp.toString(2),
      reported: t.priceImpactFee,
      match: near(imp, Dec.from(t.priceImpactFee)),
      note: "additive impact fee (imbalance-dependent) is not modelled; a mismatch above linear means it applied",
    });
  }
  const sum = Dec.from(t.baseFee).add(t.borrowFee).add(t.liquidationFee).add(t.priceImpactFee);
  out.push({ item: "Fee components sum to total fee", expected: sum.toString(2), reported: t.fee, match: near(sum, Dec.from(t.fee)) });
  return out;
}

/** Implied average hourly borrow rate from a decrease fill: borrowFee / (size × hours). */
export function impliedHourlyBorrowRate(sizeUsd: Dec, borrowFee: Dec, openedAtSec: number, closedAtSec: number): Dec | null {
  const hours = Dec.from(BigInt(closedAtSec - openedAtSec)).div("3600");
  if (!hours.isPositive() || !sizeUsd.isPositive()) return null;
  return borrowFee.div(sizeUsd.mul(hours));
}
