import { finding, iso, m, toNum, unavailable, type Finding, type SourceRef } from "../envelope";

/**
 * Cross-venue derivatives positioning from CoinGecko `/derivatives` tickers for one underlying.
 * CoinGecko does not report each venue's funding interval, so rates are shown as reported and never annualized or averaged into one number.
 */
export function derivativesPositioning(subject: string, tickers: any[], match: { coinId?: string | null; indexId?: string | null }, source: SourceRef): Finding {
  const rows = tickers.filter((t) => t.contract_type === "perpetual" && ((match.coinId && t.coin_id === match.coinId) || (match.indexId && String(t.index_id).toUpperCase() === match.indexId.toUpperCase())))
    .map((t) => ({ venue: String(t.market), symbol: String(t.symbol), price: toNum(t.price), index: toNum(t.index), basisPct: toNum(t.basis), spreadPct: toNum(t.spread), fundingRateAsReported: toNum(t.funding_rate), openInterestUsd: toNum(t.open_interest), volume24hUsd: toNum(t.volume_24h), lastTradedAt: iso((toNum(t.last_traded_at) ?? NaN) * 1000) }))
    .filter((r) => r.openInterestUsd != null || r.volume24hUsd != null).sort((a, b) => (b.openInterestUsd ?? 0) - (a.openInterestUsd ?? 0));
  if (!rows.length) return unavailable("derivatives.positioning", subject, "Perpetuals positioning", "EMPTY", "CoinGecko /derivatives", "No perpetual tickers for this asset.", [source]);
  const oi = rows.reduce((s, r) => s + (r.openInterestUsd ?? 0), 0);
  const f = rows.map((r) => r.fundingRateAsReported).filter((x): x is number => x != null);
  const b = rows.map((r) => r.basisPct).filter((x): x is number => x != null);
  const pos = f.filter((x) => x > 0).length, neg = f.filter((x) => x < 0).length;
  const newest = rows.map((r) => r.lastTradedAt).filter(Boolean).sort().pop() ?? null;
  return finding({
    kind: "derivatives.positioning", subject, title: "Perpetuals positioning (cross-venue)", value: { venues: rows.length, openInterestUsd: oi, topVenueOiSharePct: oi ? ((rows[0]!.openInterestUsd ?? 0) / oi) * 100 : null, fundingPositiveVenues: pos, fundingNegativeVenues: neg, fundingMinAsReported: f.length ? Math.min(...f) : null, fundingMaxAsReported: f.length ? Math.max(...f) : null, basisMinPct: b.length ? Math.min(...b) : null, basisMaxPct: b.length ? Math.max(...b) : null, rows: rows.slice(0, 30) },
    availability: "AVAILABLE", sources: [{ ...source, sourceTimestamp: newest }],
    method: "CoinGecko /derivatives perpetual tickers matched on coin_id/index_id. OI summed in USD. Funding shown per venue exactly as reported; venues settle at different intervals (1h/4h/8h), so no cross-venue average or annualization.",
    caveats: ["Funding interval is not reported by CoinGecko; compare signs and dispersion, not magnitudes across venues.", "OI history is not available from CoinGecko; changes come from the underlyings endpoint or AXIOR snapshots."],
    metrics: [m("Open interest", oi, "usd"), m("Venues", rows.length, "count"), m("Top venue OI share", oi ? ((rows[0]!.openInterestUsd ?? 0) / oi) * 100 : null, "pct"), m("Funding > 0 venues", pos, "count"), m("Funding < 0 venues", neg, "count"), m("Basis range", b.length ? `${Math.min(...b).toFixed(3)}% … ${Math.max(...b).toFixed(3)}%` : null, "text")],
    table: { columns: ["Venue", "Symbol", "Price", "Basis %", "Funding (as reported)", "OI USD", "Volume 24h"], rows: rows.slice(0, 30).map((r) => [r.venue, r.symbol, r.price, r.basisPct, r.fundingRateAsReported, r.openInterestUsd != null ? Math.round(r.openInterestUsd) : null, r.volume24hUsd != null ? Math.round(r.volume24hUsd) : null]) },
  });
}

/** Aggregated OI change and funding from `/derivatives/exchanges/underlyings` (Analyst+, coin or RWA underlyings). */
export function underlyingSummary(subject: string, list: any[], id: string, source: SourceRef): Finding {
  const u = list.find((x) => x.id === id);
  if (!u) return unavailable("derivatives.underlying", subject, "Derivatives summary", "ASSET_UNSUPPORTED", "CoinGecko derivatives underlyings", `No derivatives underlying '${id}' on CoinGecko.`, [source]);
  const v = { type: u.underlying_type ?? null, openInterestUsd: toNum(u.open_interest), oiChange1hPct: toNum(u.open_interest_change_percentage_1h), oiChange24hPct: toNum(u.open_interest_change_percentage_24h), fundingRateAggregate: toNum(u.funding_rate), volume24hUsd: toNum(u.total_volume), priceChange24hPct: toNum(u.price_change_percentage_24h) };
  return finding({
    kind: "derivatives.underlying", subject, title: "Derivatives summary (all venues)", value: v, availability: "AVAILABLE", sources: [source],
    method: "CoinGecko derivatives underlyings: aggregated OI, its 1h/24h change, aggregate funding rate and volume as computed by CoinGecko.",
    caveats: ["CoinGecko's aggregate funding methodology and interval are not published; treat as a direction indicator."],
    metrics: [m("Open interest", v.openInterestUsd, "usd"), m("OI 1h", v.oiChange1hPct, "pct"), m("OI 24h", v.oiChange24hPct, "pct"), m("Funding (aggregate)", v.fundingRateAggregate, "ratio"), m("Volume 24h", v.volume24hUsd, "usd")],
  });
}
