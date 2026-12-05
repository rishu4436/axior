import { finding, m, toNum, unavailable, type Finding, type SourceRef } from "../envelope";

/** DEX liquidity across the token's top pools (GeckoTerminal `/tokens/{addr}/pools`). Depth at a price impact is NOT reported here. */
export function dexLiquidity(subject: string, raw: any, source: SourceRef): Finding {
  const pools: any[] = Array.isArray(raw?.data) ? raw.data : [];
  const dexOf = (p: any) => p?.relationships?.dex?.data?.id ?? null;
  const rows = pools.map((p) => p.attributes ?? {}).map((a, i) => ({ address: String(a.address), name: String(a.name ?? ""), dex: dexOf(pools[i]), reserveUsd: toNum(a.reserve_in_usd), volume24hUsd: toNum(a.volume_usd?.h24), createdAt: a.pool_created_at ?? null }))
    .filter((r) => r.reserveUsd != null).sort((a, b) => b.reserveUsd! - a.reserveUsd!);
  if (!rows.length) return unavailable("liquidity.dex", subject, "DEX liquidity", "EMPTY", "GeckoTerminal token pools", "No pools with reported reserves.", [source]);
  const total = rows.reduce((s, r) => s + r.reserveUsd!, 0), vol = rows.reduce((s, r) => s + (r.volume24hUsd ?? 0), 0);
  const dexes = new Set(rows.map((r) => r.dex).filter(Boolean));
  const topShare = rows[0]!.reserveUsd! / total;
  const value = { pools: rows.length, dexes: dexes.size, totalReserveUsd: total, volume24hUsd: vol, volumeToReserve: total ? vol / total : null, topPoolSharePct: topShare * 100, rows: rows.slice(0, 10) };
  return finding({
    kind: "liquidity.dex", subject, title: "DEX liquidity", value, availability: "AVAILABLE", sources: [source],
    method: "Sum of reserve_in_usd and 24h volume over the token's top pools returned by GeckoTerminal (pool reserves include both sides of each pair).",
    caveats: ["Reserves are not executable depth: concentrated-liquidity pools can quote far less size near the current price. Use the pre-trade quote for a specific size.", `Covers the top ${rows.length} pools only.`],
    metrics: [m("Total reserves", total, "usd"), m("24h volume", vol, "usd"), m("Volume / reserves", value.volumeToReserve, "x"), m("Top pool share", value.topPoolSharePct, "pct"), m("Pools", rows.length, "count"), m("DEXes", dexes.size, "count")],
    table: { columns: ["Pool", "DEX", "Reserves USD", "Volume 24h USD", "Created"], rows: rows.slice(0, 10).map((r) => [r.name, r.dex, Math.round(r.reserveUsd!), r.volume24hUsd != null ? Math.round(r.volume24hUsd) : null, r.createdAt?.slice(0, 10) ?? null]) },
  });
}

/** CEX/DEX market tickers from `/coins/{id}/tickers`: spread, ±2% depth (cost to move) and venue concentration. */
export function venueTickers(subject: string, raw: any, source: SourceRef, title = "Trading venues"): Finding {
  const t: any[] = Array.isArray(raw?.tickers) ? raw.tickers : [];
  const rows = t.filter((x) => !x.is_anomaly).map((x) => ({ venue: String(x.market?.name ?? x.market?.identifier ?? "?"), pair: `${x.base}/${x.target}`, coinId: x.coin_id ?? null, lastUsd: toNum(x.converted_last?.usd), volumeUsd: toNum(x.converted_volume?.usd), spreadPct: toNum(x.bid_ask_spread_percentage), depthUp2Usd: toNum(x.cost_to_move_up_usd), depthDown2Usd: toNum(x.cost_to_move_down_usd), stale: x.is_stale === true, ts: x.last_traded_at ?? x.timestamp ?? null }))
    .sort((a, b) => (b.volumeUsd ?? 0) - (a.volumeUsd ?? 0));
  if (!rows.length) return unavailable("liquidity.venues", subject, title, "EMPTY", "CoinGecko tickers", "No non-anomalous tickers.", [source]);
  const vol = rows.reduce((s, r) => s + (r.volumeUsd ?? 0), 0);
  const fresh = rows.filter((r) => !r.stale);
  const prices = fresh.map((r) => r.lastUsd).filter((x): x is number => x != null).sort((a, b) => a - b);
  const med = prices.length ? prices[Math.floor(prices.length / 2)]! : null;
  const dispersionBps = med && prices.length > 1 ? ((prices[prices.length - 1]! - prices[0]!) / med) * 10_000 : null;
  const newest = rows.map((r) => r.ts).filter(Boolean).sort().pop() ?? null;
  return finding({
    kind: "liquidity.venues", subject, title, value: { venues: rows.length, staleVenues: rows.length - fresh.length, volume24hUsd: vol, topVenueSharePct: vol ? ((rows[0]!.volumeUsd ?? 0) / vol) * 100 : null, priceDispersionBps: dispersionBps, medianPriceUsd: med, rows: rows.slice(0, 25) },
    availability: "AVAILABLE", sources: [{ ...source, sourceTimestamp: newest }],
    method: "CoinGecko tickers (anomalous excluded). Depth = CoinGecko cost_to_move ±2%. Dispersion = (max − min last price among non-stale venues) ÷ median.",
    caveats: ["Venue volumes are self-reported by exchanges and aggregated by CoinGecko.", ...(rows.length - fresh.length ? [`${rows.length - fresh.length} venue(s) flagged stale by CoinGecko are excluded from dispersion.`] : [])],
    metrics: [m("Venues", rows.length, "count"), m("24h volume", vol, "usd"), m("Top venue share", vol ? ((rows[0]!.volumeUsd ?? 0) / vol) * 100 : null, "pct"), m("Price dispersion", dispersionBps, "bps")],
    table: { columns: ["Venue", "Pair", "Last USD", "Volume USD", "Spread %", "+2% depth", "−2% depth", "Stale"], rows: rows.slice(0, 25).map((r) => [r.venue, r.pair, r.lastUsd, r.volumeUsd != null ? Math.round(r.volumeUsd) : null, r.spreadPct, r.depthUp2Usd != null ? Math.round(r.depthUp2Usd) : null, r.depthDown2Usd != null ? Math.round(r.depthDown2Usd) : null, r.stale ? "stale" : ""]) },
  });
}
