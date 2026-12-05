import { finding, type Finding, type SourceRef } from "../envelope";

/**
 * Market Radar (owner brief §5): configurable, deterministic scanners over AXIOR's scope (held, watched, investigated, registry).
 * Alerts describe unusual measurements against an asset baseline. They never claim manipulation, insider activity or an opportunity.
 */
export type RadarRuleId = "abnormal_volume" | "price_move" | "liquidity_drop" | "holder_change" | "flow_imbalance" | "oi_change" | "funding_divergence" | "funding_shift" | "stablecoin_deviation" | "rwa_divergence" | "borrow_rate_change";
export interface RadarRuleDef { id: RadarRuleId; label: string; unit: string; defaultThreshold: number; description: string; scope: "registry" | "scope" }
export const RADAR_RULES: RadarRuleDef[] = [
  { id: "abnormal_volume", label: "Abnormal volume", unit: "× median", defaultThreshold: 2.5, description: "24h volume vs the asset's median daily volume over the prior 30 days.", scope: "registry" },
  { id: "price_move", label: "Large price move", unit: "σ", defaultThreshold: 3, description: "|24h change| in units of the asset's 30-day daily return volatility.", scope: "registry" },
  { id: "liquidity_drop", label: "Liquidity deterioration", unit: "% drop", defaultThreshold: 25, description: "DEX reserves vs the previous AXIOR daily snapshot.", scope: "registry" },
  { id: "holder_change", label: "Holder-count change", unit: "% in 7d", defaultThreshold: 5, description: "Absolute 7-day change in holder count.", scope: "scope" },
  { id: "flow_imbalance", label: "Buy/sell imbalance", unit: "share off 50%", defaultThreshold: 0.15, description: "Buy share of 24h DEX transactions (≥ 200 tx) away from 50%.", scope: "scope" },
  { id: "oi_change", label: "Open-interest change", unit: "% in 24h", defaultThreshold: 15, description: "Aggregate OI change over 24 h (CoinGecko underlyings).", scope: "registry" },
  { id: "funding_divergence", label: "Funding divergence", unit: "% of OI", defaultThreshold: 25, description: "Venues holding at least this share of OI pay funding in the opposite direction to the OI majority.", scope: "registry" },
  { id: "funding_shift", label: "Funding regime shift", unit: "pp APR", defaultThreshold: 20, description: "Hyperliquid 24h mean funding APR vs its 7-day mean (same venue, hourly).", scope: "registry" },
  { id: "stablecoin_deviation", label: "Stablecoin deviation", unit: "bps", defaultThreshold: 30, description: "|price − $1| for registry stablecoins.", scope: "registry" },
  { id: "rwa_divergence", label: "RWA token divergence", unit: "bps", defaultThreshold: 150, description: "Token price vs the median of other tokenized products on the same underlying (venue prices, not the underlying).", scope: "scope" },
  { id: "borrow_rate_change", label: "Financing-cost change", unit: "% relative", defaultThreshold: 50, description: "Jupiter Perps hourly borrow rate vs the previous AXIOR snapshot.", scope: "registry" },
];
export type RadarConfig = Partial<Record<RadarRuleId, { enabled?: boolean; threshold?: number }>>;

export interface RadarInputs {
  at: string;
  markets: { assetId: string; symbol: string; category: "crypto" | "stablecoin" | "tokenized_equity"; priceUsd: number | null; change24hPct: number | null; volume24hUsd: number | null }[];
  baselines: Record<string, { medianDailyVolumeUsd: number | null; dailyReturnStdPct: number | null; days: number }>;
  holders: Record<string, { change7dPct: number | null }>;
  pools: Record<string, { buys: number; sells: number }>;
  liquidity: Record<string, { nowUsd: number; prevUsd: number | null; prevAt: string | null }>;
  oi: Record<string, { change24hPct: number | null; openInterestUsd: number | null }>;
  fundingVenues: Record<string, { venue: string; rate: number | null; oiUsd: number | null }[]>;
  hlFunding: Record<string, { apr24h: number | null; apr7d: number | null }>;
  rwa: Record<string, { divergenceBps: number | null; products: number }>;
  borrow: Record<string, { now: number; prev: number | null; prevAt: string | null }>;
  sources: Partial<Record<RadarRuleId, SourceRef[]>>;
  /** Per-subject sources (take precedence over `sources`), so an alert never cites another asset's request. */
  subjectSources?: Record<string, Partial<Record<RadarRuleId, SourceRef[]>>>;
  persistent: boolean;
}
export interface RadarCoverage { rule: RadarRuleId; enabled: boolean; threshold: number; evaluated: number; alerts: number; note: string | null }

const DISCLAIMER = "Unusual measurement only: not evidence of manipulation or insider activity, and not a trading opportunity.";

export function evaluateRadar(inp: RadarInputs, cfg: RadarConfig = {}): { alerts: Finding[]; coverage: RadarCoverage[] } {
  const alerts: Finding[] = [];
  const coverage: RadarCoverage[] = [];
  for (const def of RADAR_RULES) {
    const c = cfg[def.id] ?? {};
    const enabled = c.enabled ?? true, th = Number.isFinite(c.threshold) ? c.threshold! : def.defaultThreshold;
    let evaluated = 0, note: string | null = null;
    const before = alerts.length;
    const push = (subject: string, observed: number, baseline: string, summary: string, extra: Record<string, unknown> = {}) => alerts.push(finding({
      kind: `radar.${def.id}`, subject, title: `${def.label}: ${inp.markets.find((x) => x.assetId === subject)?.symbol ?? subject.toUpperCase()}`, value: { rule: def.id, observed, threshold: th, unit: def.unit, baseline, ...extra },
      availability: "AVAILABLE", sources: inp.subjectSources?.[subject]?.[def.id] ?? inp.sources[def.id] ?? [], method: `${def.description} Alert when ≥ ${th} ${def.unit}.`, caveats: [DISCLAIMER], summary, computedAt: inp.at,
    }));
    if (enabled) {
      switch (def.id) {
        case "abnormal_volume":
          for (const mk of inp.markets) { const b = inp.baselines[mk.assetId]; if (!b?.medianDailyVolumeUsd || mk.volume24hUsd == null) continue; evaluated++; const r = mk.volume24hUsd / b.medianDailyVolumeUsd; if (r >= th) push(mk.assetId, r, `median daily volume $${Math.round(b.medianDailyVolumeUsd).toLocaleString("en-US")} (${b.days} d)`, `24h volume is ${r.toFixed(1)}× its 30-day median.`); }
          break;
        case "price_move":
          for (const mk of inp.markets) { if (mk.category === "stablecoin") continue; const b = inp.baselines[mk.assetId]; if (!b?.dailyReturnStdPct || mk.change24hPct == null) continue; evaluated++; const z = Math.abs(mk.change24hPct) / b.dailyReturnStdPct; if (z >= th) push(mk.assetId, z, `30-day daily σ ${b.dailyReturnStdPct.toFixed(2)}%`, `${mk.change24hPct > 0 ? "+" : ""}${mk.change24hPct.toFixed(2)}% in 24h = ${z.toFixed(1)}σ.`, { change24hPct: mk.change24hPct }); }
          break;
        case "liquidity_drop":
          for (const [id, l] of Object.entries(inp.liquidity)) { if (l.prevUsd == null || l.prevUsd <= 0) continue; evaluated++; const d = ((l.nowUsd - l.prevUsd) / l.prevUsd) * 100; if (-d >= th) push(id, -d, `previous snapshot $${Math.round(l.prevUsd).toLocaleString("en-US")} at ${l.prevAt}`, `DEX reserves down ${(-d).toFixed(1)}% since the last snapshot.`); }
          if (!evaluated) note = inp.persistent ? "Waiting for a previous daily snapshot." : "Needs persistent storage for previous liquidity snapshots (NOT_COLLECTED).";
          break;
        case "holder_change":
          for (const [id, h] of Object.entries(inp.holders)) { if (h.change7dPct == null) continue; evaluated++; if (Math.abs(h.change7dPct) >= th) push(id, Math.abs(h.change7dPct), "holder count 7 days earlier", `Holder count ${h.change7dPct > 0 ? "up" : "down"} ${Math.abs(h.change7dPct).toFixed(1)}% in 7 days.`, { change7dPct: h.change7dPct }); }
          if (!evaluated) note = "Evaluated only for held, watched or investigated assets.";
          break;
        case "flow_imbalance":
          for (const [id, p] of Object.entries(inp.pools)) { const n = p.buys + p.sells; if (n < 200) continue; evaluated++; const share = p.buys / n; if (Math.abs(share - 0.5) >= th) push(id, Math.abs(share - 0.5), "balanced flow = 50% buys", `${(share * 100).toFixed(0)}% of ${n.toLocaleString("en-US")} DEX transactions in 24h were buys.`, { buyShare: share, transactions: n }); }
          if (!evaluated) note = "Evaluated only for held, watched or investigated assets with ≥ 200 DEX transactions.";
          break;
        case "oi_change":
          for (const [id, o] of Object.entries(inp.oi)) { if (o.change24hPct == null) continue; evaluated++; if (Math.abs(o.change24hPct) >= th) push(id, Math.abs(o.change24hPct), "aggregate OI 24h earlier (CoinGecko)", `Open interest ${o.change24hPct > 0 ? "up" : "down"} ${Math.abs(o.change24hPct).toFixed(1)}% in 24h.`, { change24hPct: o.change24hPct, openInterestUsd: o.openInterestUsd }); }
          break;
        case "funding_divergence":
          for (const [id, vs] of Object.entries(inp.fundingVenues)) {
            const v = vs.filter((x) => x.rate != null && x.rate !== 0 && (x.oiUsd ?? 0) > 0); const tot = v.reduce((s, x) => s + x.oiUsd!, 0); if (v.length < 2 || !tot) continue; evaluated++;
            const pos = v.filter((x) => x.rate! > 0).reduce((s, x) => s + x.oiUsd!, 0), neg = tot - pos; const minority = (Math.min(pos, neg) / tot) * 100;
            if (minority >= th) push(id, minority, "OI-weighted funding direction across venues", `${minority.toFixed(0)}% of OI sits on venues where funding runs ${pos > neg ? "negative" : "positive"}, against the majority.`, { positiveOiUsd: pos, negativeOiUsd: neg });
          }
          break;
        case "funding_shift":
          for (const [id, f] of Object.entries(inp.hlFunding)) { if (f.apr24h == null || f.apr7d == null) continue; evaluated++; const d = f.apr24h - f.apr7d; if (Math.abs(d) >= th) push(id, Math.abs(d), `Hyperliquid 7-day mean ${f.apr7d.toFixed(1)}% APR`, `Hyperliquid funding averaged ${f.apr24h.toFixed(1)}% APR over 24h vs ${f.apr7d.toFixed(1)}% over 7 days.`, { apr24h: f.apr24h, apr7d: f.apr7d }); }
          break;
        case "stablecoin_deviation":
          for (const mk of inp.markets) { if (mk.category !== "stablecoin" || mk.priceUsd == null) continue; evaluated++; const bps = Math.abs(mk.priceUsd - 1) * 10_000; if (bps >= th) push(mk.assetId, bps, "$1.00 peg", `${mk.symbol} at $${mk.priceUsd.toFixed(4)} (${bps.toFixed(0)} bps from peg).`); }
          break;
        case "rwa_divergence":
          for (const [id, r] of Object.entries(inp.rwa)) { if (r.divergenceBps == null || r.products < 2) continue; evaluated++; if (Math.abs(r.divergenceBps) >= th) push(id, Math.abs(r.divergenceBps), `median of ${r.products - 1} other tokenized products (venue prices)`, `Token trades ${r.divergenceBps > 0 ? "above" : "below"} other tokenized versions of the same stock by ${Math.abs(r.divergenceBps).toFixed(0)} bps. Products differ in share ratio and terms.`); }
          if (!evaluated) note = "Evaluated for tokenized equities in scope with ≥ 2 tokenized products on CoinGecko.";
          break;
        case "borrow_rate_change":
          for (const [id, b] of Object.entries(inp.borrow)) { if (b.prev == null || b.prev <= 0) continue; evaluated++; const d = ((b.now - b.prev) / b.prev) * 100; if (Math.abs(d) >= th) push(id, Math.abs(d), `previous snapshot ${(b.prev * 100).toFixed(4)}%/h at ${b.prevAt}`, `Jupiter Perps ${id.toUpperCase()} borrow rate ${d > 0 ? "up" : "down"} ${Math.abs(d).toFixed(0)}% (${(b.now * 100).toFixed(4)}%/h).`); }
          if (!evaluated) note = inp.persistent ? "Waiting for a previous snapshot." : "Needs persistent storage for previous borrow-rate snapshots (NOT_COLLECTED).";
          break;
      }
    }
    coverage.push({ rule: def.id, enabled, threshold: th, evaluated, alerts: alerts.length - before, note: enabled ? note : "Disabled" });
  }
  return { alerts, coverage };
}

/** Baseline helpers from a CoinGecko market_chart (prices + total_volumes, hourly or daily samples). */
export function baselineFromChart(chart: { prices?: [number, number][]; total_volumes?: [number, number][] }, nowMs: number): { medianDailyVolumeUsd: number | null; dailyReturnStdPct: number | null; days: number } {
  const daily = (s: [number, number][] = []) => { const out: number[] = []; let next = -Infinity; for (const [t, v] of [...s].sort((a, b) => a[0] - b[0])) { if (t >= nowMs - 86400_000) break; if (t >= next) { out.push(v); next = t + 86400_000 - 3600_000; } } return out; };
  const vols = daily(chart.total_volumes).filter((v) => v > 0).sort((a, b) => a - b);
  const px = daily(chart.prices);
  const rets = px.slice(1).map((p, i) => (p / px[i]! - 1) * 100);
  const mean = rets.reduce((s, r) => s + r, 0) / (rets.length || 1);
  const sd = rets.length >= 10 ? Math.sqrt(rets.reduce((s, r) => s + (r - mean) ** 2, 0) / (rets.length - 1)) : null;
  return { medianDailyVolumeUsd: vols.length >= 10 ? vols[Math.floor(vols.length / 2)]! : null, dailyReturnStdPct: sd, days: vols.length };
}
