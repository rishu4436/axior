import { Dec } from "./decimal";

/**
 * Spot True-Cost breakdown (spec §14.1). Every component is in quote-currency
 * (USD) terms and is either a KNOWN charge or an ESTIMATE. Price impact is
 * measured once (quoted vs reference) and slippage tolerance is NOT added on
 * top — tolerance is a protection bound, not an expected cost — to avoid
 * double counting.
 */
export interface SpotCostInput {
  side: "BUY" | "SELL";
  /** Reference mid/market price (quote per base) from an independent source, with timestamp. */
  referencePrice: Dec | null;
  /** Quoted execution price (quote per base) implied by the executable quote. */
  quotedPrice: Dec;
  /** Base-asset quantity of the trade. */
  baseQty: Dec;
  /** Explicit venue/route fees in USD, if the route reports them. */
  tradingFeeUsd: Dec | null;
  integratorFeeUsd: Dec;
  networkFeeUsd: Dec | null;
  priorityFeeUsd: Dec | null;
}

export interface CostLine {
  label: string;
  usd: Dec | null;
  kind: "KNOWN" | "ESTIMATE" | "UNAVAILABLE";
}

export interface SpotCostBreakdown {
  lines: CostLine[];
  /** Sum of non-null lines. */
  totalKnownAndEstimatedUsd: Dec;
  /** Total as bps of trade notional at quoted price. */
  totalBps: Dec | null;
}

export function spotTrueCost(i: SpotCostInput): SpotCostBreakdown {
  const lines: CostLine[] = [];
  let impact: Dec | null = null;
  if (i.referencePrice && i.referencePrice.isPositive()) {
    const perUnit = i.side === "BUY" ? i.quotedPrice.sub(i.referencePrice) : i.referencePrice.sub(i.quotedPrice);
    impact = perUnit.mul(i.baseQty);
  }
  lines.push({ label: "Price impact & spread vs reference", usd: impact, kind: impact === null ? "UNAVAILABLE" : "ESTIMATE" });
  lines.push({ label: "Route trading fee", usd: i.tradingFeeUsd, kind: i.tradingFeeUsd === null ? "UNAVAILABLE" : "KNOWN" });
  lines.push({ label: "Integrator fee (AXIOR)", usd: i.integratorFeeUsd, kind: "KNOWN" });
  lines.push({ label: "Network base fee", usd: i.networkFeeUsd, kind: i.networkFeeUsd === null ? "UNAVAILABLE" : "ESTIMATE" });
  lines.push({ label: "Priority fee", usd: i.priorityFeeUsd, kind: i.priorityFeeUsd === null ? "UNAVAILABLE" : "ESTIMATE" });
  const total = lines.reduce((acc, l) => (l.usd ? acc.add(l.usd) : acc), Dec.ZERO);
  const notional = i.quotedPrice.mul(i.baseQty);
  return {
    lines,
    totalKnownAndEstimatedUsd: total,
    totalBps: notional.isPositive() ? total.div(notional).mul("10000") : null,
  };
}
