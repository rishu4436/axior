import { finding, m, toNum, unavailable, type Finding, type SourceRef } from "../envelope";
import { dedupeNews } from "./news-dedupe";

/** Asset news headlines from CoinGecko `/news` (third-party publishers; AXIOR does not summarise or score them). */
export function newsFeed(subject: string, raw: any, source: SourceRef): Finding {
  const list: any[] = Array.isArray(raw) ? raw : raw?.data ?? [];
  if (!list.length) return unavailable("context.news", subject, "News", "EMPTY", "CoinGecko /news", "No recent news for this asset.", [source]);
  const raw0 = list.slice(0, 30).map((n) => ({ title: String(n.title ?? ""), publisher: String(n.source_name ?? n.author ?? "unknown"), postedAt: n.posted_at ?? null, url: String(n.url ?? ""), type: n.type ?? "news" }));
  // One row per story: syndicated copies (same canonical URL / headline / near-identical headline within 48h) are folded into the earliest.
  const clusters = dedupeNews(raw0);
  const rows = clusters.slice(0, 15).map((c) => ({ ...c.lead, alsoReportedBy: c.alsoReportedBy, clusterSize: c.size }));
  const newest = rows.map((r) => r.postedAt).filter(Boolean).sort().pop() ?? null;
  return finding({
    kind: "context.news", subject, title: "News", value: { items: rows, headlines: raw0.length, stories: clusters.length }, availability: "AVAILABLE", sources: [{ ...source, sourceTimestamp: newest }],
    method: `CoinGecko /news filtered by coin id, newest first, as published by each outlet. ${raw0.length} headlines → ${clusters.length} stories after de-duplication (canonical URL, normalized headline, or ≥ 80% headline-word overlap within 48h); syndicated copies count once.`,
    caveats: ["Headlines are third-party content linked to the publisher; AXIOR does not verify or rate them.", "Not investment advice and not a sentiment score."],
    table: { columns: ["Posted (UTC)", "Publisher", "Headline", "Link"], rows: rows.map((r) => [r.postedAt ? String(r.postedAt).slice(0, 16).replace("T", " ") : null, r.publisher, r.title, r.url]) },
  });
}

/** CoinGecko Insights: short summaries written by CoinGecko, always attributed to CoinGecko. */
export function coingeckoInsights(subject: string, raw: any, source: SourceRef): Finding {
  const list: any[] = Array.isArray(raw) ? raw : raw?.data ?? [];
  if (!list.length) return unavailable("context.insights", subject, "CoinGecko Insights", "EMPTY", "CoinGecko /insights", "No CoinGecko insights for this asset.", [source]);
  const rows = list.slice(0, 10).map((n) => ({ title: String(n.title ?? ""), description: String(n.description ?? ""), postedAt: n.posted_at ?? null, relatedCoinIds: Array.isArray(n.related_coin_ids) ? n.related_coin_ids.map(String).slice(0, 8) : [] }))
    .sort((a, b) => (Date.parse(b.postedAt ?? "") || 0) - (Date.parse(a.postedAt ?? "") || 0));
  return finding({
    kind: "context.insights", subject, title: "CoinGecko Insights", value: { items: rows, attribution: "CoinGecko" }, availability: "AVAILABLE", sources: [{ ...source, sourceTimestamp: rows[0]?.postedAt ?? null }],
    method: "CoinGecko /insights (editorial summaries by CoinGecko), shown verbatim with attribution.",
    caveats: ["Written by CoinGecko, not by AXIOR. Verify material claims at the original source."],
    table: { columns: ["Posted (UTC)", "Insight (by CoinGecko)", "Summary"], rows: rows.map((r) => [r.postedAt ? String(r.postedAt).slice(0, 16).replace("T", " ") : null, r.title, r.description]) },
  });
}

export interface LatestInsight {
  availability: Finding["availability"];
  /** Why there is no insight to show (verbatim from the finding), when availability is not AVAILABLE. */
  reason: string | null;
  item: { title: string; excerpt: string; truncated: boolean; postedAt: string | null; relatedCoinIds: string[] } | null;
  attribution: "CoinGecko";
  source: Finding["sources"][number] | null;
}

/**
 * Newest CoinGecko Insight from an existing `context.insights` finding (no extra request, no generated text).
 * The excerpt is a verbatim prefix of CoinGecko's own description, cut at a word boundary.
 */
export function latestInsight(f: Finding | null | undefined, maxChars = 220): LatestInsight {
  if (!f) return { availability: "NOT_COLLECTED", reason: "Insights were not requested for this asset.", item: null, attribution: "CoinGecko", source: null };
  const items = ((f.value as { items?: { title: string; description: string; postedAt: string | null; relatedCoinIds?: string[] }[] } | null)?.items ?? [])
    .slice().sort((a, b) => (Date.parse(b.postedAt ?? "") || 0) - (Date.parse(a.postedAt ?? "") || 0));
  const top = f.availability === "AVAILABLE" || f.availability === "PARTIAL" || f.availability === "STALE" ? items[0] : undefined;
  if (!top) return { availability: items.length ? f.availability : f.availability === "AVAILABLE" ? "EMPTY" : f.availability, reason: f.summary ?? f.caveats[0] ?? null, item: null, attribution: "CoinGecko", source: f.sources[0] ?? null };
  const d = top.description.trim();
  let excerpt = d, truncated = false;
  if (d.length > maxChars) { const cut = d.slice(0, maxChars); const sp = cut.lastIndexOf(" "); excerpt = (sp > maxChars * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:.-]+$/, ""); truncated = true; }
  return { availability: f.availability, reason: null, item: { title: top.title, excerpt, truncated, postedAt: top.postedAt, relatedCoinIds: top.relatedCoinIds ?? [] }, attribution: "CoinGecko", source: f.sources[0] ?? null };
}

/** Market-wide sentiment history: CoinGecko Fear & Greed index (0–100). */
export function fearGreed(raw: any, source: SourceRef): Finding {
  const pts: [number, number, string][] = (raw?.fear_and_greed ?? []).map((r: any[]) => [Number(r[0]), Number(r[1]), String(r[2] ?? "")]).filter((r: any[]) => Number.isFinite(r[0]) && Number.isFinite(r[1])).sort((a: any[], b: any[]) => a[0] - b[0]);
  if (!pts.length) return unavailable("context.fear_greed", "market", "Fear & Greed", "EMPTY", "CoinGecko fear & greed chart", "No index values returned.", [source]);
  const last = pts[pts.length - 1]!;
  const ago = (d: number) => [...pts].reverse().find((p) => p[0] <= last[0] - d * 86400_000)?.[1] ?? null;
  const avg30 = pts.filter((p) => p[0] > last[0] - 30 * 86400_000).reduce((s, p, _, a) => s + p[1] / a.length, 0);
  return finding({
    kind: "context.fear_greed", subject: "market", title: "Fear & Greed (market sentiment)", value: { latest: last[1], label: last[2], at: new Date(last[0]).toISOString(), weekAgo: ago(7), monthAgo: ago(30), avg30d: avg30, points: pts.length },
    availability: "AVAILABLE", sources: [{ ...source, sourceTimestamp: new Date(last[0]).toISOString() }],
    method: "CoinGecko Fear & Greed index (daily, 0 = extreme fear, 100 = extreme greed) as published; AXIOR adds 7/30-day comparisons only.",
    caveats: ["Market-wide crypto sentiment, not specific to any asset. Not a timing signal."],
    metrics: [m("Index", last[1], "count"), m("Label", last[2], "text"), m("7 days ago", ago(7), "count"), m("30 days ago", ago(30), "count"), m("30d average", avg30, "ratio")],
    series: [{ label: "Fear & Greed", unit: "count", points: pts.map((p) => [p[0], p[1]]) }],
  });
}

/** Market breadth from `/global`. */
export function globalMarket(raw: any, source: SourceRef): Finding {
  const g = raw?.data ?? raw ?? {};
  const mc = toNum(g.total_market_cap?.usd), vol = toNum(g.total_volume?.usd), chg = toNum(g.market_cap_change_percentage_24h_usd);
  const dom = g.market_cap_percentage ?? {};
  return finding({
    kind: "context.global", subject: "market", title: "Crypto market", value: { marketCapUsd: mc, volume24hUsd: vol, marketCapChange24hPct: chg, btcDominancePct: toNum(dom.btc), ethDominancePct: toNum(dom.eth), solDominancePct: toNum(dom.sol), activeCoins: toNum(g.active_cryptocurrencies), updatedAt: g.updated_at ? new Date(g.updated_at * 1000).toISOString() : null },
    availability: mc != null ? "AVAILABLE" : "PARTIAL", sources: [{ ...source, sourceTimestamp: g.updated_at ? new Date(g.updated_at * 1000).toISOString() : null }],
    method: "CoinGecko /global aggregates.", caveats: [],
    metrics: [m("Market cap", mc, "usd"), m("24h change", chg, "pct"), m("24h volume", vol, "usd"), m("BTC dominance", toNum(dom.btc), "pct"), m("ETH dominance", toNum(dom.eth), "pct"), m("SOL dominance", toNum(dom.sol), "pct")],
  });
}

/** Trending searches on CoinGecko (attention, not quality). */
export function trendingAssets(raw: any, source: SourceRef, solanaIds: Set<string>): Finding {
  const coins: any[] = (raw?.coins ?? []).map((c: any) => c.item).filter(Boolean);
  if (!coins.length) return unavailable("context.trending", "market", "Trending on CoinGecko", "EMPTY", "CoinGecko /search/trending", "No trending coins returned.", [source]);
  const rows = coins.slice(0, 15).map((c) => ({ id: String(c.id), symbol: String(c.symbol), name: String(c.name), rank: toNum(c.market_cap_rank), change24hPct: toNum(c.data?.price_change_percentage_24h?.usd), onAxior: solanaIds.has(String(c.id)) }));
  return finding({
    kind: "context.trending", subject: "market", title: "Trending on CoinGecko", value: { coins: rows }, availability: "AVAILABLE", sources: [source],
    method: "CoinGecko trending search list (ranked by user search activity over the last 24 h), in CoinGecko's order.",
    caveats: ["Search popularity measures attention, not quality or safety.", "Most trending coins are not tradable on AXIOR; those that are are marked."],
    table: { columns: ["Coin", "Name", "MC rank", "24h %", "On AXIOR"], rows: rows.map((r) => [r.symbol.toUpperCase(), r.name, r.rank, r.change24hPct, r.onAxior ? "yes" : ""]) },
  });
}

/** Sector rotation: CoinGecko categories ranked by 24h market-cap change (filtered to categories with meaningful size). */
export function sectorRotation(raw: any[], source: SourceRef, minMcapUsd = 1e9): Finding {
  const rows = (Array.isArray(raw) ? raw : []).map((c) => ({ id: String(c.id), name: String(c.name), marketCapUsd: toNum(c.market_cap), change24hPct: toNum(c.market_cap_change_24h), volume24hUsd: toNum(c.volume_24h) })).filter((c) => (c.marketCapUsd ?? 0) >= minMcapUsd && c.change24hPct != null);
  if (rows.length < 4) return unavailable("context.sectors", "market", "Sector rotation (24h)", "EMPTY", "CoinGecko /coins/categories", "Too few categories with data.", [source]);
  const sorted = [...rows].sort((a, b) => b.change24hPct! - a.change24hPct!);
  const med = [...rows].map((r) => r.change24hPct!).sort((a, b) => a - b)[Math.floor(rows.length / 2)]!;
  const pick = [...sorted.slice(0, 8), ...sorted.slice(-8)];
  return finding({
    kind: "context.sectors", subject: "market", title: "Sector rotation (24h)", value: { categories: rows.length, medianChange24hPct: med, leaders: sorted.slice(0, 8), laggards: sorted.slice(-8).reverse() },
    availability: "AVAILABLE", sources: [source],
    method: `CoinGecko categories with market cap ≥ $${(minMcapUsd / 1e9).toFixed(0)}B, ranked by 24h market-cap change; relative = category change − median of all such categories.`,
    caveats: ["Categories overlap (a coin can sit in several) and are dominated by their largest members.", "One day of relative performance is noise-prone; it shows where flows went, not where they will go."],
    metrics: [m("Categories ≥ $1B", rows.length, "count"), m("Median 24h", med, "pct"), m("Leader", `${sorted[0]!.name} ${sorted[0]!.change24hPct!.toFixed(2)}%`, "text"), m("Laggard", `${sorted[sorted.length - 1]!.name} ${sorted[sorted.length - 1]!.change24hPct!.toFixed(2)}%`, "text")],
    table: { columns: ["Category", "24h %", "vs median (pp)", "Market cap", "Volume 24h"], rows: pick.map((r) => [r.name, r.change24hPct, r.change24hPct! - med, r.marketCapUsd != null ? Math.round(r.marketCapUsd) : null, r.volume24hUsd != null ? Math.round(r.volume24hUsd) : null]) },
  });
}

/** Solana on-chain category activity (GeckoTerminal categories). FDV sums are omitted: they include absurd values from dead tokens. */
export function onchainCategories(raw: any, source: SourceRef): Finding {
  const list: any[] = raw?.data ?? [];
  const rows = list.map((c) => c.attributes ?? {}).map((a: any, i: number) => ({ id: list[i].id, name: String(a.name), volume24hUsd: toNum(a.h24_volume_usd), reserveUsd: toNum(a.reserve_in_usd), volChange24hPct: toNum(a.volume_change_percentage?.h24), tx24h: toNum(a.h24_tx_count) })).filter((r) => r.volume24hUsd != null).sort((a, b) => b.volume24hUsd! - a.volume24hUsd!).slice(0, 15);
  if (!rows.length) return unavailable("context.onchain_categories", "market", "On-chain categories", "EMPTY", "GeckoTerminal categories", "No categories returned.", [source]);
  return finding({
    kind: "context.onchain_categories", subject: "market", title: "On-chain categories by DEX volume", value: { rows }, availability: "AVAILABLE", sources: [source],
    method: "GeckoTerminal on-chain categories sorted by 24h DEX volume; volume change as reported.", caveats: ["Across all networks GeckoTerminal tracks; category membership is GeckoTerminal's.", "Reported FDV sums are omitted (they include tokens with meaningless supply)."],
    table: { columns: ["Category", "Volume 24h", "Volume Δ 24h %", "Reserves", "Tx 24h"], rows: rows.map((r) => [r.name, Math.round(r.volume24hUsd!), r.volChange24hPct, r.reserveUsd != null ? Math.round(r.reserveUsd) : null, r.tx24h]) },
  });
}

/** Long-tail discovery: CoinGecko top gainers/losers among coins with real volume (Analyst+), clearly labelled as high-risk discovery. */
export function gainersLosers(raw: any, source: SourceRef, minVolUsd = 1_000_000): Finding {
  const map = (x: any) => ({ id: String(x.id), symbol: String(x.symbol), name: String(x.name), rank: toNum(x.market_cap_rank), priceUsd: toNum(x.usd), volume24hUsd: toNum(x.usd_24h_vol), change24hPct: toNum(x.usd_24h_change) });
  const g = (raw?.top_gainers ?? []).map(map).filter((x: any) => (x.volume24hUsd ?? 0) >= minVolUsd).slice(0, 10);
  const l = (raw?.top_losers ?? []).map(map).filter((x: any) => (x.volume24hUsd ?? 0) >= minVolUsd).slice(0, 10);
  if (!g.length && !l.length) return unavailable("context.movers", "market", "Biggest movers", "EMPTY", "CoinGecko top gainers/losers", "No movers above the volume floor.", [source]);
  return finding({
    kind: "context.movers", subject: "market", title: "Biggest movers (24h)", value: { gainers: g, losers: l, minVolumeUsd: minVolUsd }, availability: "AVAILABLE", sources: [source],
    method: `CoinGecko top gainers/losers (top 1000 by market cap), keeping coins with ≥ $${(minVolUsd / 1e6).toFixed(0)}M 24h volume.`,
    caveats: ["Large one-day moves often reverse; many of these coins are illiquid and not on Solana.", "Discovery list, not a recommendation."],
    table: { columns: ["", "Coin", "Name", "24h %", "Volume 24h", "MC rank"], rows: [...g.map((x: any) => ["▲", x.symbol.toUpperCase(), x.name, x.change24hPct, Math.round(x.volume24hUsd ?? 0), x.rank]), ...l.map((x: any) => ["▼", x.symbol.toUpperCase(), x.name, x.change24hPct, Math.round(x.volume24hUsd ?? 0), x.rank])] },
  });
}
