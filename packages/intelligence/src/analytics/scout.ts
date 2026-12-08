import type { OnchainPool } from "@axior/coingecko";

/**
 * Market Scout (spec §9): bounded post-filter over CoinGecko Megafilter pools. Server-side Megafilter does the supported numeric filters;
 * this evaluates the rest on known values only. An unknown value never passes a criterion: the pool is excluded and counted as unknown.
 */
export type ScoutMetric = "liquidity" | "volume24h" | "fdv" | "marketCap" | "change24h";
export interface ScoutFilter { metric: ScoutMetric; op: "gt" | "lt"; value: number }
export interface ScoutCriteria { filters: ScoutFilter[]; volumeTrend?: "up" | "down" }
export interface ScoutRow {
  poolAddress: string; name: string; dex: string; baseMint: string; baseSymbol: string | null; quoteSymbol: string | null;
  liquidity: number | null; volume24h: number | null; volumeH1: number | null; prevHourlyAvg: number | null; change24h: number | null;
  fdv: number | null; marketCap: number | null; ageHours: number | null;
}
export interface ScoutResult { rows: ScoutRow[]; evaluated: number; unknownExcluded: Record<string, number>; duplicatesMerged: number }

export const VOLUME_TREND_DEFINITION =
  "Increasing volume = the pool's last-1h USD volume is above its average hourly volume over the 5 hours before that ((6h volume − 1h volume) ÷ 5), from GeckoTerminal's rolling 1h/6h windows (not clock-aligned hours). Decreasing = below.";

const n = (x: string | number | null | undefined) => { if (x == null || x === "") return null; const v = Number(x); return Number.isFinite(v) ? v : null; };

export function scoutRow(p: OnchainPool, included: Map<string, string>, dexes: Map<string, string>, now: number): ScoutRow {
  const a = p.attributes;
  const vh1 = n(a.volume_usd?.h1), vh6 = n(a.volume_usd?.h6);
  const prev = vh1 != null && vh6 != null && vh6 >= vh1 ? (vh6 - vh1) / 5 : null;
  const baseId = p.relationships.base_token.data.id, quoteId = p.relationships.quote_token.data.id;
  const created = a.pool_created_at ? Date.parse(a.pool_created_at) : NaN;
  return {
    poolAddress: a.address, name: a.name, dex: dexes.get(p.relationships.dex.data.id) ?? p.relationships.dex.data.id,
    baseMint: baseId.replace(/^solana_/, ""), baseSymbol: included.get(baseId) ?? null, quoteSymbol: included.get(quoteId) ?? null,
    liquidity: n(a.reserve_in_usd), volume24h: n(a.volume_usd?.h24), volumeH1: vh1, prevHourlyAvg: prev, change24h: n(a.price_change_percentage?.h24),
    fdv: n(a.fdv_usd), marketCap: n(a.market_cap_usd), ageHours: Number.isFinite(created) ? Math.max(0, (now - created) / 3600_000) : null,
  };
}

export function scout(rows: ScoutRow[], c: ScoutCriteria): ScoutResult {
  const unknownExcluded: Record<string, number> = {};
  const miss = (k: string) => { unknownExcluded[k] = (unknownExcluded[k] ?? 0) + 1; };
  const pass = rows.filter((r) => {
    for (const f of c.filters) {
      const v = r[f.metric];
      if (v == null) { miss(f.metric); return false; }
      if (f.op === "gt" ? !(v > f.value) : !(v < f.value)) return false;
    }
    if (c.volumeTrend) {
      if (r.volumeH1 == null || r.prevHourlyAvg == null) { miss("volumeTrend"); return false; }
      if (c.volumeTrend === "up" ? !(r.volumeH1 > r.prevHourlyAvg) : !(r.volumeH1 < r.prevHourlyAvg)) return false;
    }
    return true;
  });
  // One row per base token: its deepest pool (a token is not counted twice because it trades in two pools).
  const best = new Map<string, ScoutRow>();
  for (const r of pass) { const b = best.get(r.baseMint); if (!b || (r.liquidity ?? 0) > (b.liquidity ?? 0)) best.set(r.baseMint, r); }
  return { rows: [...best.values()], evaluated: rows.length, unknownExcluded, duplicatesMerged: pass.length - best.size };
}

/** Megafilter query parameters for the filters it supports server-side (verified against CoinGecko docs 2026-12-08). */
export function megafilterParams(c: ScoutCriteria): Record<string, number | string> {
  const p: Record<string, number | string> = {};
  for (const f of c.filters) {
    const side = f.op === "gt" ? "min" : "max";
    if (f.metric === "liquidity") p[`reserve_in_usd_${side}`] = f.value;
    if (f.metric === "volume24h") p[`h24_volume_usd_${side}`] = f.value;
    if (f.metric === "fdv") p[`fdv_usd_${side}`] = f.value;
    if (f.metric === "change24h") { p[`price_change_percentage_${side}`] = f.value; p.price_change_percentage_duration = "24h"; }
  }
  return p;
}
