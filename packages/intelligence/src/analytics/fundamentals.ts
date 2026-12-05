import { completeness, finding, m, toNum, type Finding, type SourceRef } from "../envelope";

/** Market fundamentals from CoinGecko `/coins/{id}` (market_data). Descriptive ratios only. */
export function fundamentals(subject: string, coin: any, source: SourceRef): Finding {
  const md = coin?.market_data ?? {};
  const price = toNum(md.current_price?.usd), mcap = toNum(md.market_cap?.usd), fdv = toNum(md.fully_diluted_valuation?.usd);
  const vol = toNum(md.total_volume?.usd), circ = toNum(md.circulating_supply), total = toNum(md.total_supply), max = toNum(md.max_supply);
  const ath = toNum(md.ath?.usd), rank = toNum(coin?.market_cap_rank);
  const genesis = typeof coin?.genesis_date === "string" ? coin.genesis_date : null;
  const value = {
    priceUsd: price, marketCapUsd: mcap, fdvUsd: fdv, volume24hUsd: vol, circulatingSupply: circ, totalSupply: total, maxSupply: max, rank,
    fdvToMcap: fdv && mcap ? fdv / mcap : null,
    circulatingPctOfMax: circ != null && (max ?? total) ? (circ / (max ?? total)!) * 100 : null,
    turnover24h: vol != null && mcap ? vol / mcap : null,
    athUsd: ath, drawdownFromAthPct: price != null && ath ? (price / ath - 1) * 100 : null,
    change7dPct: toNum(md.price_change_percentage_7d), change30dPct: toNum(md.price_change_percentage_30d), change1yPct: toNum(md.price_change_percentage_1y),
    categories: Array.isArray(coin?.categories) ? (coin.categories as string[]).filter(Boolean).slice(0, 8) : [],
    genesisDate: genesis,
  };
  const c = completeness({ price, mcap, vol, circ });
  return finding({
    kind: "fundamentals.snapshot", subject, title: "Market fundamentals", value, availability: c.availability, sources: [{ ...source, sourceTimestamp: md.last_updated ?? null }],
    method: "CoinGecko /coins/{id} market_data. FDV/MC = fully diluted valuation ÷ market cap; turnover = 24h volume ÷ market cap; circulating % uses max supply, else total supply.",
    caveats: [...(c.missing.length ? [`Missing from CoinGecko: ${c.missing.join(", ")}`] : []), ...(max == null ? ["No max supply reported (uncapped or unknown)."] : [])],
    metrics: [m("Price", price, "price"), m("Market cap", mcap, "usd"), m("FDV", fdv, "usd"), m("FDV / MC", value.fdvToMcap, "x"), m("24h volume", vol, "usd"), m("Turnover 24h", value.turnover24h, "ratio"), m("Circulating", circ, "count"), m("Circulating % of max", value.circulatingPctOfMax, "pct"), m("From ATH", value.drawdownFromAthPct, "pct"), m("30d", value.change30dPct, "pct"), m("Rank", rank, "count")],
  });
}

/** CoinGecko `/coins/{id}/supply_breakdown` (Analyst+): total / circulating / outstanding / non-circulating, plus listed non-circulating wallets. */
export function supplyBreakdown(subject: string, data: any, source: SourceRef): Finding {
  const sd = data?.supply_data ?? data ?? {};
  const fields: [string, string][] = [["total_supply", "Total"], ["circulating_supply", "Circulating"], ["outstanding_supply", "Outstanding"], ["non_circulating_supply", "Non-circulating"]];
  const vals = Object.fromEntries(fields.map(([k]) => [k, toNum(sd[k])]));
  const wallets: any[] = Array.isArray(data?.non_circulating_wallets) ? data.non_circulating_wallets : [];
  const have = Object.values(vals).filter((v) => v != null).length;
  const circ = vals.circulating_supply, total = vals.total_supply;
  return finding({
    kind: "fundamentals.supply", subject, title: "Supply breakdown", value: { ...vals, circulatingPctOfTotal: circ != null && total ? (circ / total) * 100 : null, nonCirculatingWallets: wallets.length, lastUpdated: sd.last_updated ?? null },
    availability: have === 0 ? "EMPTY" : have < fields.length ? "PARTIAL" : "AVAILABLE", sources: [{ ...source, sourceTimestamp: sd.last_updated ?? null }],
    method: "CoinGecko /coins/{id}/supply_breakdown as reported (no AXIOR adjustment). Circulating % = circulating ÷ total.",
    caveats: [...fields.filter(([k]) => vals[k] == null).map(([, l]) => `${l} supply not reported.`), ...(wallets.length ? [] : ["CoinGecko lists no non-circulating wallets for this coin."]), "Supply history charts are Enterprise-only; AXIOR collects daily supply snapshots when storage is configured."],
    metrics: fields.map(([k, l]) => m(l, vals[k], "count")).concat([m("Circulating % of total", circ != null && total ? (circ / total) * 100 : null, "pct"), m("Non-circulating wallets", wallets.length, "count")]),
    table: wallets.length ? { columns: ["Wallet", "Label", "Balance"], rows: wallets.slice(0, 20).map((w) => [String(w.address ?? w.wallet ?? ""), w.label ?? w.name ?? "unknown", toNum(w.balance ?? w.amount)]) } : undefined,
  });
}

/** Stablecoin peg health from price, 24h range and venue liquidity (no speculative indicators). */
export function stablecoinPeg(subject: string, coin: any, source: SourceRef, peg = 1): Finding {
  const md = coin?.market_data ?? {};
  const p = toNum(md.current_price?.usd), hi = toNum(md.high_24h?.usd), lo = toNum(md.low_24h?.usd);
  const dev = p != null ? ((p - peg) / peg) * 10_000 : null;
  const worst = hi != null && lo != null ? Math.max(Math.abs(hi - peg), Math.abs(lo - peg)) / peg * 10_000 : null;
  const state = dev == null ? null : Math.abs(dev) <= 20 ? "ON_PEG" : Math.abs(dev) <= 100 ? "MINOR_DEVIATION" : "DEPEG";
  const c = completeness({ p, hi, lo });
  return finding({
    kind: "stablecoin.peg", subject, title: "Peg deviation", value: { priceUsd: p, deviationBps: dev, worst24hBps: worst, high24h: hi, low24h: lo, state }, availability: c.availability,
    sources: [{ ...source, sourceTimestamp: md.last_updated ?? null }],
    method: `Deviation = (price − ${peg}) ÷ ${peg} in bps from the CoinGecko aggregate USD price; worst 24h = max |high/low − peg|. Bands: ≤ 20 bps on peg, ≤ 100 bps minor, > 100 bps depeg (AXIOR display bands, not an issuer statement).`,
    caveats: ["Aggregate price across venues; a single venue can deviate further. Backing and reserves are not reported by CoinGecko: see the issuer's attestations.", ...(c.missing.length ? [`Missing: ${c.missing.join(", ")}`] : [])],
    metrics: [m("Price", p, "price"), m("Deviation", dev, "bps"), m("Worst 24h", worst, "bps"), m("State", state, "text")],
    summary: state ? `${state.replace(/_/g, " ").toLowerCase()} (${dev!.toFixed(1)} bps)` : undefined,
  });
}
