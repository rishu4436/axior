import type { FilterMetric, ScanFilter, ScanTrend } from "./types";

const UNIT: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, lakh: 1e5, lakhs: 1e5, lac: 1e5, crore: 1e7, crores: 1e7, cr: 1e7 };

/** "100k", "$1.5m", "10 lakh", "2 billion" → number (USD). Returns null when the unit is unknown. */
export function parseAmount(numText: string, unitText?: string): number | null {
  const n = Number(numText.replace(/[$,]/g, ""));
  if (!Number.isFinite(n)) return null;
  if (!unitText) return n;
  const u = UNIT[unitText.toLowerCase()];
  return u ? n * u : null;
}

const METRIC: [RegExp, FilterMetric][] = [
  [/\b(liquidity|liq|tvl|reserves?)\b/, "liquidity"], [/\b(fdv|fully\s*diluted)\b/, "fdv"],
  [/\b(volume|vol|traded)\b/, "volume24h"], [/\b(market\s*cap|mcap|mkt\s*cap|valuation)\b/, "marketCap"], [/\b(7d|7\s*day|week|weekly)\b/, "change7d"],
  [/\b(price)\b/, "price"], [/\b(up|down|gain(?:ed|ing|ers)?|los(?:t|ing|ers)|change|moved|pump(?:ed|ing)?|dump(?:ed|ing)?|rose|fell|dropped)\b/, "change24h"],
];

/**
 * Scanner filter clauses: "volume above 1m", "market cap under 50 lakh", "up more than 10%", "down 5%".
 * Validates ranges (no negative sizes, percent within ±1000). Returns parsed filters and the fragments it could not interpret.
 */
export function parseFilters(text: string): { filters: ScanFilter[]; invalid: string[] } {
  const filters: ScanFilter[] = []; const invalid: string[] = [];
  const re = /((?:[a-z0-9]+\s+){0,4}?)(above|over|greater than|more than|at least|>=?|>|exceeding|below|under|less than|at most|<=?|<|up|down|gained|lost|dropped|fell|rose)\s+(?:than\s+)?(-?\$?\d[\d,]*(?:\.\d+)?)\s*(%|percent|k|m|mm|mn|b|bn|million|billion|thousand|lakh|lakhs|lac|crore|crores|cr)?(?![a-z0-9])/g;
  for (const m of text.matchAll(re)) {
    const pre = m[1] ?? ""; const opw = m[2]!; const unit = m[4];
    const window = `${pre} ${opw}`;
    const metric = METRIC.find(([r]) => r.test(window))?.[1] ?? (unit === "%" || unit === "percent" ? "change24h" : null);
    if (!metric) continue;
    const isPct = unit === "%" || unit === "percent";
    const raw = isPct ? Number(m[3]!.replace(/[$,]/g, "")) : parseAmount(m[3]!, unit);
    if (raw == null || !Number.isFinite(raw)) { invalid.push(m[0].trim()); continue; }
    const downWord = /\b(down|lost|dropped|fell)\b/.test(opw);
    const lt = /^(below|under|less than|at most|<=?|<)$/.test(opw);
    let op: "gt" | "lt" = lt ? "lt" : "gt"; let value = raw;
    if (metric === "change24h" || metric === "change7d") {
      if (!isPct) { invalid.push(m[0].trim()); continue; }
      if (Math.abs(value) > 1000) { invalid.push(m[0].trim()); continue; }
      if (downWord) { op = "lt"; value = -Math.abs(value); }
    } else {
      if (isPct || value < 0) { invalid.push(m[0].trim()); continue; }
    }
    filters.push({ metric, op, value, unit: isPct ? "pct" : "usd", text: m[0].trim() });
  }
  return { filters: filters.slice(0, 6), invalid };
}

export function describeFilter(f: ScanFilter): string {
  const label: Record<FilterMetric, string> = { volume24h: "24h volume", marketCap: "Market cap", change24h: "24h change", change7d: "7d change", price: "Price", liquidity: "Liquidity", fdv: "FDV" };
  const v = f.unit === "pct" ? `${f.value > 0 ? "+" : ""}${f.value}%` : f.value >= 1e9 ? `$${f.value / 1e9}B` : f.value >= 1e6 ? `$${f.value / 1e6}M` : f.value >= 1e3 ? `$${f.value / 1e3}K` : `$${f.value}`;
  return `${label[f.metric]} ${f.op === "gt" ? ">" : "<"} ${v}`;
}

const UP = "increasing|rising|growing|higher|surging|accelerating|climbing|expanding";
const DOWN = "decreasing|falling|declining|shrinking|lower|fading|dropping";
/** "increasing volume", "volume rising", "growing holders" → trend predicates. */
export function parseTrends(text: string): ScanTrend[] {
  const out: ScanTrend[] = [];
  const add = (metric: ScanTrend["metric"], word: string, t: string) => { const dir = new RegExp(`^(${UP})$`).test(word) ? "up" : "down"; if (!out.some((x) => x.metric === metric)) out.push({ metric, dir, text: t.trim() }); };
  for (const m of text.matchAll(new RegExp(`\\b(${UP}|${DOWN})\\s+(?:trading\\s+|24h\\s+|hourly\\s+)?(volume|vol|holders?|holder count)\\b`, "g"))) add(/^hold/.test(m[2]!) ? "holders" : "volume", m[1]!, m[0]);
  for (const m of text.matchAll(new RegExp(`\\b(volume|vol|holders?|holder count)\\s+(?:is\\s+|are\\s+)?(${UP}|${DOWN})\\b`, "g"))) add(/^hold/.test(m[1]!) ? "holders" : "volume", m[2]!, m[0]);
  return out;
}
export function describeTrend(t: ScanTrend): string { return `${t.metric === "volume" ? "Volume" : "Holders"} ${t.dir === "up" ? "increasing" : "decreasing"}`; }
