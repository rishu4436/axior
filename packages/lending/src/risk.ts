import { Dec } from "@axior/financial-engine";

/**
 * Borrowing capacity and liquidation math (fixed-point). All prices are USD per UI unit.
 *   capacityUsd     = collateralQty × collateralPrice × maxLtv − existingDebtUsd
 *   ltv             = debtUsd / collateralUsd
 *   health          = collateralUsd × liquidationThreshold / debtUsd   (< 1 ⇒ liquidatable)
 *   liquidationPrice (collateral, debt price fixed) = debtUsd / (collateralQty × liquidationThreshold)
 */
export interface PositionInputs { collateralQty: Dec; collateralPrice: Dec; debtQty: Dec; debtPrice: Dec; maxLtv: Dec; liquidationThreshold: Dec | null }

export function borrowCapacity(p: PositionInputs) {
  const colUsd = p.collateralQty.mul(p.collateralPrice);
  const debtUsd = p.debtQty.mul(p.debtPrice);
  const maxDebtUsd = colUsd.mul(p.maxLtv);
  const remainingUsd = maxDebtUsd.sub(debtUsd);
  const remaining = remainingUsd.isNegative() ? Dec.ZERO : remainingUsd;
  return {
    collateralUsd: colUsd,
    debtUsd,
    maxDebtUsd,
    remainingCapacityUsd: remaining,
    remainingCapacityDebt: p.debtPrice.isZero() ? Dec.ZERO : remaining.div(p.debtPrice),
    ltv: colUsd.isZero() ? null : debtUsd.div(colUsd),
    health: p.liquidationThreshold && !debtUsd.isZero() ? colUsd.mul(p.liquidationThreshold).div(debtUsd) : null,
    liquidationPrice: p.liquidationThreshold && !p.collateralQty.isZero() && !debtUsd.isZero() ? debtUsd.div(p.collateralQty.mul(p.liquidationThreshold)) : null,
    /** % the collateral price can fall before liquidation (debt price fixed). */
    distanceToLiquidation: p.liquidationThreshold && !debtUsd.isZero() && !p.collateralPrice.isZero() ? Dec.ONE.sub(debtUsd.div(p.collateralQty.mul(p.liquidationThreshold)).div(p.collateralPrice)) : null,
  };
}

/** APY → APR (continuous-free approximation over n compounding periods per year). Used only to compare like with like. */
export function apyToApr(apy: number, periodsPerYear = 8760): number {
  return periodsPerYear * (Math.pow(1 + apy, 1 / periodsPerYear) - 1);
}
