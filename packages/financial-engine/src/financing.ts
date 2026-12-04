import { Dec } from "./decimal";

/**
 * Annual net financing for a leveraged-spot (lending) position.
 *   net = debt × borrowAPR − eligibleCollateral × supplyAPR
 * Positive = net cost to trader. supplyApr must be null when the collateral
 * earns no yield (do not pass zero to mean "unknown").
 */
export function netFinancingAnnual(debtUsd: Dec, borrowApr: Dec, collateralUsd: Dec, supplyApr: Dec | null): Dec {
  const cost = debtUsd.mul(borrowApr);
  const income = supplyApr === null ? Dec.ZERO : collateralUsd.mul(supplyApr);
  return cost.sub(income);
}

/** Simple interest accrual over `hours` at an annual rate. */
export function accrueSimple(principal: Dec, apr: Dec, hours: Dec): Dec {
  return principal.mul(apr).mul(hours).div("8760");
}

/**
 * Health factor = Σ(collateral × liquidationThreshold) / debt. null when debt is 0 (infinite).
 */
export function healthFactor(collateralUsd: Dec, liquidationThreshold: Dec, debtUsd: Dec): Dec | null {
  if (debtUsd.isZero()) return null;
  return collateralUsd.mul(liquidationThreshold).div(debtUsd);
}

export interface RefinancingInputs {
  remainingCurrentFinancing: Dec;
  alternativeFinancing: Dec;
  closeCosts: Dec;
  openCosts: Dec;
  migrationCosts: Dec;
  uncertaintyBuffer: Dec;
}

/** Spec §16 estimated refinancing benefit. Positive = migration estimated to save money. */
export function refinancingBenefit(i: RefinancingInputs): Dec {
  return i.remainingCurrentFinancing
    .sub(i.alternativeFinancing)
    .sub(i.closeCosts)
    .sub(i.openCosts)
    .sub(i.migrationCosts)
    .sub(i.uncertaintyBuffer);
}
