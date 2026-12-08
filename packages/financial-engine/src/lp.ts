/**
 * LP planner math (§14). Pure, deterministic, research-only. Prices are quote per base, already decimal-normalized
 * and oriented by the caller (see `orient`). Fee estimates are scenarios from stated inputs, never forecasts of earnings.
 */

export type PoolModel = "CONSTANT_PRODUCT" | "CLMM" | "DLMM" | "UNSUPPORTED";

/** Constant-product 50/50 vs holding both legs, price ratio r = P1/P0 (> 0). */
export function cpScenario(capital: number, r: number): { hodl: number; lp: number; il: number } {
  if (!(capital > 0) || !(r > 0) || !Number.isFinite(r)) throw new Error("capital and price ratio must be positive");
  const hodl = (capital * (1 + r)) / 2;
  const lp = capital * Math.sqrt(r);
  return { hodl, lp, il: (2 * Math.sqrt(r)) / (1 + r) - 1 };
}

/** Token amounts per unit of liquidity L for a concentrated position [a, b] at price P (x = base, y = quote). */
export function clmmAmounts(P: number, a: number, b: number): { x: number; y: number; inRange: boolean; side: "below" | "inside" | "above" } {
  if (!(a > 0) || !(b > a) || !(P > 0)) throw new Error("need 0 < lower < upper and a positive price");
  const sa = Math.sqrt(a), sb = Math.sqrt(b), sp = Math.sqrt(P);
  if (P <= a) return { x: 1 / sa - 1 / sb, y: 0, inRange: false, side: "below" };
  if (P >= b) return { x: 0, y: sb - sa, inRange: false, side: "above" };
  return { x: 1 / sp - 1 / sb, y: sp - sa, inRange: true, side: "inside" };
}

export interface ClmmScenario { liquidity: number; start: { base: number; quote: number }; end: { base: number; quote: number }; lp: number; hodl: number; il: number; inRangeAtStart: boolean; endSide: "below" | "inside" | "above" }
/** Deposit `capital` (quote units) at P0 into [a, b]; value at P1 versus holding the deposited amounts. */
export function clmmScenario(capital: number, P0: number, P1: number, a: number, b: number): ClmmScenario {
  if (!(capital > 0) || !(P1 > 0)) throw new Error("capital and end price must be positive");
  const s = clmmAmounts(P0, a, b);
  const perL = s.x * P0 + s.y;
  const L = capital / perL;
  const e = clmmAmounts(P1, a, b);
  const start = { base: s.x * L, quote: s.y * L }, end = { base: e.x * L, quote: e.y * L };
  const lp = end.base * P1 + end.quote, hodl = start.base * P1 + start.quote;
  return { liquidity: L, start, end, lp, hodl, il: lp / hodl - 1, inRangeAtStart: s.inRange, endSide: e.side };
}

export interface FeeInputs { volumeUsdPerDay: number | null; feeRate: number | null; lpShare: number | null; capital: number; liquidityUsd: number | null; days: number; concentration?: number }
/**
 * Illustrative gross fees: volume × fee rate × LP share × (capital / pool liquidity) × days × concentration.
 * capital / reserve is a proxy for share of *active* liquidity (TVL is not active liquidity); `concentration` is a user assumption.
 * Returns null with the missing inputs named; never fills a gap with a default.
 */
export function feeScenario(i: FeeInputs): { fees: number; share: number } | { fees: null; missing: string[] } {
  const missing = [i.volumeUsdPerDay == null && "24h volume", i.feeRate == null && "fee rate", i.lpShare == null && "LP fee share", !(i.liquidityUsd && i.liquidityUsd > 0) && "pool liquidity"].filter(Boolean) as string[];
  if (missing.length) return { fees: null, missing };
  const share = Math.min(1, i.capital / (i.liquidityUsd! + i.capital));
  return { fees: i.volumeUsdPerDay! * i.feeRate! * i.lpShare! * share * i.days * (i.concentration ?? 1), share };
}

/** Pool price oriented as quote-per-base for the user's pair; inverts when the pool lists the pair the other way round. */
export const orient = (poolPrice: number, inverted: boolean) => (inverted ? 1 / poolPrice : poolPrice);
