import { indicators } from "@axior/financial-engine";
import type { Condition, Indicator } from "./types";

/**
 * Indicator value at the LAST element of `history`. The evaluator is only ever handed a prefix of the series
 * (closes up to and including the decision bar), so a value can never depend on later data by construction.
 */
export function indicatorAt(ind: Indicator, history: readonly number[]): number | null {
  const h = history as number[];
  const last = <T,>(s: (T | null)[]) => (s.length ? s[s.length - 1] ?? null : null);
  switch (ind.kind) {
    case "price": return h.length ? h[h.length - 1]! : null;
    case "const": return ind.value;
    case "sma": return last(indicators.sma(h, ind.period)) as number | null;
    case "ema": return last(indicators.ema(h, ind.period)) as number | null;
    case "rsi": return last(indicators.rsi(h, ind.period)) as number | null;
    case "bbUpper": return last(indicators.bollinger(h, ind.period, ind.mult).upper) as number | null;
    case "bbLower": return last(indicators.bollinger(h, ind.period, ind.mult).lower) as number | null;
  }
}

/** A condition is false (not "unknown → true") whenever an input is not yet defined, e.g. during indicator warm-up. */
export function conditionHolds(c: Condition, history: readonly number[]): boolean {
  const l = indicatorAt(c.left, history);
  const r = indicatorAt(c.right, history);
  if (l == null || r == null) return false;
  if (c.cmp === "gt") return l > r;
  if (c.cmp === "lt") return l < r;
  const prev = history.slice(0, -1);
  const lp = indicatorAt(c.left, prev);
  const rp = indicatorAt(c.right, prev);
  if (lp == null || rp == null) return false;
  return c.cmp === "crossAbove" ? lp <= rp && l > r : lp >= rp && l < r;
}

export const allHold = (cs: Condition[], history: readonly number[]) => cs.length > 0 && cs.every((c) => conditionHolds(c, history));

/** Longest look-back any indicator in the strategy needs (for reporting warm-up). */
export function warmupBars(cs: Condition[]): number {
  let m = 0;
  for (const c of cs) for (const i of [c.left, c.right]) if ("period" in i) m = Math.max(m, i.period + (c.cmp.startsWith("cross") ? 1 : 0));
  return m;
}

export function describeIndicator(i: Indicator): string {
  switch (i.kind) {
    case "price": return "Price";
    case "const": return String(i.value);
    case "sma": return `SMA(${i.period})`;
    case "ema": return `EMA(${i.period})`;
    case "rsi": return `RSI(${i.period})`;
    case "bbUpper": return `BB upper(${i.period}, ${i.mult})`;
    case "bbLower": return `BB lower(${i.period}, ${i.mult})`;
  }
}
const CMP = { gt: ">", lt: "<", crossAbove: "crosses above", crossBelow: "crosses below" } as const;
export const describeCondition = (c: Condition) => `${describeIndicator(c.left)} ${CMP[c.cmp]} ${describeIndicator(c.right)}`;
