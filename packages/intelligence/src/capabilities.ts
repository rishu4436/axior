/**
 * Capability table from the live audit (docs/COINGECKO_CAPABILITY_AUDIT.md, 2026-12-05, Pro key, plan "Other", 500/min).
 * `minTier` comes from the official docs; `audit` is what the key actually returned. Runtime restriction
 * (client.isRestricted) overrides both, so a plan change degrades to ENTITLEMENT_DENIED automatically.
 */
export type Tier = "keyless" | "paid" | "analyst" | "enterprise";
export interface CapabilityDef { key: string; endpointKeys: string[]; label: string; minTier: Tier; audit: "OK" | "PARTIAL" | "ENTITLEMENT_DENIED" | "NOT_TESTED"; coverageNote?: string }

export const CAPABILITIES: CapabilityDef[] = [
  { key: "fundamentals", endpointKeys: ["/coins/{id}#full", "/coins/{id}/supply_breakdown"], label: "Fundamentals and supply", minTier: "analyst", audit: "OK" },
  { key: "tickers", endpointKeys: ["/coins/{id}/tickers"], label: "Exchange tickers and depth", minTier: "keyless", audit: "OK", coverageNote: "trust_score null on all BONK tickers" },
  { key: "ohlcRange", endpointKeys: ["/coins/{id}/ohlc/range"], label: "OHLC ranges", minTier: "analyst", audit: "OK" },
  { key: "supplyHistory", endpointKeys: ["/coins/{id}/circulating_supply_chart"], label: "Supply history charts", minTier: "enterprise", audit: "ENTITLEMENT_DENIED" },
  { key: "news", endpointKeys: ["/news"], label: "Crypto news", minTier: "analyst", audit: "OK" },
  { key: "insights", endpointKeys: ["/insights"], label: "Coin insights (CoinGecko, AI-generated)", minTier: "analyst", audit: "OK" },
  { key: "fearGreed", endpointKeys: ["/global/fear_and_greed_chart"], label: "Fear & Greed history", minTier: "analyst", audit: "OK" },
  { key: "megafilter", endpointKeys: ["/coins/megafilter", "/onchain/pools/megafilter"], label: "Coin and pool megafilters", minTier: "analyst", audit: "OK" },
  { key: "tokenInfo", endpointKeys: ["/onchain/tokens/{address}/info"], label: "Token info, GT score, authorities", minTier: "keyless", audit: "PARTIAL", coverageNote: "is_honeypot is 'unknown' on Solana" },
  { key: "topHolders", endpointKeys: ["/onchain/tokens/{address}/top_holders"], label: "Top holders (beta)", minTier: "analyst", audit: "OK" },
  { key: "holdersChart", endpointKeys: ["/onchain/tokens/{address}/holders_chart"], label: "Holder-count history", minTier: "analyst", audit: "OK" },
  { key: "tokenTrades", endpointKeys: ["/onchain/tokens/{address}/trades"], label: "Token trades (all pools)", minTier: "analyst", audit: "OK" },
  { key: "topTraders", endpointKeys: ["/onchain/tokens/{address}/top_traders"], label: "Top traders (beta)", minTier: "analyst", audit: "PARTIAL", coverageNote: "404 for BONK" },
  { key: "liquidityEvents", endpointKeys: ["/onchain/pools/{pool}/liquidity_events"], label: "Liquidity events", minTier: "analyst", audit: "PARTIAL", coverageNote: "Solana: PumpSwap and Meteora DAMM v2 only" },
  { key: "wallets", endpointKeys: ["/onchain/wallets/{address}/balances", "/onchain/wallets/{address}/pnl", "/onchain/wallets/{address}/trades", "/onchain/wallets/{address}/transfers"], label: "Wallet balances, P&L, trades, transfers", minTier: "analyst", audit: "OK", coverageNote: "native SOL transfers not supported" },
  { key: "underlyings", endpointKeys: ["/derivatives/underlyings"], label: "Derivatives OI and funding by underlying", minTier: "analyst", audit: "OK" },
  { key: "rwaTickers", endpointKeys: ["/rwas/{id}/tickers", "/rwas/{id}/market_chart", "/rwas/issuers/{id}"], label: "RWA tickers, history, issuers", minTier: "keyless", audit: "OK", coverageNote: "some RWAs return empty tickers" },
  { key: "tokenOhlcv", endpointKeys: ["/onchain/tokens/{address}/ohlcv"], label: "On-chain token OHLCV", minTier: "analyst", audit: "OK" },
  { key: "trendingSearchPools", endpointKeys: ["/onchain/pools/trending_search", "/onchain/categories"], label: "Trending search pools, on-chain categories", minTier: "analyst", audit: "OK" },
];

const RANK: Record<Tier, number> = { keyless: 0, paid: 1, analyst: 2, enterprise: 3 };
/** AXIOR's config plan → the highest tier we expect. "pro" keys were audited as Analyst-level (not Enterprise). */
export function tierOf(plan: "keyless" | "demo" | "pro"): Tier { return plan === "pro" ? "analyst" : "keyless"; }

export function detectCapabilities(plan: "keyless" | "demo" | "pro", isRestricted: (endpointKey: string) => boolean) {
  const tier = tierOf(plan);
  return CAPABILITIES.map((c) => {
    const restricted = c.endpointKeys.some(isRestricted);
    const expected = RANK[c.minTier] <= RANK[tier];
    const status = restricted ? "ENTITLEMENT_DENIED" : !expected ? "ENTITLEMENT_DENIED" : c.audit === "ENTITLEMENT_DENIED" ? "ENTITLEMENT_DENIED" : c.audit === "PARTIAL" ? "PARTIAL" : "AVAILABLE";
    return { ...c, status, basis: restricted ? "runtime: upstream refused within the last 5 min" : !expected ? `docs: requires ${c.minTier}, current plan ${plan}` : "audit 2026-12-05 + docs" };
  });
}
