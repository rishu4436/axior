import type { Candle } from "@axior/financial-engine";

// Native buckets are shared across intervals so changing views can reuse the server cache.
export const bars = {
  "1m": ["minute", 1, 60, 1],
  "3m": ["minute", 1, 60, 3],
  "5m": ["minute", 5, 300, 1],
  "15m": ["minute", 15, 900, 1],
  "30m": ["minute", 15, 900, 2],
  "1h": ["hour", 1, 3600, 1],
  "4h": ["hour", 4, 14400, 1],
  "1d": ["day", 1, 86400, 1],
  "1w": ["day", 1, 86400, 7],
} as const;
export type Bar = keyof typeof bars;
export function isBar(value: string): value is Bar {
  return Object.hasOwn(bars, value);
}
export function duration(bar: Bar) {
  return bars[bar][2] * bars[bar][3];
}

/** Timestamps are bucket starts. Require all constituent bars, even for thin pairs.
 * Keep the in-progress bar only when all samples due so far are present. */
export function chartBars(rows: number[][], bar: Bar, asOf: number) {
  const [, , step, count] = bars[bar];
  const span = duration(bar);
  const offset = bar === "1w" ? 4 * 86400 : 0; // Monday UTC
  const byTime = new Map<number, Candle>();
  const now = Math.floor(asOf / 1000);
  for (const row of rows) {
    const [time, open, high, low, close, volume] = row as [number, number, number, number, number, number];
    if (
      !Number.isSafeInteger(time) ||
      time <= 0 ||
      time > now ||
      time % step ||
      ![open, high, low, close, volume].every(Number.isFinite) ||
      volume < 0 ||
      low <= 0 ||
      low > Math.min(open, close) ||
      high < Math.max(open, close)
    )
      continue;
    byTime.set(time, { time, open, high, low, close, volume });
  }
  const sorted = [...byTime.values()].sort((a, b) => a.time - b.time);
  if (count === 1) return sorted;
  const result: Candle[] = [];
  for (const c of sorted) {
    if ((c.time - offset) % span) continue;
    const merged = { ...c };
    let complete = true;
    for (let i = 1; i < count && c.time + i * step <= now; i++) {
      const next = byTime.get(c.time + i * step);
      if (!next) {
        complete = false;
        break;
      }
      merged.high = Math.max(merged.high, next.high);
      merged.low = Math.min(merged.low, next.low);
      merged.close = next.close;
      merged.volume = merged.volume! + next.volume!;
    }
    if (complete) result.push(merged);
  }
  return result;
}

/** CoinGecko reports USD turnover. Estimate base quantity from each typical price.
 * Session VWAP starts at UTC midnight. An explicit anchor spans sessions. */
export function volumeStudies(candles: Candle[], anchor?: number) {
  let dollars = 0,
    units = 0,
    session = -1;
  const vwap: (number | null)[] = [],
    relative: (number | null)[] = [];
  for (const [i, c] of candles.entries()) {
    const day = Math.floor(c.time / 86400);
    if (anchor == null && day !== session) {
      dollars = units = 0;
      session = day;
    }
    const volume = c.volume;
    const prior = candles.slice(Math.max(0, i - 20), i);
    const mean = i < 20 || prior.some((x) => x.volume == null) ? 0 : prior.reduce((s, x) => s + x.volume!, 0) / 20;
    relative.push(volume != null && mean > 0 ? volume / mean : null);
    if (volume == null || (anchor != null && (anchor < candles[0]!.time || c.time < anchor))) {
      vwap.push(null);
      continue;
    }
    dollars += volume;
    units += volume / ((c.high + c.low + c.close) / 3);
    vwap.push(units ? dollars / units : null);
  }
  return { vwap, relative };
}

export function changeAt(candles: Candle[], seconds: number) {
  const last = candles.at(-1);
  if (!last) return null;
  const prior = candles.find((x) => x.time === last.time - seconds);
  return prior ? 100 * (last.close / prior.close - 1) : null;
}
