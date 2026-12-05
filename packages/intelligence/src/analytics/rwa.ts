import { finding, m, toNum, unavailable, type Finding, type SourceRef } from "../envelope";

/**
 * RWA venue intelligence from `/rwas/{id}/tickers`: every tokenized product on every venue for one underlying (e.g. NVDAx, NVDAB, NVDAon).
 * These are token prices on venues, never a substitute for the underlying equity price.
 */
export function rwaVenues(subject: string, raw: any, source: SourceRef, focusCoinId?: string | null): Finding {
  const t: any[] = Array.isArray(raw?.tickers) ? raw.tickers : [];
  const rows = t.filter((x) => !x.is_anomaly).map((x) => ({ product: String(x.coin_id ?? x.base), venue: String(x.market?.name ?? "?"), pair: `${x.base}/${x.target}`, lastUsd: toNum(x.converted_last?.usd), volumeUsd: toNum(x.converted_volume?.usd), spreadPct: toNum(x.bid_ask_spread_percentage), depthUp2Usd: toNum(x.cost_to_move_up_usd), depthDown2Usd: toNum(x.cost_to_move_down_usd), stale: x.is_stale === true, ts: x.last_traded_at ?? null }));
  if (!rows.length) return unavailable("rwa.venues", subject, "Tokenized venues", "EMPTY", "CoinGecko /rwas/{id}/tickers", "No tickers for this RWA.", [source]);
  const byProduct = new Map<string, { volumeUsd: number; venues: number; prices: number[] }>();
  for (const r of rows) { const p = byProduct.get(r.product) ?? { volumeUsd: 0, venues: 0, prices: [] }; p.volumeUsd += r.volumeUsd ?? 0; p.venues++; if (!r.stale && r.lastUsd != null) p.prices.push(r.lastUsd); byProduct.set(r.product, p); }
  const total = [...byProduct.values()].reduce((s, p) => s + p.volumeUsd, 0);
  const products = [...byProduct.entries()].map(([id, p]) => { const s = [...p.prices].sort((a, b) => a - b); return { id, venues: p.venues, volumeUsd: p.volumeUsd, sharePct: total ? (p.volumeUsd / total) * 100 : null, medianUsd: s.length ? s[Math.floor(s.length / 2)]! : null }; }).sort((a, b) => b.volumeUsd - a.volumeUsd);
  const meds = products.map((p) => p.medianUsd).filter((x): x is number => x != null);
  const focus = focusCoinId ? products.find((p) => p.id === focusCoinId) ?? null : null;
  const crossProductBps = meds.length > 1 ? ((Math.max(...meds) - Math.min(...meds)) / meds.sort((a, b) => a - b)[Math.floor(meds.length / 2)]!) * 10_000 : null;
  const newest = rows.map((r) => r.ts).filter(Boolean).sort().pop() ?? null;
  return finding({
    kind: "rwa.venues", subject, title: "Tokenized venues for this underlying", value: { name: raw?.name ?? null, products, focus, crossProductDispersionBps: crossProductBps, venues: rows.length, volume24hUsd: total, rows: rows.slice(0, 40) },
    availability: "AVAILABLE", sources: [{ ...source, sourceTimestamp: newest }],
    method: "CoinGecko RWA tickers grouped by tokenized product (coin_id). Share = product 24h volume ÷ all products. Cross-product dispersion = (max − min product median) ÷ median.",
    caveats: ["Tokenized products differ in share-per-token ratios, dividends and redemption terms; price gaps between products are not arbitrage by themselves.", "Venue prices are token prices, not the underlying equity price. The reference comparison uses Pyth (where entitled)."],
    metrics: [m("Products", products.length, "count"), m("Venues", rows.length, "count"), m("24h volume", total, "usd"), m(focusCoinId ? "This token's share" : "Top product share", focus?.sharePct ?? products[0]?.sharePct ?? null, "pct"), m("Cross-product dispersion", crossProductBps, "bps")],
    table: { columns: ["Product", "Venue", "Pair", "Last USD", "Volume USD", "Spread %", "+2% depth", "−2% depth"], rows: rows.sort((a, b) => (b.volumeUsd ?? 0) - (a.volumeUsd ?? 0)).slice(0, 40).map((r) => [r.product, r.venue, r.pair, r.lastUsd, r.volumeUsd != null ? Math.round(r.volumeUsd) : null, r.spreadPct, r.depthUp2Usd != null ? Math.round(r.depthUp2Usd) : null, r.depthDown2Usd != null ? Math.round(r.depthDown2Usd) : null]) },
  });
}
