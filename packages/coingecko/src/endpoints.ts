import { CoinGeckoClient, type CgEnvelope } from "./client";

/**
 * Typed CoinGecko endpoint wrappers. Paths and parameters verified against
 * docs.coingecko.com (Demo + Pro references) on 2026-12-04; see
 * docs/COINGECKO_INTEGRATION.md for the verification table and plan
 * availability (keyless results observed live).
 */

/** Endpoint-specific cache TTLs (ms). CoinGecko's own cache is 30–60s for most market endpoints. */
export const TTL = {
  markets: 60_000,
  simplePrice: 30_000,
  ohlc: 5 * 60_000,
  marketChart: 5 * 60_000,
  search: 10 * 60_000,
  trending: 5 * 60_000,
  categories: 60 * 60_000,
  derivatives: 2 * 60_000,
  derivativesExchanges: 10 * 60_000,
  rwaMarkets: 2 * 60_000,
  rwaDetail: 10 * 60_000,
  onchainPools: 60_000,
  onchainOhlcv: 60_000,
  megafilter: 2 * 60_000,
} as const;

export interface CoinMarket {
  id: string;
  symbol: string;
  name: string;
  image: string;
  current_price: number | null;
  market_cap: number | null;
  market_cap_rank: number | null;
  fully_diluted_valuation?: number | null;
  ath?: number | null;
  ath_change_percentage?: number | null;
  total_volume: number | null;
  high_24h: number | null;
  low_24h: number | null;
  price_change_percentage_24h: number | null;
  price_change_percentage_7d_in_currency?: number | null;
  price_change_percentage_1h_in_currency?: number | null;
  last_updated: string | null;
  sparkline_in_7d?: { price: number[] };
}

export interface RwaMarket {
  id: string;
  symbol: string;
  name: string;
  asset_type: "stock" | "commodity" | "etf";
  image: string;
  tokenized_market_data: {
    current_price: number | null;
    market_cap: number | null;
    total_volume: number | null;
    high_24h: number | null;
    low_24h: number | null;
    price_change_percentage_24h: number | null;
    last_updated: string | null;
    sparkline_in_7d?: { price: number[] };
    price_change_percentage_7d_in_currency?: number | null;
  };
}

export interface DerivativeTicker {
  market: string;
  symbol: string;
  index_id: string;
  coin_id: string | null;
  rwa_id: string | null;
  exchange_id: string;
  price: string;
  price_percentage_change_24h: number | null;
  contract_type: string;
  index: number | null;
  basis: number | null;
  spread: number | null;
  /** Percent per funding period as reported by CoinGecko. The period length is NOT reported. */
  funding_rate: number | null;
  open_interest: number | null;
  volume_24h: number | null;
  last_traded_at: number | null;
  expired_at: number | null;
}

export interface OnchainPool {
  id: string;
  type: "pool";
  attributes: {
    name: string;
    address: string;
    base_token_price_usd: string | null;
    quote_token_price_usd: string | null;
    fdv_usd: string | null;
    market_cap_usd: string | null;
    reserve_in_usd: string | null;
    pool_created_at: string | null;
    price_change_percentage: Record<string, string | null>;
    transactions: Record<string, { buys: number; sells: number; buyers?: number; sellers?: number }>;
    volume_usd: Record<string, string | null>;
  };
  relationships: {
    base_token: { data: { id: string } };
    quote_token: { data: { id: string } };
    dex: { data: { id: string } };
  };
}

export type OhlcRow = [number, number, number, number, number];

export function createEndpoints(client: CoinGeckoClient) {
  return {
    client,
    ping: () => client.get<{ gecko_says: string }>("/ping", {}, 30_000),
    coinsMarkets: (p: { vs_currency?: string; ids?: string; category?: string; order?: string; per_page?: number; page?: number; sparkline?: boolean; price_change_percentage?: string }) =>
      client.get<CoinMarket[]>("/coins/markets", { vs_currency: "usd", order: "market_cap_desc", per_page: 100, page: 1, ...p }, TTL.markets),
    simplePrice: (ids: string[], vs = "usd") =>
      client.get<Record<string, Record<string, number>>>("/simple/price", { ids: ids.join(","), vs_currencies: vs, include_24hr_change: true, include_last_updated_at: true }, TTL.simplePrice),
    /** Candle granularity per docs: 1–2 days → 30m, 3–30 days → 4h, 31+ days → 4d (keyless/demo). */
    coinOhlc: (id: string, days: 1 | 7 | 14 | 30 | 90 | 180 | 365) => client.get<OhlcRow[]>(`/coins/${encodeURIComponent(id)}/ohlc`, { vs_currency: "usd", days }, TTL.ohlc, "/coins/{id}/ohlc"),
    coinMarketChart: (id: string, days: number) =>
      client.get<{ prices: [number, number][]; total_volumes: [number, number][]; market_caps: [number, number][] }>(`/coins/${encodeURIComponent(id)}/market_chart`, { vs_currency: "usd", days }, TTL.marketChart, "/coins/{id}/market_chart"),
    coinDetail: (id: string) =>
      client.get<{ id: string; symbol: string; name: string; platforms: Record<string, string>; detail_platforms: Record<string, { decimal_place: number | null; contract_address: string }>; categories: string[] }>(
        `/coins/${encodeURIComponent(id)}`, { localization: false, tickers: false, market_data: false, community_data: false, developer_data: false }, 60 * 60_000, "/coins/{id}"),
    search: (query: string) =>
      client.get<{ coins: { id: string; name: string; symbol: string; market_cap_rank: number | null; thumb: string }[] }>("/search", { query }, TTL.search),
    trending: () => client.get<{ coins: { item: { id: string; name: string; symbol: string; market_cap_rank: number | null; thumb: string; data?: { price?: number; price_change_percentage_24h?: Record<string, number> } } }[] }>("/search/trending", {}, TTL.trending),
    categories: () => client.get<{ id: string; name: string; market_cap: number | null; market_cap_change_24h: number | null; volume_24h: number | null }[]>("/coins/categories", {}, TTL.categories),
    derivatives: () => client.get<DerivativeTicker[]>("/derivatives", {}, TTL.derivatives),
    derivativesExchanges: () => client.get<{ id: string; name: string; open_interest_btc: number | null; trade_volume_24h_btc: string | null; number_of_perpetual_pairs: number | null }[]>("/derivatives/exchanges", { per_page: 50 }, TTL.derivativesExchanges),
    rwaMarkets: (p: { asset_type?: "stock" | "commodity" | "etf"; per_page?: number; page?: number; order?: string } = {}) =>
      client.get<RwaMarket[]>("/rwas/markets", { per_page: 100, page: 1, sparkline: true, price_change_percentage: "7d", ...p }, TTL.rwaMarkets),
    rwaDetail: (id: string) => client.get<Record<string, unknown>>(`/rwas/${encodeURIComponent(id)}`, {}, TTL.rwaDetail, "/rwas/{id}"),
    rwaIssuers: () => client.get<{ id: string; name: string }[]>("/rwas/issuers/list", {}, 60 * 60_000),
    /** `include` (base_token,quote_token,dex) returns 401 keyless (observed 2026-12-04); the bare endpoint works keyless. */
    onchainTrendingPools: (network = "solana", page = 1, include = false) =>
      client.get<{ data: OnchainPool[]; included?: unknown[] }>(`/onchain/networks/${network}/trending_pools`, { page, include: include ? "base_token,quote_token,dex" : undefined }, TTL.onchainPools, "/onchain/networks/{network}/trending_pools"),
    onchainNewPools: (network = "solana", page = 1, include = false) =>
      client.get<{ data: OnchainPool[]; included?: unknown[] }>(`/onchain/networks/${network}/new_pools`, { page, include: include ? "base_token,quote_token,dex" : undefined }, TTL.onchainPools, "/onchain/networks/{network}/new_pools"),
    /** Paid/Analyst+ (keyless 401 on 2026-12-04; Pro key 200 the same day). */
    onchainMegafilter: (p: Record<string, string | number | boolean> = {}) =>
      client.get<{ data: OnchainPool[]; included?: unknown[] }>("/onchain/pools/megafilter", {
        networks: "solana",
        include: "base_token,quote_token,dex",
        sort: "h6_trending",
        page: 1,
        ...p,
      }, TTL.megafilter),
    /** Paid plans only (keyless 401 observed 2026-12-08). Pools whose name/token/address match the query. */
    onchainSearchPools: (query: string, network = "solana") =>
      client.get<{ data: OnchainPool[]; included?: unknown[] }>("/onchain/search/pools", { query, network, include: "base_token,quote_token,dex", page: 1 }, TTL.search, "/onchain/search/pools"),
    onchainPoolOhlcv: (network: string, pool: string, timeframe: "minute" | "hour" | "day", aggregate = 1, limit = 300) =>
      client.get<{ data: { attributes: { ohlcv_list: [number, number, number, number, number, number][] } } }>(
        `/onchain/networks/${network}/pools/${pool}/ohlcv/${timeframe}`, { aggregate, limit, currency: "usd" }, TTL.onchainOhlcv, "/onchain/networks/{network}/pools/{pool}/ohlcv/{timeframe}"),
  };
}

export type CgEndpoints = ReturnType<typeof createEndpoints>;
export type { CgEnvelope };
