import { finding, m, toNum, unavailable, type Finding, type SourceRef } from "../envelope";

/**
 * Phase 4: portfolio and pre-trade intelligence. Pure, deterministic functions over read-only inputs.
 * Nothing here signs, sends or simulates a transaction, and none of it is a required step before a trade.
 */

export type HoldingCategory = "crypto" | "stablecoin" | "tokenized_equity" | "unverified";
export interface ValuedHolding {
  mint: string;
  assetId: string | null;
  symbol: string | null;
  category: HoldingCategory;
  issuerId: string | null;
  issuerName: string | null;
  amount: number;
  /** null = no verified price; the holding is listed but excluded from weights (never valued at zero). */
  priceUsd: number | null;
}

const pct = (x: number, t: number) => (t > 0 ? (x / t) * 100 : null);

/** Token accounts of one mint share a registry identity and a single price.
 * Native SOL is already mapped to the wrapped SOL mint by the RPC adapter. */
function byMint(accounts: ValuedHolding[]): ValuedHolding[] {
  const grouped = new Map<string, ValuedHolding>();
  for (const h of accounts) {
    if (!(h.amount > 0) || !Number.isFinite(h.amount)) continue;
    const asset = grouped.get(h.mint);
    if (!asset) grouped.set(h.mint, { ...h });
    else {
      asset.amount += h.amount;
      // Never extend a verified valuation to an inconsistent or unpriced input.
      if (asset.priceUsd !== h.priceUsd || asset.category !== h.category) asset.priceUsd = null;
    }
  }
  return [...grouped.values()];
}

/** Wallet composition: valued weights, concentration (HHI, top-1, top-3), category and RWA issuer exposure. */
export function walletComposition(subject: string, accounts: ValuedHolding[], sources: SourceRef[]): Finding {
  const holdings = byMint(accounts);
  if (!holdings.length) return unavailable("portfolio.composition", subject, "Wallet composition", "EMPTY", "Solana RPC balances", "The wallet holds no SOL or SPL / Token-2022 balances.", sources);
  const valued = holdings.filter((h) => h.priceUsd != null && h.category !== "unverified").map((h) => ({ ...h, usd: h.amount * h.priceUsd! })).sort((a, b) => b.usd - a.usd);
  const unpriced = holdings.filter((h) => h.priceUsd == null || h.category === "unverified");
  const total = valued.reduce((s, h) => s + h.usd, 0);
  if (!(total > 0)) return unavailable("portfolio.composition", subject, "Wallet composition", "PARTIAL", "Solana RPC balances × CoinGecko prices", `None of the ${holdings.length} holding(s) has a verified registry price, so no weights are computed.`, sources);
  const w = valued.map((h) => h.usd / total);
  const hhi = w.reduce((s, x) => s + x * x, 0) * 10_000;
  const byCat: Record<string, number> = {};
  for (const h of valued) byCat[h.category] = (byCat[h.category] ?? 0) + h.usd;
  const byIssuer: Record<string, number> = {};
  for (const h of valued) if (h.category === "tokenized_equity") byIssuer[h.issuerName ?? h.issuerId ?? "unknown issuer"] = (byIssuer[h.issuerName ?? h.issuerId ?? "unknown issuer"] ?? 0) + h.usd;
  const value = {
    totalUsd: total, valuedHoldings: valued.length, unpricedHoldings: unpriced.length, hhi, top1Pct: w[0]! * 100, top3Pct: w.slice(0, 3).reduce((s, x) => s + x, 0) * 100,
    categoryPct: Object.fromEntries(Object.entries(byCat).map(([k, v]) => [k, pct(v, total)])), issuerPct: Object.fromEntries(Object.entries(byIssuer).map(([k, v]) => [k, pct(v, total)])),
  };
  const band = hhi >= 5000 ? "highly concentrated" : hhi >= 2500 ? "concentrated" : hhi >= 1500 ? "moderately concentrated" : "diversified";
  return finding({
    kind: "portfolio.composition", subject, title: "Wallet composition", value, availability: unpriced.length ? "PARTIAL" : "AVAILABLE", sources,
    method: "Solana RPC balances are grouped by mint, including native and wrapped SOL together. Verified assets use CoinGecko USD prices. HHI = Σ(weight²) × 10,000 across priced assets. Below 1,500 is diversified, 1,500–2,500 moderate, 2,500–5,000 concentrated, and 5,000 or higher highly concentrated.",
    caveats: [
      ...(unpriced.length ? [`${unpriced.length} holding(s) are unverified or unpriced. They are listed but not valued, so weights cover verified holdings only.`] : []),
      "Wallet balances only. Positions held in lending, perps or LP programs are not included.",
    ],
    summary: `${valued.length} valued holding(s), HHI ${Math.round(hhi)} (${band}). Largest position ${(w[0]! * 100).toFixed(1)}%.`,
    metrics: [m("Valued total", total, "usd"), m("HHI", Math.round(hhi), "count", band), m("Largest position", value.top1Pct, "pct"), m("Top 3", value.top3Pct, "pct"),
      m("Stablecoins", value.categoryPct.stablecoin ?? 0, "pct"), m("Tokenized equity", value.categoryPct.tokenized_equity ?? 0, "pct"), m("Unpriced holdings", unpriced.length, "count")],
    table: {
      columns: ["Asset", "Category", "Issuer", "Amount", "Price USD", "Value USD", "Weight %"],
      rows: [
        ...valued.map((h) => [h.symbol ?? h.mint, h.category, h.issuerName ?? null, h.amount, h.priceUsd, Math.round(h.usd * 100) / 100, Math.round((h.usd / total) * 10_000) / 100] as (string | number | null)[]),
        ...unpriced.map((h) => [h.symbol ?? h.mint, h.category, h.issuerName ?? null, h.amount, null, null, null] as (string | number | null)[]),
      ],
      note: "Unverified or unpriced tokens appear with blank value. They are never valued at zero.",
    },
  });
}

/** Trading performance as computed by CoinGecko (`/onchain/wallets/{address}/pnl`). Shown as CoinGecko's figure, never merged with AXIOR ledgers. */
export function walletPerformance(subject: string, raw: any, source: SourceRef): Finding {
  const a = raw?.data?.attributes ?? null;
  const stats: any[] = Array.isArray(a?.token_stats) ? a.token_stats : [];
  const tokens = toNum(a?.total_tokens) ?? stats.length;
  if (!a || !tokens) return unavailable("portfolio.performance", subject, "Trading performance (CoinGecko)", "EMPTY", "CoinGecko wallet PnL", "CoinGecko has no indexed DEX trades for this wallet, so there is no P&L to report. That is not the same as zero P&L.", [source]);
  const realized = toNum(a.total_realized_pnl_usd), unrealized = toNum(a.total_unrealized_pnl_usd);
  const rows = stats.map((t) => ({ symbol: String(t.symbol ?? t.address), realized: toNum(t.realized_pnl_usd), unrealized: toNum(t.unrealized_pnl_usd), buyUsd: toNum(t.total_buy_usd), sellUsd: toNum(t.total_sell_usd), buys: toNum(t.total_buy_count), sells: toNum(t.total_sell_count) }))
    .sort((x, y) => Math.abs(y.realized ?? 0) - Math.abs(x.realized ?? 0));
  const winners = rows.filter((r) => (r.realized ?? 0) > 0).length, losers = rows.filter((r) => (r.realized ?? 0) < 0).length;
  const nullUnreal = rows.filter((r) => r.unrealized == null).length;
  return finding({
    kind: "portfolio.performance", subject, title: "Trading performance (CoinGecko)", value: { realizedUsd: realized, unrealizedUsd: unrealized, tokens, tokensInPage: rows.length, winners, losers },
    availability: realized == null ? "PARTIAL" : "AVAILABLE", sources: [source],
    method: "CoinGecko-computed realized and unrealized P&L over DEX trades it has indexed for this wallet (Solana). Win/loss counts are tokens with positive or negative realized P&L in the returned page.",
    caveats: ["Computed by CoinGecko from indexed DEX trades only: CEX activity, transfers and non-indexed programs are not included.", ...(nullUnreal ? [`Unrealized P&L is not reported for ${nullUnreal} token(s).`] : []), ...(rows.length < tokens ? [`Table shows ${rows.length} of ${tokens} tokens.`] : [])],
    metrics: [m("Realized P&L", realized, "usd"), m("Unrealized P&L", unrealized, "usd"), m("Tokens traded", tokens, "count"), m("Tokens with realized gain", winners, "count"), m("Tokens with realized loss", losers, "count")],
    table: { columns: ["Token", "Realized USD", "Unrealized USD", "Bought USD", "Sold USD", "Buys", "Sells"], rows: rows.slice(0, 25).map((r) => [r.symbol, r.realized != null ? Math.round(r.realized) : null, r.unrealized != null ? Math.round(r.unrealized) : null, r.buyUsd != null ? Math.round(r.buyUsd) : null, r.sellUsd != null ? Math.round(r.sellUsd) : null, r.buys, r.sells]) },
  });
}

/** Recent DEX trade history of a wallet (`/onchain/networks/solana/wallets/{address}/trades`, default 7-day window). */
export function walletActivity(subject: string, raw: any, source: SourceRef, symbolOf: (mint: string) => string | null = () => null): Finding {
  const t: any[] = Array.isArray(raw?.data) ? raw.data : [];
  if (!t.length) return unavailable("portfolio.activity", subject, "Recent DEX trades", "EMPTY", "CoinGecko wallet trades", "No DEX trades indexed for this wallet in the last 7 days.", [source]);
  const rows = t.map((x) => x.attributes ?? {}).map((a) => ({ at: String(a.block_timestamp ?? ""), kind: String(a.kind ?? ""), from: String(a.from_token_address ?? ""), to: String(a.to_token_address ?? ""), usd: toNum(a.volume_in_usd), dex: a.pool_dex ?? null, tx: String(a.tx_hash ?? ""), anomalous: !!a.is_anomalous }));
  const clean = rows.filter((r) => !r.anomalous);
  const vol = clean.reduce((s, r) => s + (r.usd ?? 0), 0);
  const buys = clean.filter((r) => r.kind === "buy").length, sells = clean.filter((r) => r.kind === "sell").length;
  const newest = rows.map((r) => r.at).filter(Boolean).sort().pop() ?? null;
  return finding({
    kind: "portfolio.activity", subject, title: "Recent DEX trades", value: { trades: rows.length, anomalous: rows.length - clean.length, volumeUsd: vol, buys, sells, newest },
    availability: "AVAILABLE", sources: [{ ...source, sourceTimestamp: newest }],
    method: "CoinGecko wallet trades (latest page, up to 50, default 7-day window). Trades CoinGecko flags as anomalous are excluded from volume and counts.",
    caveats: ["Only the most recent page is shown. Older trades need cursor pagination, which is not loaded here.", "Trade direction is relative to the pool's base token as reported by CoinGecko."],
    metrics: [m("Trades (page)", rows.length, "count"), m("Volume", vol, "usd"), m("Buys", buys, "count"), m("Sells", sells, "count")],
    table: { columns: ["Time", "Kind", "From", "To", "USD", "DEX", "Tx"], rows: rows.slice(0, 25).map((r) => [r.at, r.kind, symbolOf(r.from) ?? r.from, symbolOf(r.to) ?? r.to, r.usd != null ? Math.round(r.usd * 100) / 100 : null, r.dex, r.tx]) },
  });
}

/** Token transfers in/out of a wallet (`/onchain/networks/solana/wallets/{address}/transfers`). Transfers are not buys or sells. */
export function walletTransfers(subject: string, raw: any, source: SourceRef, wallet: string): Finding {
  const t: any[] = Array.isArray(raw?.data) ? raw.data : [];
  if (!t.length) return unavailable("portfolio.transfers", subject, "Token transfers", "EMPTY", "CoinGecko wallet transfers", "No token transfers indexed for this wallet in the provider's window.", [source]);
  const rows = t.map((x) => x.attributes ?? {}).map((a) => {
    const from = String(a.from_address ?? ""), to = String(a.to_address ?? "");
    const dir = a.direction ? String(a.direction).toLowerCase() : to === wallet ? "in" : from === wallet ? "out" : "unknown";
    return { at: String(a.block_timestamp ?? ""), dir, symbol: a.symbol ? String(a.symbol) : null, token: String(a.token_address ?? ""), amount: toNum(a.amount), counterparty: dir === "in" ? from : dir === "out" ? to : null, tx: String(a.tx_hash ?? "") };
  });
  const ins = rows.filter((r) => r.dir === "in").length, outs = rows.filter((r) => r.dir === "out").length;
  const newest = rows.map((r) => r.at).filter(Boolean).sort().pop() ?? null;
  return finding({
    kind: "portfolio.transfers", subject, title: "Token transfers", value: { transfers: rows.length, in: ins, out: outs, unknown: rows.length - ins - outs, newest },
    availability: "AVAILABLE", sources: [{ ...source, sourceTimestamp: newest }],
    method: "CoinGecko wallet transfers (latest page, up to 50). Direction from the provider, else from/to vs this address. Transfers are listed separately from DEX trades and are never counted as buys, sells or P&L.",
    caveats: ["Only the most recent page is shown.", "Native SOL transfer coverage depends on the provider and may be incomplete.", "Counterparty addresses are shown as-is; no identity is inferred."],
    metrics: [m("Transfers (page)", rows.length, "count"), m("In", ins, "count"), m("Out", outs, "count")],
    table: { columns: ["Time", "Direction", "Token", "Amount", "Counterparty", "Tx"], rows: rows.slice(0, 25).map((r) => [r.at, r.dir, r.symbol ?? r.token, r.amount, r.counterparty, r.tx]) },
  });
}

export interface PreTradeInput {
  subject: string;
  symbol: string;
  category: "crypto" | "stablecoin" | "tokenized_equity";
  side: "buy" | "sell";
  /** Token mint, used to read this token's price from each pool (it can be the base or the quote token). */
  mint?: string;
  sizeUsd: number;
  /** GeckoTerminal `/tokens/{mint}/pools` payload, or null when unavailable. */
  pools: any | null;
  /** CoinGecko reference price (USD) and its timestamp. */
  refPriceUsd: number | null;
  refAt: string | null;
  /** Optional executable quote price the user is looking at (USD per token), e.g. from the Jupiter quote in the order panel. */
  quotePriceUsd?: number | null;
  top10Pct?: number | null;
  authorities?: { mint: string | null; freeze: string | null } | null;
  usSessionOpen?: boolean | null;
  sources: SourceRef[];
  nowMs?: number;
}
/** This token's USD price in a GeckoTerminal pool: base or quote side by mint. Unknown side = null (never guessed). */
function tokenPrice(pool: any, a: any, mint?: string): number | null {
  if (!mint) return null;
  const id = `solana_${mint}`;
  if (pool?.relationships?.base_token?.data?.id === id) return toNum(a.base_token_price_usd);
  if (pool?.relationships?.quote_token?.data?.id === id) return toNum(a.quote_token_price_usd);
  return null;
}
export interface PreTradeFlag { level: "info" | "caution"; code: string; text: string }

/**
 * Pre-trade liquidity and risk assessment for one order size. Advisory only, and never a gate: it does not block, sign or route anything.
 * Impact is a constant-product approximation on the largest pool (Δp ≈ size ÷ (reserve/2 + size)), labelled as such.
 */
export function preTradeAssessment(i: PreTradeInput): Finding {
  const pools: any[] = Array.isArray(i.pools?.data) ? i.pools.data : [];
  const rows = pools.map((p) => p.attributes ?? {}).map((a, k) => ({ name: String(a.name ?? ""), dex: pools[k]?.relationships?.dex?.data?.id ?? null, reserveUsd: toNum(a.reserve_in_usd), vol24: toNum(a.volume_usd?.h24), price: tokenPrice(pools[k], a, i.mint) }))
    .filter((r) => r.reserveUsd != null && r.reserveUsd > 0).sort((a, b) => b.reserveUsd! - a.reserveUsd!);
  const total = rows.reduce((s, r) => s + r.reserveUsd!, 0);
  const vol = rows.reduce((s, r) => s + (r.vol24 ?? 0), 0);
  const top = rows[0] ?? null;
  const sizeOfTotalPct = total ? (i.sizeUsd / total) * 100 : null;
  const sizeOfVolPct = vol ? (i.sizeUsd / vol) * 100 : null;
  const cpImpactPct = top ? (i.sizeUsd / (top.reserveUsd! / 2 + i.sizeUsd)) * 100 : null;
  const quoteVsRefBps = i.quotePriceUsd != null && i.refPriceUsd ? ((i.quotePriceUsd / i.refPriceUsd - 1) * 10_000) * (i.side === "buy" ? 1 : -1) : null;
  const poolVsRefBps = top?.price != null && i.refPriceUsd ? (top.price / i.refPriceUsd - 1) * 10_000 : null;
  const refAgeSec = i.refAt ? Math.round(((i.nowMs ?? Date.now()) - Date.parse(i.refAt)) / 1000) : null;
  const flags: PreTradeFlag[] = [];
  if (!rows.length) flags.push({ level: "caution", code: "no_pool_data", text: "No DEX pool reserves are available, so size cannot be compared with liquidity." });
  if (sizeOfTotalPct != null && sizeOfTotalPct >= 1) flags.push({ level: "caution", code: "size_vs_reserves", text: `Order is ${sizeOfTotalPct.toFixed(2)}% of the top pools' combined reserves. Expect meaningful price impact, and check the route quote.` });
  if (cpImpactPct != null && cpImpactPct >= 0.5) flags.push({ level: "caution", code: "impact_estimate", text: `Constant-product estimate on the largest pool: about ${cpImpactPct.toFixed(2)}% impact (CLMM pools and multi-pool routes can differ).` });
  if (sizeOfVolPct != null && sizeOfVolPct >= 5) flags.push({ level: "caution", code: "size_vs_volume", text: `Order is ${sizeOfVolPct.toFixed(1)}% of 24h DEX volume in these pools.` });
  if (top && total && top.reserveUsd! / total > 0.8 && rows.length > 1) flags.push({ level: "info", code: "single_pool", text: `${((top.reserveUsd! / total) * 100).toFixed(0)}% of reserves sit in one pool (${top.name}).` });
  if (quoteVsRefBps != null && quoteVsRefBps > 100) flags.push({ level: "caution", code: "quote_vs_reference", text: `Quote is ${quoteVsRefBps.toFixed(0)} bps worse than the CoinGecko reference price.` });
  if (refAgeSec != null && refAgeSec > 300) flags.push({ level: "caution", code: "stale_reference", text: `Reference price is ${Math.round(refAgeSec / 60)} min old.` });
  if (i.category === "stablecoin" && i.refPriceUsd != null && Math.abs(i.refPriceUsd - 1) >= 0.005) flags.push({ level: "caution", code: "peg_deviation", text: `Reference price $${i.refPriceUsd.toFixed(4)} deviates ${(Math.abs(i.refPriceUsd - 1) * 100).toFixed(2)}% from $1.` });
  if (i.category === "tokenized_equity" && i.usSessionOpen === false) flags.push({ level: "info", code: "market_closed", text: "US equity market is closed. Token prices can drift from the underlying until the next session." });
  if (i.top10Pct != null && i.top10Pct >= 50 && i.category === "crypto") flags.push({ level: "info", code: "holder_concentration", text: `Top 10 holders hold ${i.top10Pct.toFixed(1)}% of supply (CoinGecko distribution).` });
  if (i.authorities?.freeze === "yes" && i.category === "crypto") flags.push({ level: "caution", code: "freeze_authority", text: "Mint has an active freeze authority (CoinGecko token info). Holders can be frozen." });
  const missing = [rows.length ? null : "pools", i.refPriceUsd == null ? "reference price" : null].filter(Boolean) as string[];
  return finding({
    kind: "pretrade.assessment", subject: i.subject, title: `Pre-trade check: ${i.side} ${i.symbol}`,
    value: { side: i.side, sizeUsd: i.sizeUsd, totalReserveUsd: total || null, volume24hUsd: vol || null, sizeOfReservesPct: sizeOfTotalPct, sizeOfVolumePct: sizeOfVolPct, cpImpactPct, quoteVsRefBps, poolVsRefBps, refPriceUsd: i.refPriceUsd, refAgeSec, flags },
    availability: missing.length ? (rows.length || i.refPriceUsd != null ? "PARTIAL" : "EMPTY") : "AVAILABLE", sources: i.sources,
    method: "Size compared with reserves and 24h volume over GeckoTerminal's top pools for the mint. Impact = constant-product approximation on the largest pool. Quote deviation = (quote ÷ CoinGecko price − 1), signed so that positive means worse for the user.",
    caveats: ["Advisory only. It never blocks, signs or routes an order, and it is not a trading signal.", "Reserves are not executable depth; the route quote is the binding price.", ...(missing.length ? [`Missing: ${missing.join(", ")}.`] : [])],
    summary: flags.filter((f) => f.level === "caution").length ? `${flags.filter((f) => f.level === "caution").length} caution(s) for a $${Math.round(i.sizeUsd).toLocaleString("en-US")} ${i.side}.` : `No size or price cautions for a $${Math.round(i.sizeUsd).toLocaleString("en-US")} ${i.side}.`,
    metrics: [m("Order size", i.sizeUsd, "usd"), m("Size / reserves", sizeOfTotalPct, "pct"), m("Size / 24h volume", sizeOfVolPct, "pct"), m("Impact (CP est.)", cpImpactPct, "pct"), m("Quote vs reference", quoteVsRefBps, "bps"), m("Top pool vs reference", poolVsRefBps, "bps"), m("Reference age (s)", refAgeSec, "count", "seconds")],
    table: { columns: ["Level", "Check", "Detail"], rows: flags.map((f) => [f.level, f.code, f.text]), note: flags.length ? undefined : "No flags." },
  });
}
