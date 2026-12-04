import type { Bar } from "./types";

const DAY = 86_400_000;

/**
 * CoinGecko /coins/{id}/market_chart (days > 90) returns one sample per day at ~00:00 UTC plus a final
 * "now" sample. AXIOR keeps exactly one sample per UTC day, the first at/after midnight (CoinGecko's daily
 * price), assigns it to the PREVIOUS day as that day's close, and drops the trailing intraday sample so an
 * unfinished day is never treated as a close.
 */
export function dailyClosesFromMarketChart(prices: [number, number][], nowMs: number): Bar[] {
  const byDay = new Map<number, number>();
  for (const [t, p] of [...prices].sort((a, b) => a[0] - b[0])) {
    if (!Number.isFinite(p) || p <= 0) continue;
    const day = Math.floor(t / DAY) * DAY;
    if (t - day > 2 * 3_600_000) continue; // not a daily (midnight) sample
    if (!byDay.has(day)) byDay.set(day, p);
  }
  const today = Math.floor(nowMs / DAY) * DAY;
  return [...byDay.entries()]
    .filter(([day]) => day <= today)
    .map(([day, close]) => ({ t: day - DAY, close }))
    .sort((a, b) => a.t - b.t);
}

/** Days with no sample inside the range (reported, never interpolated). */
export function missingDays(bars: Bar[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < bars.length; i++) for (let t = bars[i - 1]!.t + DAY; t < bars[i]!.t; t += DAY) out.push(t);
  return out;
}
