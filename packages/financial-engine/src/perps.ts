import { Dec } from "./decimal";

export type PerpSide = "LONG" | "SHORT";

/** Linear USD-margined perp PnL: size (base units) × (mark − entry) × direction. */
export function perpPnl(side: PerpSide, size: Dec, entry: Dec, mark: Dec): Dec {
  const diff = mark.sub(entry);
  return side === "LONG" ? size.mul(diff) : size.mul(diff).neg();
}

export function notional(size: Dec, price: Dec): Dec {
  return size.mul(price);
}

/** Initial margin = notional / leverage, rounded UP. */
export function initialMargin(notionalUsd: Dec, leverage: Dec): Dec {
  if (!leverage.isPositive()) throw new RangeError("leverage must be positive");
  return notionalUsd.div(leverage, "CEIL");
}

/**
 * Estimated isolated-margin liquidation price for a linear perp.
 *
 * Liquidation when: collateral + pnl <= maintenanceRate × size × price
 * LONG : P = (entry·size − collateral) / (size · (1 − mmr))
 * SHORT: P = (entry·size + collateral) / (size · (1 + mmr))
 *
 * This is an AXIOR ESTIMATE. Venues add fees, borrow accrual and their own
 * formulas; venue-reported values take precedence when available.
 * Returns null when the position cannot be liquidated by price (e.g. a long
 * whose collateral exceeds its notional).
 */
export function estimateLiquidationPrice(
  side: PerpSide,
  size: Dec,
  entry: Dec,
  collateral: Dec,
  maintenanceMarginRate: Dec,
): Dec | null {
  if (!size.isPositive()) throw new RangeError("size must be positive");
  if (maintenanceMarginRate.isNegative() || maintenanceMarginRate.gte("1")) throw new RangeError("mmr must be in [0,1)");
  const entryNotional = entry.mul(size);
  if (side === "LONG") {
    const num = entryNotional.sub(collateral);
    if (!num.isPositive()) return null;
    return num.div(size.mul(Dec.ONE.sub(maintenanceMarginRate)));
  }
  const num = entryNotional.add(collateral);
  return num.div(size.mul(Dec.ONE.add(maintenanceMarginRate)));
}

/** Equity of an isolated position = collateral + unrealized PnL − accrued costs. */
export function positionEquity(collateral: Dec, unrealizedPnl: Dec, accruedCosts: Dec = Dec.ZERO): Dec {
  return collateral.add(unrealizedPnl).sub(accruedCosts);
}

export function isLiquidatable(equity: Dec, size: Dec, mark: Dec, maintenanceMarginRate: Dec): boolean {
  return equity.lte(size.mul(mark).mul(maintenanceMarginRate));
}
