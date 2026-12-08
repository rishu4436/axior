/**
 * Deterministic Fibonacci retracement (spec §5.2 "draw fibonacci", §7.2 step 3).
 * Anchors are CONFIRMED swing pivots only (a pivot at bar i is visible after i+R bars close), so no future extreme is selected.
 * The last candle is treated as possibly incomplete and is never used as an anchor. No valid swing → no levels.
 */
export interface Candle { time: number; open: number; high: number; low: number; close: number }
export interface FibLevel { ratio: number; price: number }
export type FibResult =
  | { ok: true; direction: "UP" | "DOWN"; high: { price: number; time: number }; low: { price: number; time: number }; levels: FibLevel[]; bars: number }
  | { ok: false; reason: "INSUFFICIENT_DATA" | "INVALID_CANDLES" | "NO_CONFIRMED_SWING" | "FLAT_RANGE"; detail: string };

export const FIB_RATIOS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;

export function validCandles(cs: Candle[]): boolean {
  let prev = -Infinity;
  for (const c of cs) {
    if (![c.open, c.high, c.low, c.close].every((x) => Number.isFinite(x) && x > 0)) return false;
    if (c.high < Math.max(c.open, c.close) || c.low > Math.min(c.open, c.close) || c.low > c.high) return false;
    if (!(c.time > prev)) return false;
    prev = c.time;
  }
  return true;
}

export function fibRetracement(candles: Candle[], opts: { left?: number; right?: number; lookback?: number } = {}): FibResult {
  const L = opts.left ?? 3, R = opts.right ?? 3;
  if (!validCandles(candles)) return { ok: false, reason: "INVALID_CANDLES", detail: "candles failed OHLC/time validation" };
  const closed = candles.slice(0, -1).slice(-(opts.lookback ?? 120));
  if (closed.length < L + R + 5) return { ok: false, reason: "INSUFFICIENT_DATA", detail: `${closed.length} closed candles; need at least ${L + R + 5}` };
  let hi: { price: number; time: number; i: number } | null = null, lo: { price: number; time: number; i: number } | null = null;
  for (let i = L; i < closed.length - R; i++) {
    const c = closed[i]!;
    let isH = true, isL = true;
    for (let j = i - L; j <= i + R; j++) {
      if (j === i) continue;
      const o = closed[j]!;
      // Ties: the earliest bar wins (a later equal high does not form a new pivot).
      if (j < i ? o.high >= c.high : o.high > c.high) isH = false;
      if (j < i ? o.low <= c.low : o.low < c.low) isL = false;
    }
    if (isH && (!hi || c.high > hi.price)) hi = { price: c.high, time: c.time, i };
    if (isL && (!lo || c.low < lo.price)) lo = { price: c.low, time: c.time, i };
  }
  if (!hi || !lo) return { ok: false, reason: "NO_CONFIRMED_SWING", detail: "no confirmed swing high and low in the window" };
  const range = hi.price - lo.price;
  if (!(range > 0) || range / hi.price < 1e-6) return { ok: false, reason: "FLAT_RANGE", detail: "swing range is too small" };
  const direction = lo.i < hi.i ? "UP" : "DOWN";
  // UP swing: retracements measured down from the high. DOWN swing: measured up from the low.
  const levels = FIB_RATIOS.map((ratio) => ({ ratio, price: direction === "UP" ? hi!.price - ratio * range : lo!.price + ratio * range }));
  return { ok: true, direction, high: { price: hi.price, time: hi.time }, low: { price: lo.price, time: lo.time }, levels, bars: closed.length };
}
