import { Dec } from "./decimal";
import { refinancingBenefit } from "./financing";

/**
 * True Cost Engine V2 (Milestone 2 §5).
 *
 * A strategy's cost of holding an exposure for a horizon =
 *   entry costs + exit costs + Σ carry (financing paid − collateral yield earned).
 * Every line keeps where it came from and whether it is KNOWN (a published,
 * deterministic charge), an ESTIMATE (depends on future prices, rates or
 * liquidity), or UNAVAILABLE (no source — never filled with a guess).
 * Projections are always ESTIMATES; actual costs come only from receipts and
 * are kept in a separate structure (`ActualCost`), never merged into estimates.
 *
 * Rates are carried with their published period. A periodic funding rate
 * without a published interval is UNAVAILABLE: AXIOR never assumes 1h/8h.
 */
export type CostKind = "KNOWN" | "ESTIMATE" | "UNAVAILABLE";
export type CostPhase = "ENTRY" | "EXIT";

export interface CostItem {
  key: string;
  label: string;
  phase: CostPhase;
  usd: Dec | null;
  kind: CostKind;
  source: string;
  note?: string;
}

export type RatePeriod = { per: "HOUR" } | { per: "YEAR" } | { per: "INTERVAL"; intervalHours: Dec | null };

export interface CarryItem {
  key: string;
  label: string;
  /** "COST" accrues against the trader, "INCOME" in their favour (collateral yield). */
  direction: "COST" | "INCOME";
  principalUsd: Dec;
  /** Rate as a fraction per period (0.000015 = 0.0015 % per hour). null = unavailable. */
  rate: Dec | null;
  period: RatePeriod;
  /** Variable rates are ESTIMATES over any horizon; a fixed contractual rate may be KNOWN. */
  kind: Exclude<CostKind, "UNAVAILABLE">;
  source: string;
  note?: string;
}

export interface StrategySpec {
  id: string;
  label: string;
  venue: string;
  /** Exposure notional in USD (same for every compared strategy). */
  notionalUsd: Dec;
  /** Capital the trader must commit (spot = notional; leveraged = margin/collateral equity). */
  capitalUsd: Dec;
  entry: CostItem[];
  exit: CostItem[];
  carry: CarryItem[];
  /** null when not applicable (spot), or when it cannot be estimated. */
  liquidationPrice: Dec | null | undefined;
  feasible: boolean;
  infeasibleReason?: string;
  notes: string[];
}

export interface HorizonCost {
  days: number;
  entryUsd: Dec;
  exitUsd: Dec;
  carryCostUsd: Dec;
  carryIncomeUsd: Dec;
  totalUsd: Dec;
  /** Total as bps of exposure notional. */
  totalBps: Dec | null;
  /** Labels of lines that could not be valued (total is then a lower bound). */
  missing: string[];
  carry: { key: string; label: string; direction: "COST" | "INCOME"; usd: Dec | null }[];
}

export interface StrategyProjection {
  spec: StrategySpec;
  horizons: HorizonCost[];
}

export const DEFAULT_HORIZONS_DAYS = [1, 7, 30, 90] as const;

/** Carry over `hours` for one item, or null when the rate or its period is unknown. */
export function carryOver(item: CarryItem, hours: Dec): Dec | null {
  if (item.rate === null) return null;
  const p = item.period;
  if (p.per === "HOUR") return item.principalUsd.mul(item.rate).mul(hours);
  if (p.per === "YEAR") return item.principalUsd.mul(item.rate).mul(hours).div("8760");
  if (p.intervalHours === null || !p.intervalHours.isPositive()) return null;
  return item.principalUsd.mul(item.rate).mul(hours).div(p.intervalHours);
}

function sumKnown(items: CostItem[], missing: string[]): Dec {
  let s = Dec.ZERO;
  for (const i of items) {
    if (i.usd === null) missing.push(i.label);
    else s = s.add(i.usd);
  }
  return s;
}

export function projectStrategy(spec: StrategySpec, horizonsDays: readonly number[] = DEFAULT_HORIZONS_DAYS): StrategyProjection {
  const horizons = horizonsDays.map((days) => {
    const missing: string[] = [];
    const entryUsd = sumKnown(spec.entry, missing);
    const exitUsd = sumKnown(spec.exit, missing);
    const hours = Dec.from(BigInt(Math.round(days * 24)));
    let carryCostUsd = Dec.ZERO;
    let carryIncomeUsd = Dec.ZERO;
    const carry = spec.carry.map((c) => {
      const v = carryOver(c, hours);
      if (v === null) missing.push(c.label);
      else if (c.direction === "COST") carryCostUsd = carryCostUsd.add(v);
      else carryIncomeUsd = carryIncomeUsd.add(v);
      return { key: c.key, label: c.label, direction: c.direction, usd: v };
    });
    const totalUsd = entryUsd.add(exitUsd).add(carryCostUsd).sub(carryIncomeUsd);
    return {
      days,
      entryUsd,
      exitUsd,
      carryCostUsd,
      carryIncomeUsd,
      totalUsd,
      totalBps: spec.notionalUsd.isPositive() ? totalUsd.div(spec.notionalUsd).mul("10000") : null,
      missing,
      carry,
    };
  });
  return { spec, horizons };
}

export interface RankedAlternative {
  id: string;
  label: string;
  totalUsd: Dec;
  complete: boolean;
  deltaVsBestUsd: Dec;
}

/**
 * Rank feasible strategies at one horizon, cheapest first. Strategies with
 * missing lines are ranked after complete ones (their totals are lower bounds,
 * so declaring them cheapest would be unsupported). If all are partial there
 * is no baseline for a comparison. The projections still contain every row.
 */
export function rankAlternatives(projections: StrategyProjection[], days: number): RankedAlternative[] {
  const rows = projections
    .filter((p) => p.spec.feasible)
    .map((p) => {
      const h = p.horizons.find((x) => x.days === days);
      if (!h) throw new RangeError(`horizon ${days}d not projected for ${p.spec.id}`);
      return { id: p.spec.id, label: p.spec.label, totalUsd: h.totalUsd, complete: h.missing.length === 0 };
    })
    .sort((a, b) => (a.complete === b.complete ? a.totalUsd.cmp(b.totalUsd) : a.complete ? -1 : 1));
  if (!rows[0]?.complete) return [];
  const best = rows[0].totalUsd;
  return rows.map((r) => ({ ...r, deltaVsBestUsd: r.totalUsd.sub(best) }));
}

/** Break-even holding period (hours) after which strategy B's lower carry offsets its higher entry+exit, or null. */
export function breakEvenHours(a: StrategySpec, b: StrategySpec): Dec | null {
  const missing: string[] = [];
  const fixedA = sumKnown(a.entry, missing).add(sumKnown(a.exit, missing));
  const fixedB = sumKnown(b.entry, missing).add(sumKnown(b.exit, missing));
  const perHour = (s: StrategySpec) => {
    let r = Dec.ZERO;
    for (const c of s.carry) {
      const v = carryOver(c, Dec.ONE);
      if (v === null) return null;
      r = c.direction === "COST" ? r.add(v) : r.sub(v);
    }
    return r;
  };
  const ca = perHour(a);
  const cb = perHour(b);
  if (ca === null || cb === null || missing.length) return null;
  const dCarry = ca.sub(cb);
  const dFixed = fixedB.sub(fixedA);
  if (dCarry.isZero()) return null;
  const h = dFixed.div(dCarry);
  return h.isPositive() ? h : null;
}

/** Realized costs read from a settled receipt. Kept separate from estimates by type. */
export interface ActualCost {
  kind: "ACTUAL";
  classification: "FORK" | "MAINNET_SETTLED";
  signature: string;
  networkFeeLamports: bigint;
  networkFeeUsd: Dec | null;
  /** Shortfall of the realized output vs. the quote, in USD (positive = received less than quoted). */
  executionShortfallUsd: Dec | null;
}

export function actualCostFromReceipt(r: {
  classification: "FORK" | "MAINNET_SETTLED";
  signature: string;
  feeLamports: bigint;
  solUsd: Dec | null;
  quotedOutAtomic: bigint | null;
  realizedOutAtomic: bigint | null;
  outDecimals: number;
  outPriceUsd: Dec | null;
}): ActualCost {
  const feeSol = Dec.fromAtomic(r.feeLamports, 9);
  let shortfall: Dec | null = null;
  if (r.quotedOutAtomic !== null && r.realizedOutAtomic !== null && r.outPriceUsd) {
    shortfall = Dec.fromAtomic(r.quotedOutAtomic - r.realizedOutAtomic, r.outDecimals).mul(r.outPriceUsd);
  }
  return {
    kind: "ACTUAL",
    classification: r.classification,
    signature: r.signature,
    networkFeeLamports: r.feeLamports,
    networkFeeUsd: r.solUsd ? feeSol.mul(r.solUsd) : null,
    executionShortfallUsd: shortfall,
  };
}

export interface RefinancingEstimate {
  fromId: string;
  toId: string;
  days: number;
  remainingCurrentFinancingUsd: Dec;
  alternativeFinancingUsd: Dec;
  closeCostsUsd: Dec;
  openCostsUsd: Dec;
  migrationCostsUsd: Dec;
  uncertaintyBufferUsd: Dec;
  /** Positive = moving is estimated to save money. null when any input is unavailable. */
  benefitUsd: Dec | null;
  missing: string[];
}

/**
 * Spec §16 refinancing benefit wired to live strategy specs:
 *   remaining current financing (net carry of `from` over `days`)
 *   − alternative financing (net carry of `to` over `days`)
 *   − close costs (exit of `from`) − open costs (entry of `to`)
 *   − migration costs − uncertainty buffer.
 * Never triggers anything: it is a number for the user to judge.
 */
export function estimateRefinancing(from: StrategySpec, to: StrategySpec, days: number, uncertaintyBufferUsd: Dec, migrationCostsUsd: Dec = Dec.ZERO): RefinancingEstimate {
  const missing: string[] = [];
  const hours = Dec.from(BigInt(Math.round(days * 24)));
  const netCarry = (s: StrategySpec) => {
    let r = Dec.ZERO;
    for (const c of s.carry) {
      const v = carryOver(c, hours);
      if (v === null) {
        missing.push(`${s.id}: ${c.label}`);
        continue;
      }
      r = c.direction === "COST" ? r.add(v) : r.sub(v);
    }
    return r;
  };
  const cur = netCarry(from);
  const alt = netCarry(to);
  const close = sumKnown(from.exit, missing);
  const open = sumKnown(to.entry, missing);
  const benefit = refinancingBenefit({ remainingCurrentFinancing: cur, alternativeFinancing: alt, closeCosts: close, openCosts: open, migrationCosts: migrationCostsUsd, uncertaintyBuffer: uncertaintyBufferUsd });
  return {
    fromId: from.id,
    toId: to.id,
    days,
    remainingCurrentFinancingUsd: cur,
    alternativeFinancingUsd: alt,
    closeCostsUsd: close,
    openCostsUsd: open,
    migrationCostsUsd,
    uncertaintyBufferUsd,
    benefitUsd: missing.length || !from.feasible || !to.feasible ? null : benefit,
    missing,
  };
}
