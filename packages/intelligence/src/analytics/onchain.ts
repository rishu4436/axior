import { finding, m, toNum, unavailable, type Finding, type SourceRef } from "../envelope";

export interface Trade { t: number; wallet: string; side: "buy" | "sell"; usd: number; tx: string; pool: string; dex: string; anomalous: boolean }

/** Normalise GeckoTerminal trades for `token` (kind is relative to the queried token: buy = token acquired). */
export function parseTrades(raw: any): Trade[] {
  const list: any[] = Array.isArray(raw?.data) ? raw.data : [];
  return list.map((x) => x?.attributes ?? {}).map((a) => ({
    t: Date.parse(a.block_timestamp), wallet: String(a.tx_from_address ?? ""), side: a.kind === "sell" ? "sell" : "buy", usd: toNum(a.volume_in_usd) ?? 0,
    tx: String(a.tx_hash ?? ""), pool: String(a.pool_address ?? ""), dex: String(a.pool_dex ?? ""), anomalous: a.is_anomalous === true,
  } as Trade)).filter((t) => Number.isFinite(t.t) && t.wallet);
}

const pctile = (xs: number[], p: number) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]!; };

/**
 * Buy/sell flow, large trades and wallet activity over the window CoinGecko returned (latest ≤ 300 trades, last 24 h).
 * Anomalous trades (CoinGecko flag) are excluded from totals and listed separately.
 */
export function tradeFlow(subject: string, trades: Trade[], source: SourceRef, opts: { largeMinUsd?: number } = {}): Finding[] {
  if (!trades.length) return [unavailable("onchain.flow", subject, "Recent on-chain flow", "EMPTY", "GeckoTerminal token trades", "No trades returned for this token in the provider window.", [source])];
  const clean = trades.filter((t) => !t.anomalous);
  const buys = clean.filter((t) => t.side === "buy"), sells = clean.filter((t) => t.side === "sell");
  const buyUsd = buys.reduce((s, t) => s + t.usd, 0), sellUsd = sells.reduce((s, t) => s + t.usd, 0);
  const from = Math.min(...clean.map((t) => t.t)), to = Math.max(...clean.map((t) => t.t));
  const wallets = new Set(clean.map((t) => t.wallet));
  const p95 = pctile(clean.map((t) => t.usd), 0.95) ?? 0;
  const largeMin = Math.max(opts.largeMinUsd ?? 10_000, p95);
  const large = clean.filter((t) => t.usd >= largeMin).sort((a, b) => b.usd - a.usd).slice(0, 15);
  const byWallet = new Map<string, { buy: number; sell: number; n: number }>();
  for (const t of clean) { const w = byWallet.get(t.wallet) ?? { buy: 0, sell: 0, n: 0 }; w[t.side] += t.usd; w.n++; byWallet.set(t.wallet, w); }
  const ranked = [...byWallet.entries()].map(([w, v]) => ({ wallet: w, net: v.buy - v.sell, gross: v.buy + v.sell, n: v.n })).sort((a, b) => Math.abs(b.net) - Math.abs(a.net)).slice(0, 10);
  const window = { from: new Date(from).toISOString(), to: new Date(to).toISOString(), trades: clean.length, minutes: Math.round((to - from) / 60000) };
  const s = { ...source, sourceTimestamp: window.to };
  const imbalance = buyUsd + sellUsd > 0 ? (buyUsd - sellUsd) / (buyUsd + sellUsd) : null;
  return [
    finding({
      kind: "onchain.flow", subject, title: "Recent on-chain flow", value: { ...window, buyCount: buys.length, sellCount: sells.length, buyUsd, sellUsd, netUsd: buyUsd - sellUsd, imbalance, uniqueWallets: wallets.size, excludedAnomalous: trades.length - clean.length },
      availability: "AVAILABLE", sources: [s],
      method: "Sum of GeckoTerminal trade volume_in_usd by side over the returned window. Imbalance = (buy − sell) ÷ (buy + sell). Trades CoinGecko flags as anomalous are excluded.",
      caveats: [`Window covers only the latest ${clean.length} trades (${window.minutes} min); it is a snapshot of recent flow, not a trend.`, "Wallets are transaction signers; aggregators and bots sign for many users."],
      metrics: [m("Buys", buys.length, "count"), m("Sells", sells.length, "count"), m("Buy volume", buyUsd, "usd"), m("Sell volume", sellUsd, "usd"), m("Imbalance", imbalance, "ratio"), m("Unique wallets", wallets.size, "count"), m("Window", window.minutes, "text", "minutes")],
    }),
    finding({
      kind: "onchain.large_trades", subject, title: "Large trades", value: { thresholdUsd: largeMin, count: large.length, trades: large }, availability: large.length ? "AVAILABLE" : "EMPTY", sources: [s],
      method: `Trades ≥ max($${(opts.largeMinUsd ?? 10_000).toLocaleString("en-US")}, 95th percentile of the window) = $${Math.round(largeMin).toLocaleString("en-US")}.`, caveats: ["Same recent window as the flow panel."],
      table: { columns: ["Time (UTC)", "Side", "USD", "Wallet", "DEX", "Tx"], rows: large.map((t) => [new Date(t.t).toISOString().slice(11, 19), t.side, Math.round(t.usd), t.wallet, t.dex, t.tx]) },
    }),
    finding({
      kind: "onchain.recent_flow_wallets", subject, title: "Most active wallets in the recent window", value: { window, wallets: ranked }, availability: "AVAILABLE", sources: [s],
      method: "Self-computed from the same recent trades: net USD (buys − sells) per signer, ranked by |net|.",
      caveats: ["Recent-flow ranking only. This is NOT a historical top-trader or profitability ranking.", "Unlabelled wallets are unknown entities, not necessarily individuals."],
      table: { columns: ["Wallet", "Net USD", "Gross USD", "Trades"], rows: ranked.map((r) => [r.wallet, Math.round(r.net), Math.round(r.gross), r.n]) },
    }),
  ];
}

/** Pool-level 24h transaction counts (buys/sells/buyers/sellers) summed across the token's top pools. */
export function poolActivity(subject: string, pools: any[], source: SourceRef): Finding {
  const tx = pools.map((p) => p?.attributes?.transactions?.h24).filter(Boolean);
  if (!tx.length) return unavailable("onchain.pool_activity", subject, "24h pool activity", "EMPTY", "GeckoTerminal token pools", "No pool transaction stats returned.", [source]);
  const sum = (k: string) => tx.reduce((s: number, t: any) => s + (toNum(t[k]) ?? 0), 0);
  const v = { pools: tx.length, buys: sum("buys"), sells: sum("sells"), buyers: sum("buyers"), sellers: sum("sellers") };
  const ratio = v.sells ? v.buys / v.sells : null;
  return finding({
    kind: "onchain.pool_activity", subject, title: "24h pool activity", value: { ...v, buySellCountRatio: ratio }, availability: "AVAILABLE", sources: [source],
    method: "Sum of GeckoTerminal h24 transaction stats over the token's top pools (buyers/sellers are per-pool unique counts, so a wallet active in two pools counts twice).",
    caveats: ["Counts, not volume; one large sell can outweigh many small buys."],
    metrics: [m("Buys 24h", v.buys, "count"), m("Sells 24h", v.sells, "count"), m("Buyers", v.buyers, "count"), m("Sellers", v.sellers, "count"), m("Buy/sell count", ratio, "x"), m("Pools", v.pools, "count")],
  });
}
