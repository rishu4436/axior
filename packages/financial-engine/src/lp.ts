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

export interface LpPoolInput { address: string; name: string; dex: string | null; model: PoolModel; price: number | null; liquidityUsd: number | null; volume24hUsd: number | null; fee: { feeRate: number; lpShare: number; source: string } | null }
export interface LpAssumptions {
  /** Capital in quote units (USDC ≈ USD; the stablecoin is not assumed to be exactly $1 elsewhere). */
  capital: number; days: number;
  /** End price change, e.g. −0.2 for −20%. */
  priceChange: number;
  /** CLMM range around the entry price, e.g. {lower: −0.1, upper: 0.1}. */
  range: { lower: number; upper: number };
  /** User fee assumption, used only where the on-chain fee is unknown (fraction). LP share is then assumed 100% and labeled. */
  feeOverride?: number | null;
  /** Multiplier on 24h volume (fee sensitivity). */
  volumeFactor?: number;
}
export interface LpRow {
  address: string; name: string; dex: string | null; model: PoolModel; modeled: boolean;
  feeRate: number | null; feeAssumed: boolean; lpShare: number | null;
  lp: number | null; hodl: number | null; il: number | null; fees: number | null; net: number | null;
  outOfRange: "below" | "above" | null; feesUpperBound: boolean; unknowns: string[];
}

/** Compare pools under one scenario. Constant product and CLMM are modeled; DLMM/unsupported pools are listed with data only. */
export function lpCompare(pools: LpPoolInput[], a: LpAssumptions): LpRow[] {
  const r = 1 + a.priceChange;
  return pools.map((p) => {
    const unknowns: string[] = [];
    const feeRate = p.fee?.feeRate ?? (a.feeOverride != null && a.feeOverride > 0 ? a.feeOverride : null);
    const feeAssumed = !p.fee && feeRate != null;
    const lpShare = p.fee?.lpShare ?? (feeAssumed ? 1 : null);
    if (!p.fee) unknowns.push(feeAssumed ? "fee (your assumption, LP share assumed 100%)" : "fee");
    const base = { address: p.address, name: p.name, dex: p.dex, model: p.model, feeRate, feeAssumed, lpShare };
    if ((p.model !== "CONSTANT_PRODUCT" && p.model !== "CLMM") || !(r > 0) || !(a.capital > 0)) {
      unknowns.push(p.model === "DLMM" ? "DLMM bin model not supported" : p.model === "UNSUPPORTED" ? "pool model unknown" : "invalid scenario");
      return { ...base, modeled: false, lp: null, hodl: null, il: null, fees: null, net: null, outOfRange: null, feesUpperBound: false, unknowns };
    }
    let lp: number, hodl: number, il: number, outOfRange: "below" | "above" | null = null;
    if (p.model === "CLMM") {
      if (!(p.price && p.price > 0)) { unknowns.push("pool price"); return { ...base, modeled: false, lp: null, hodl: null, il: null, fees: null, net: null, outOfRange: null, feesUpperBound: false, unknowns }; }
      const s = clmmScenario(a.capital, p.price, p.price * r, p.price * (1 + a.range.lower), p.price * (1 + a.range.upper));
      lp = s.lp; hodl = s.hodl; il = s.il; outOfRange = s.endSide === "inside" ? null : s.endSide;
    } else ({ lp, hodl, il } = cpScenario(a.capital, r));
    const f = feeScenario({ volumeUsdPerDay: p.volume24hUsd == null ? null : p.volume24hUsd * (a.volumeFactor ?? 1), feeRate, lpShare, capital: a.capital, liquidityUsd: p.liquidityUsd, days: a.days });
    if (f.fees == null) unknowns.push(...f.missing.filter((m) => m !== "fee rate" && m !== "LP fee share"));
    const fees = f.fees;
    return { ...base, modeled: true, lp, hodl, il, fees, net: fees == null ? null : lp + fees - hodl, outOfRange, feesUpperBound: p.model === "CLMM" && outOfRange != null && fees != null, unknowns };
  });
}
