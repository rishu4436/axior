/** Timeframe phrases → normalized candle intervals ("15m", "1h", "4h", "1D", "1W"). Never substitutes one interval for another. */
const WORD_NUM: Record<string, number> = { one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6, eight: 8, twelve: 12, fifteen: 15, thirty: 30, ek: 1, do: 2, teen: 3, char: 4, chaar: 4 };

export interface TimeframeHit { tf: string; start: number; end: number; text: string }

function norm(n: number, unit: "m" | "h" | "D" | "W"): string {
  if (unit === "m" && n % 60 === 0) return `${n / 60}h`;
  if (unit === "h" && n === 24) return "1D";
  return `${n}${unit}`;
}

/** Find every timeframe phrase in lower-cased, normalized text. */
export function findTimeframes(t: string): TimeframeHit[] {
  const hits: TimeframeHit[] = [];
  const add = (m: RegExpMatchArray, tf: string) => { const start = m.index!; const end = start + m[0].length; if (!hits.some((h) => start < h.end && end > h.start)) hits.push({ tf, start, end, text: m[0] }); };
  for (const m of t.matchAll(/\b(\d{1,3})\s*-?\s*(m|min|mins|minute|minutes)\b/g)) add(m, norm(Number(m[1]), "m"));
  for (const m of t.matchAll(/\b(\d{1,2})\s*-?\s*(h|hr|hrs|hour|hours|hourly)\b/g)) add(m, norm(Number(m[1]), "h"));
  for (const m of t.matchAll(/\b(one|two|three|four|six|eight|twelve|fifteen|thirty|a|an)\s*-?\s*(hour|hours|hr|minute|minutes|min)\b/g)) {
    const n = WORD_NUM[m[1]!]!; add(m, m[2]!.startsWith("h") ? norm(n, "h") : norm(n, "m"));
  }
  for (const m of t.matchAll(/\b(ek|do|teen|char|chaar)\s+(ghanta|ghante|ghanton)\b/g)) add(m, norm(WORD_NUM[m[1]!]!, "h"));
  for (const m of t.matchAll(/\b(hourly)\b/g)) add(m, "1h");
  for (const m of t.matchAll(/\b(daily|1\s*d|1\s*day|one\s*day|day\s+chart|d1)\b/g)) add(m, "1D");
  for (const m of t.matchAll(/\b(weekly|1\s*w|1\s*week|one\s*week|week\s+chart|w1)\b/g)) add(m, "1W");
  return hits.sort((a, b) => a.start - b.start);
}

/**
 * Candle intervals the terminal chart can actually show. CoinGecko OHLC sets granularity by range:
 * 1–2 days → 30m, 3–30 days → 4h, 31+ days → 4d. Other intervals are reported unavailable, never substituted.
 */
export const CHART_INTERVALS: Record<string, { days: 1 | 7 | 30 | 90 | 365; label: string; hourly?: true }> = {
  "1h": { days: 7, label: "1h candles (7D range, CoinGecko hourly OHLC; needs a CoinGecko plan with hourly OHLC)", hourly: true },
  "30m": { days: 1, label: "30m candles (1D range)" },
  "4h": { days: 7, label: "4h candles (7D range)" },
  "4d": { days: 90, label: "4d candles (3M range)" },
};
export function chartIntervalFor(days: number, hourly = false): string { return hourly ? "1h" : days <= 2 ? "30m" : days <= 30 ? "4h" : "4d"; }
/** Default timeframe of the deterministic levels engine. */
export const LEVELS_TIMEFRAME = "1D";
/** Timeframes the levels engine can compute: daily, plus intraday from CoinGecko hourly candles (2h/3h/4h aggregated, UTC-aligned). */
export const LEVEL_TIMEFRAMES: readonly string[] = ["1h", "2h", "3h", "4h", "1D"];
