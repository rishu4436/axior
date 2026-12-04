import { Dec } from "./decimal";
import type { PerpSide } from "./perps";

const HOURS_PER_YEAR = 8760n; // 365 days; documented convention (no leap-year adjustment)

/**
 * Funding payment for one interval under the conventional peer-to-peer model.
 * Convention: positive rate => LONGS PAY SHORTS.
 * Returns the cash flow FROM THE TRADER'S PERSPECTIVE (negative = trader pays).
 */
export function fundingPayment(side: PerpSide, positionNotional: Dec, periodicRate: Dec): Dec {
  const amount = positionNotional.mul(periodicRate);
  return side === "LONG" ? amount.neg() : amount;
}

/** Who pays at a given periodic rate, or null if the rate is unknown. Missing data is NOT zero funding. */
export function fundingDirection(periodicRate: Dec | null): "LONGS_PAY_SHORTS" | "SHORTS_PAY_LONGS" | "NEUTRAL" | null {
  if (periodicRate === null) return null;
  if (periodicRate.isZero()) return "NEUTRAL";
  return periodicRate.isPositive() ? "LONGS_PAY_SHORTS" : "SHORTS_PAY_LONGS";
}

export function periodsPerYear(intervalHours: Dec): Dec {
  if (!intervalHours.isPositive()) throw new RangeError("intervalHours must be positive");
  return Dec.from(HOURS_PER_YEAR).div(intervalHours);
}

/** Simple (non-compounded) annualization: rate × periods per year. */
export function annualizeSimple(periodicRate: Dec, intervalHours: Dec): Dec {
  return periodicRate.mul(periodsPerYear(intervalHours));
}

/** Convert a periodic rate from one interval to another (simple, linear scaling). */
export function normalizeRate(periodicRate: Dec, fromIntervalHours: Dec, toIntervalHours: Dec): Dec {
  return periodicRate.mul(toIntervalHours).div(fromIntervalHours);
}

/**
 * Compounded annual yield (1 + r)^n − 1, for illustration only.
 * Uses floating point (Math.pow) because fractional exponents are not
 * representable in fixed point; never use for accounting.
 */
export function annualizeCompoundedApprox(periodicRate: number, intervalHours: number): number {
  const n = 8760 / intervalHours;
  return Math.pow(1 + periodicRate, n) - 1;
}

/** Projected funding cost over a horizon assuming a constant rate (scenario, not a forecast). */
export function projectedFunding(side: PerpSide, positionNotional: Dec, periodicRate: Dec, intervalHours: Dec, horizonHours: Dec): Dec {
  const periods = horizonHours.div(intervalHours);
  return fundingPayment(side, positionNotional, periodicRate).mul(periods);
}
