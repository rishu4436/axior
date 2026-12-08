/**
 * Candle validation and UTC-aligned aggregation (spec §7.1). Rows are CoinGecko OHLC tuples [closeTimeMs, open, high, low, close]
 * (CoinGecko timestamps mark the candle's close). Nothing is interpolated: a bucket missing any constituent candle is rejected.
 */
export type OhlcTuple = [number, number, number, number, number];

export interface CandleCheck { rows: OhlcTuple[]; invalid: number; incomplete: number; duplicates: number }

/** Keep valid, closed, unique, time-ordered candles. A candle is closed when its close time is at or before `nowMs`. */
export function validClosedCandles(raw: readonly (readonly number[])[], nowMs: number, stepMs?: number): CandleCheck {
  let invalid = 0, incomplete = 0, duplicates = 0;
  const byT = new Map<number, OhlcTuple>();
  for (const r of raw) {
    if (r.length < 5 || !r.slice(0, 5).every(Number.isFinite)) { invalid++; continue; }
    let [t, o, h, l, c] = r as unknown as OhlcTuple;
    if (stepMs) {
      // Snap to the grid only when within one minute of it; anything else is not a clean candle boundary.
      const snapped = Math.round(t / stepMs) * stepMs;
      if (Math.abs(snapped - t) > 60_000) { invalid++; continue; }
      t = snapped;
    }
    if (!(o > 0 && h > 0 && l > 0 && c > 0) || h < Math.max(o, c) || l > Math.min(o, c) || l > h) { invalid++; continue; }
    if (t > nowMs) { incomplete++; continue; }
    if (byT.has(t)) { duplicates++; continue; }
    byT.set(t, [t, o, h, l, c]);
  }
  return { rows: [...byT.values()].sort((a, b) => a[0] - b[0]), invalid, incomplete, duplicates };
}

export interface Aggregated { rows: OhlcTuple[]; rejectedBuckets: number }

/**
 * Aggregate complete `stepMs` candles into `factor × stepMs` candles aligned to UTC (bucket start = multiple of factor×stepMs since epoch).
 * Open = first open, high = max, low = min, close = last close. Buckets missing a constituent, or still open at `nowMs`, are rejected.
 */
export function aggregateCandles(rows: readonly OhlcTuple[], stepMs: number, factor: number, nowMs: number): Aggregated {
  if (factor === 1) return { rows: rows.filter((r) => r[0] <= nowMs), rejectedBuckets: 0 };
  const width = stepMs * factor;
  const buckets = new Map<number, OhlcTuple[]>();
  for (const r of rows) {
    const openT = r[0] - stepMs;
    const b = Math.floor(openT / width) * width;
    (buckets.get(b) ?? buckets.set(b, []).get(b)!).push(r);
  }
  const out: OhlcTuple[] = [];
  let rejectedBuckets = 0;
  for (const [b, rs] of [...buckets.entries()].sort((x, y) => x[0] - y[0])) {
    rs.sort((x, y) => x[0] - y[0]);
    const closeT = b + width;
    const complete = rs.length === factor && rs.every((r, j) => r[0] === b + (j + 1) * stepMs) && closeT <= nowMs;
    if (!complete) { rejectedBuckets++; continue; }
    out.push([closeT, rs[0]![1], Math.max(...rs.map((r) => r[2])), Math.min(...rs.map((r) => r[3])), rs[rs.length - 1]![4]]);
  }
  return { rows: out, rejectedBuckets };
}

/** Intraday level timeframes and how they are built from 1h candles. */
export const INTRADAY_FACTORS: Readonly<Record<string, number>> = { "1h": 1, "2h": 2, "3h": 3, "4h": 4 };
