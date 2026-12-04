import { Dec } from "@axior/financial-engine";

export type Side = "long" | "short";

/** Linear price impact fee in BPS = ceil(sizeUsd·1e6 × 10_000 / tradeImpactFeeScalar). null when scalar is 0 (stable custody). */
export function linearImpactFeeBps(sizeUsd: Dec, tradeImpactFeeScalar: bigint): bigint | null {
  if (tradeImpactFeeScalar === 0n) return null;
  const size6 = sizeUsd.toAtomic(6, "CEIL");
  const num = size6 * 10_000n;
  return (num + tradeImpactFeeScalar - 1n) / tradeImpactFeeScalar;
}

export function bpsOf(amountUsd: Dec, bps: bigint | Dec): Dec {
  return amountUsd.mul(Dec.from(bps)).div("10000");
}

/** Borrow fee (USD) = size × hourlyRate × hours (constant-rate approximation, as in Jupiter's docs). */
export function borrowFeeUsd(sizeUsd: Dec, hourlyRate: Dec, hours: Dec): Dec {
  return sizeUsd.mul(hourlyRate).mul(hours);
}

/**
 * Jupiter Perps liquidation price (docs.jup.ag → Liquidation):
 *   long  = price − (collateral − closeFee − borrowFee − size/maxLev) · price / size
 *   short = price + (collateral − closeFee − borrowFee − size/maxLev) · price / size
 * maxLev is the protocol limit (500), not the 250x opening limit.
 */
export function jupiterLiquidationPrice(p: {
  side: Side;
  entryPrice: Dec;
  collateralUsd: Dec;
  sizeUsd: Dec;
  closeFeeUsd: Dec;
  borrowFeeUsd: Dec;
  maxLeverage?: Dec;
}): Dec {
  const maxLev = p.maxLeverage ?? Dec.from("500");
  const bracket = p.collateralUsd.sub(p.closeFeeUsd).sub(p.borrowFeeUsd).sub(p.sizeUsd.div(maxLev));
  const move = bracket.mul(p.entryPrice).div(p.sizeUsd);
  return p.side === "long" ? p.entryPrice.sub(move) : p.entryPrice.add(move);
}
