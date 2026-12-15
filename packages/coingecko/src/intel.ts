import { z } from "zod";
import { CoinGeckoClient, CoinGeckoError, type CgEnvelope, type CgPriority } from "./client";

/**
 * Typed, schema-validated wrappers for the endpoints verified in docs/COINGECKO_CAPABILITY_AUDIT.md
 * (live Pro-key audit, 2026-12-05). TTLs follow the cadence observed in that audit.
 * Schemas are deliberately loose (extra fields pass through) but require the fields AXIOR reads,
 * so an upstream shape change surfaces as SCHEMA_MISMATCH instead of silently wrong numbers.
 */

const num = z.number().nullable().optional();
const numStr = z.union([z.string(), z.number()]).nullable().optional();
const str = z.string().nullable().optional();

export const IntelTTL = {
  coinFull: 5 * 60_000, supply: 10 * 60_000, tickers: 5 * 60_000, megafilter: 2 * 60_000, gainers: 5 * 60_000, listNew: 10 * 60_000,
  ohlcRange: 30 * 60_000, global: 5 * 60_000, globalChart: 60 * 60_000, fearGreed: 60 * 60_000, news: 5 * 60_000, insights: 10 * 60_000,
  tokenInfo: 10 * 60_000, token: 60_000, tokenPools: 2 * 60_000, onchainPrice: 30_000, trades: 30_000, topTraders: 10 * 60_000,
  topHolders: 10 * 60_000, holdersChart: 6 * 60 * 60_000, liquidityEvents: 5 * 60_000, tokenOhlcv: 5 * 60_000, trendingPools: 5 * 60_000,
  onchainCategories: 60 * 60_000, walletBalances: 60_000, walletPnl: 10 * 60_000, walletTrades: 2 * 60_000, walletTransfers: 2 * 60_000,
  underlyings: 2 * 60_000, rwaTickers: 5 * 60_000, rwaChart: 30 * 60_000, rwaIssuer: 60 * 60_000, rwaList: 24 * 60 * 60_000, key: 60_000,
} as const;

// ---------- schemas ----------
export const CoinFullSchema = z.looseObject({
  id: z.string(), symbol: z.string(), name: z.string(),
  categories: z.array(z.string().nullable()).optional().default([]),
  platforms: z.record(z.string(), z.string().nullable()).optional().default({}),
  genesis_date: str, hashing_algorithm: str,
  sentiment_votes_up_percentage: num, watchlist_portfolio_users: num,
  market_cap_rank: num,
  links: z.looseObject({ homepage: z.array(z.string()).optional() }).optional(),
  market_data: z.looseObject({
    current_price: z.record(z.string(), z.number().nullable()).optional(),
    market_cap: z.record(z.string(), z.number().nullable()).optional(),
    fully_diluted_valuation: z.record(z.string(), z.number().nullable()).optional(),
    total_volume: z.record(z.string(), z.number().nullable()).optional(),
    ath: z.record(z.string(), z.number().nullable()).optional(),
    ath_date: z.record(z.string(), z.string().nullable()).optional(),
    atl: z.record(z.string(), z.number().nullable()).optional(),
    price_change_percentage_7d: num, price_change_percentage_30d: num, price_change_percentage_1y: num, price_change_percentage_24h: num,
    circulating_supply: num, total_supply: num, max_supply: num,
    last_updated: str,
  }).optional(),
  last_updated: str,
});
export type CoinFull = z.infer<typeof CoinFullSchema>;

export const SupplyBreakdownSchema = z.looseObject({
  id: z.string(),
  supply_data: z.looseObject({ total_supply: num, circulating_supply: num, outstanding_supply: num, non_circulating_supply: num, last_updated: str }),
  non_circulating_wallets: z.array(z.looseObject({})).optional().default([]),
});
export type SupplyBreakdown = z.infer<typeof SupplyBreakdownSchema>;

export const TickersSchema = z.looseObject({
  name: z.string().optional(),
  tickers: z.array(z.looseObject({
    base: z.string(), target: z.string(),
    market: z.looseObject({ name: z.string().optional(), identifier: z.string().optional() }),
    last: num, volume: num, converted_volume: z.record(z.string(), z.number().nullable()).optional(),
    bid_ask_spread_percentage: num, cost_to_move_up_usd: num, cost_to_move_down_usd: num,
    trust_score: str, is_anomaly: z.boolean().optional(), is_stale: z.boolean().optional(), timestamp: str, last_traded_at: str,
  })),
});
export type Tickers = z.infer<typeof TickersSchema>;

const MarketRow = z.looseObject({ id: z.string(), symbol: z.string(), name: z.string(), current_price: num, market_cap: num, total_volume: num, price_change_percentage_24h: num, last_updated: str });
export const CoinsMegafilterSchema = z.array(MarketRow);
export const GainersLosersSchema = z.looseObject({
  top_gainers: z.array(z.looseObject({ id: z.string(), symbol: z.string(), name: z.string(), market_cap_rank: num, usd: num, usd_24h_vol: num, usd_24h_change: num })),
  top_losers: z.array(z.looseObject({ id: z.string(), symbol: z.string(), name: z.string(), market_cap_rank: num, usd: num, usd_24h_vol: num, usd_24h_change: num })),
});
export const ListNewSchema = z.array(z.looseObject({ id: z.string(), symbol: z.string(), name: z.string(), activated_at: z.number().optional() }));
export const OhlcRowsSchema = z.array(z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()]));
export const GlobalSchema = z.looseObject({ data: z.looseObject({
  active_cryptocurrencies: num, markets: num,
  total_market_cap: z.record(z.string(), z.number()).optional(), total_volume: z.record(z.string(), z.number()).optional(),
  market_cap_percentage: z.record(z.string(), z.number()).optional(), market_cap_change_percentage_24h_usd: num, updated_at: num,
}) });
export const GlobalMcapChartSchema = z.looseObject({ market_cap_chart: z.looseObject({ market_cap: z.array(z.tuple([z.number(), z.number()])), volume: z.array(z.tuple([z.number(), z.number()])).optional() }) });
export const FearGreedSchema = z.looseObject({ fear_and_greed: z.array(z.tuple([z.number(), z.number(), z.string()])) });
export type FearGreed = z.infer<typeof FearGreedSchema>;
export const NewsSchema = z.array(z.looseObject({ title: z.string(), url: z.string(), image: str, author: str, posted_at: z.string(), type: str, source_name: str, related_coin_ids: z.array(z.string()).optional().default([]) }));
export type NewsItem = z.infer<typeof NewsSchema>[number];
export const InsightsSchema = z.array(z.looseObject({ title: z.string(), description: z.string(), related_coin_ids: z.array(z.string()).optional().default([]), posted_at: z.string() }));
export type InsightItem = z.infer<typeof InsightsSchema>[number];

const gtResource = <T extends z.ZodTypeAny>(attrs: T) => z.looseObject({ id: z.string().optional(), type: z.string().optional(), attributes: attrs, relationships: z.looseObject({}).optional() });
export const TokenInfoSchema = z.looseObject({ data: gtResource(z.looseObject({
  address: z.string(), name: z.string().nullable().optional(), symbol: z.string().nullable().optional(), decimals: num,
  coingecko_coin_id: str, websites: z.array(z.string()).optional(), description: str,
  gt_score: num, gt_score_details: z.looseObject({ pool: num, transaction: num, creation: num, info: num, holders: num }).nullable().optional(),
  gt_verified: z.boolean().nullable().optional(), categories: z.array(z.string()).optional(),
  holders: z.looseObject({ count: num, distribution_percentage: z.looseObject({ top_10: numStr, "11_20": numStr, "21_40": numStr, rest: numStr }).nullable().optional(), last_updated: str }).nullable().optional(),
  mint_authority: z.union([z.string(), z.boolean()]).nullable().optional(), freeze_authority: z.union([z.string(), z.boolean()]).nullable().optional(),
  is_honeypot: z.union([z.string(), z.boolean()]).nullable().optional(),
  developer_address: str, developer_holding_percentage: numStr,
})) });
export type TokenInfo = z.infer<typeof TokenInfoSchema>;

const PoolAttrs = z.looseObject({
  address: z.string(), name: z.string(), pool_created_at: str,
  base_token_price_usd: numStr, quote_token_price_usd: numStr, fdv_usd: numStr, market_cap_usd: numStr, reserve_in_usd: numStr,
  price_change_percentage: z.record(z.string(), numStr).optional(),
  transactions: z.record(z.string(), z.looseObject({ buys: num, sells: num, buyers: num, sellers: num })).optional(),
  volume_usd: z.record(z.string(), numStr).optional(),
});
export const PoolListSchema = z.looseObject({ data: z.array(gtResource(PoolAttrs).extend({ relationships: z.looseObject({ dex: z.looseObject({ data: z.looseObject({ id: z.string() }).nullable() }).optional(), base_token: z.looseObject({ data: z.looseObject({ id: z.string() }).nullable() }).optional(), quote_token: z.looseObject({ data: z.looseObject({ id: z.string() }).nullable() }).optional() }).optional() })), included: z.array(z.looseObject({})).optional() });
export type PoolList = z.infer<typeof PoolListSchema>;
export const TokenSchema = z.looseObject({ data: gtResource(z.looseObject({ address: z.string(), name: str, symbol: str, price_usd: numStr, fdv_usd: numStr, market_cap_usd: numStr, total_reserve_in_usd: numStr, volume_usd: z.record(z.string(), numStr).optional(), total_supply: numStr })) });
export const OnchainPriceSchema = z.looseObject({ data: gtResource(z.looseObject({ token_prices: z.record(z.string(), numStr) })) });
export const TradesSchema = z.looseObject({ data: z.array(gtResource(z.looseObject({
  block_number: num, block_timestamp: z.string(), tx_hash: z.string(), tx_from_address: str, kind: z.string(),
  from_token_address: str, to_token_address: str, from_token_amount: numStr, to_token_amount: numStr,
  price_from_in_usd: numStr, price_to_in_usd: numStr, volume_in_usd: numStr, is_anomalous: z.boolean().nullable().optional(),
  pool_address: str, pool_dex: str,
}))), meta: z.looseObject({ next_cursor: z.string().nullable().optional() }).optional() });
export type Trades = z.infer<typeof TradesSchema>;
export const TopTradersSchema = z.looseObject({ data: gtResource(z.looseObject({ traders: z.array(z.looseObject({
  address: z.string(), label: str, type: str, realized_pnl_usd: numStr, unrealized_pnl_usd: numStr, token_balance: numStr,
  average_buy_price_usd: numStr, average_sell_price_usd: numStr, total_buy_count: num, total_sell_count: num,
  total_buy_usd: numStr, total_sell_usd: numStr, explorer_url: str,
})) })) });
export type TopTraders = z.infer<typeof TopTradersSchema>;
export const TopHoldersSchema = z.looseObject({ data: gtResource(z.looseObject({ last_updated_at: str, holders: z.array(z.looseObject({ rank: num, address: z.string(), label: str, amount: numStr, percentage: numStr, value: numStr })) })) });
export type TopHolders = z.infer<typeof TopHoldersSchema>;
export const HoldersChartSchema = z.looseObject({ data: gtResource(z.looseObject({ token_holders_list: z.array(z.tuple([z.string(), z.number()])) })) });
export type HoldersChart = z.infer<typeof HoldersChartSchema>;
export const LiquidityEventsSchema = z.looseObject({ data: z.array(gtResource(z.looseObject({ block_timestamp: z.string(), tx_hash: z.string(), kind: z.string(), volume_in_usd: numStr, base_token_amount: numStr, quote_token_amount: numStr }))), meta: z.looseObject({ next_cursor: z.string().nullable().optional() }).optional() });
export const OhlcvSchema = z.looseObject({ data: gtResource(z.looseObject({ ohlcv_list: z.array(z.array(z.number())) })) });
export const CategoriesSchema = z.looseObject({ data: z.array(gtResource(z.looseObject({ name: z.string(), description: str, volume_change_percentage: z.record(z.string(), numStr).optional(), reserve_in_usd: numStr, fdv_usd: numStr, h24_volume_usd: numStr, h24_tx_count: num }))) });
export const WalletBalancesSchema = z.looseObject({ data: gtResource(z.looseObject({ wallet_address: z.string(), total_value_usd: numStr, total_holdings: num, balances: z.array(z.looseObject({ network: z.string(), address: z.string(), token_type: str, name: str, symbol: str, decimals: num, coingecko_coin_id: str, balance: numStr, price_usd: numStr, value_usd: numStr, total_reserve_in_usd: numStr, h24_price_change_percentage: numStr })) })) });
export type WalletBalances = z.infer<typeof WalletBalancesSchema>;
export const WalletPnlSchema = z.looseObject({ data: gtResource(z.looseObject({ wallet_address: z.string(), total_realized_pnl_usd: numStr, total_unrealized_pnl_usd: numStr, total_tokens: num, token_stats: z.array(z.looseObject({ network: z.string(), address: z.string(), symbol: str, name: str, realized_pnl_usd: numStr, unrealized_pnl_usd: numStr, average_buy_price_usd: numStr, average_sell_price_usd: numStr, total_buy_count: num, total_sell_count: num, total_buy_usd: numStr, total_sell_usd: numStr })).optional().default([]) })) });
export type WalletPnl = z.infer<typeof WalletPnlSchema>;
export const WalletTransfersSchema = z.looseObject({ data: z.array(gtResource(z.looseObject({ block_timestamp: z.string(), tx_hash: z.string(), direction: str, token_address: str, amount: numStr, from_address: str, to_address: str, symbol: str, name: str }))), meta: z.looseObject({ next_cursor: z.string().nullable().optional() }).optional() });
export type WalletTransfers = z.infer<typeof WalletTransfersSchema>;
export const UnderlyingsSchema = z.array(z.looseObject({ id: z.string(), symbol: z.string(), name: z.string(), underlying_type: z.string(), current_price: num, price_change_percentage_24h: num, open_interest: num, open_interest_change_percentage_1h: num, open_interest_change_percentage_24h: num, funding_rate: num, total_volume: num }));
export type Underlying = z.infer<typeof UnderlyingsSchema>[number];
export const RwaTickersSchema = z.looseObject({ tickers: z.array(z.looseObject({
  base: z.string().optional(), target: z.string().optional(), market: z.looseObject({ name: z.string().optional(), identifier: z.string().optional() }).optional(),
  last: num, volume: num, converted_last: z.record(z.string(), z.number().nullable()).optional(), converted_volume: z.record(z.string(), z.number().nullable()).optional(),
  bid_ask_spread_percentage: num, cost_to_move_up_usd: num, cost_to_move_down_usd: num, timestamp: str, last_traded_at: str, token_info: z.looseObject({}).optional(), coin_id: str, platform: str,
})) });
export type RwaTickers = z.infer<typeof RwaTickersSchema>;
export const RwaChartSchema = z.looseObject({ tokenized_prices: z.array(z.tuple([z.number(), z.number()])), tokenized_market_caps: z.array(z.tuple([z.number(), z.number()])).optional(), tokenized_total_volumes: z.array(z.tuple([z.number(), z.number()])).optional() });
export const RwaIssuerSchema = z.looseObject({ id: z.string(), name: z.string(), market_cap: num, market_cap_change_24h: num, volume_24h: num, updated_at: str, tokens: z.array(z.looseObject({ id: z.string(), symbol: z.string().optional(), name: z.string().optional() })).optional().default([]) });
export const RwaListSchema = z.array(z.looseObject({ id: z.string(), symbol: z.string().optional(), name: z.string().optional() }));
export const KeyUsageSchema = z.looseObject({ plan: str, rate_limit_request_per_minute: num, monthly_call_credit: num, current_total_monthly_calls: num, current_remaining_monthly_calls: num });
export type KeyUsage = z.infer<typeof KeyUsageSchema>;

// ---------- wrappers ----------
export function validate<T>(env: CgEnvelope<unknown>, schema: z.ZodType<T>, endpointKey: string): CgEnvelope<T> {
  const r = schema.safeParse(env.data);
  if (!r.success) {
    const where = r.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
    throw new CoinGeckoError(`CoinGecko ${endpointKey} response did not match the expected schema (${where})`, 200, "SCHEMA_MISMATCH", env.endpoint);
  }
  return { ...env, data: r.data };
}

const enc = encodeURIComponent;
type P = { priority?: CgPriority };

export function createIntelEndpoints(client: CoinGeckoClient) {
  const get = async <T>(path: string, params: Record<string, string | number | boolean | undefined>, ttl: number, key: string, schema: z.ZodType<T>, o: P = {}) =>
    validate(await client.get<unknown>(path, params, ttl, key, { priority: o.priority }), schema, key);
  return {
    coinFull: (id: string, o?: P) => get(`/coins/${enc(id)}`, { localization: false, tickers: false, market_data: true, community_data: false, developer_data: false, sparkline: false }, IntelTTL.coinFull, "/coins/{id}#full", CoinFullSchema, o),
    supplyBreakdown: (id: string, o?: P) => get(`/coins/${enc(id)}/supply_breakdown`, {}, IntelTTL.supply, "/coins/{id}/supply_breakdown", SupplyBreakdownSchema, o),
    coinTickers: (id: string, o?: P) => get(`/coins/${enc(id)}/tickers`, { depth: true, page: 1, order: "volume_desc" }, IntelTTL.tickers, "/coins/{id}/tickers", TickersSchema, o),
    coinsMegafilter: (p: Record<string, string | number | boolean> = {}, o?: P) => get("/coins/megafilter", { vs_currency: "usd", page: 1, ...p }, IntelTTL.megafilter, "/coins/megafilter", CoinsMegafilterSchema, o),
    topGainersLosers: (duration: "1h" | "24h" | "7d" = "24h", o?: P) => get("/coins/top_gainers_losers", { vs_currency: "usd", duration }, IntelTTL.gainers, "/coins/top_gainers_losers", GainersLosersSchema, o),
    coinsListNew: (o?: P) => get("/coins/list/new", {}, IntelTTL.listNew, "/coins/list/new", ListNewSchema, o),
    coinOhlcRange: (id: string, fromSec: number, toSec: number, interval: "daily" | "hourly", o?: P) => get(`/coins/${enc(id)}/ohlc/range`, { vs_currency: "usd", from: fromSec, to: toSec, interval }, IntelTTL.ohlcRange, "/coins/{id}/ohlc/range", OhlcRowsSchema, o),
    global: (o?: P) => get("/global", {}, IntelTTL.global, "/global", GlobalSchema, o),
    globalMarketCapChart: (days: number, o?: P) => get("/global/market_cap_chart", { days, vs_currency: "usd" }, IntelTTL.globalChart, "/global/market_cap_chart", GlobalMcapChartSchema, o),
    fearGreed: (days: "1" | "7" | "14" | "30" | "90" | "180" | "365" | "max", o?: P) => get("/global/fear_and_greed_chart", { days }, IntelTTL.fearGreed, "/global/fear_and_greed_chart", FearGreedSchema, o),
    news: (p: { coin_id?: string; page?: number; per_page?: number; language?: string } = {}, o?: P) => get("/news", { page: 1, per_page: 10, language: "en", ...p }, IntelTTL.news, "/news", NewsSchema, o),
    insights: (p: { coin_id?: string; page?: number; per_page?: number } = {}, o?: P) => get("/insights", { page: 1, per_page: 10, ...p }, IntelTTL.insights, "/insights", InsightsSchema, o),
    tokenInfo: (network: string, address: string, o?: P) => get(`/onchain/networks/${enc(network)}/tokens/${enc(address)}/info`, {}, IntelTTL.tokenInfo, "/onchain/tokens/{address}/info", TokenInfoSchema, o),
    token: (network: string, address: string, o?: P) => get(`/onchain/networks/${enc(network)}/tokens/${enc(address)}`, {}, IntelTTL.token, "/onchain/tokens/{address}", TokenSchema, o),
    tokenPools: (network: string, address: string, o?: P) => get(`/onchain/networks/${enc(network)}/tokens/${enc(address)}/pools`, { page: 1, include: "dex" }, IntelTTL.tokenPools, "/onchain/tokens/{address}/pools", PoolListSchema, o),
    onchainPrice: (network: string, addresses: string[], o?: P) => get(`/onchain/simple/networks/${enc(network)}/token_price/${addresses.map(enc).join(",")}`, {}, IntelTTL.onchainPrice, "/onchain/simple/token_price", OnchainPriceSchema, o),
    tokenTrades: (network: string, address: string, minUsd?: number, o?: P) => get(`/onchain/networks/${enc(network)}/tokens/${enc(address)}/trades`, { trade_volume_in_usd_greater_than: minUsd }, IntelTTL.trades, "/onchain/tokens/{address}/trades", TradesSchema, o),
    poolTrades: (network: string, pool: string, o?: P) => get(`/onchain/networks/${enc(network)}/pools/${enc(pool)}/trades`, {}, IntelTTL.trades, "/onchain/pools/{pool}/trades", TradesSchema, o),
    topTraders: (network: string, address: string, traders = 20, o?: P) => get(`/onchain/networks/${enc(network)}/tokens/${enc(address)}/top_traders`, { traders, include_address_label: true }, IntelTTL.topTraders, "/onchain/tokens/{address}/top_traders", TopTradersSchema, o),
    topHolders: (network: string, address: string, holders = 40, o?: P) => get(`/onchain/networks/${enc(network)}/tokens/${enc(address)}/top_holders`, { holders }, IntelTTL.topHolders, "/onchain/tokens/{address}/top_holders", TopHoldersSchema, o),
    holdersChart: (network: string, address: string, days: 7 | 30 | "max" = 30, o?: P) => get(`/onchain/networks/${enc(network)}/tokens/${enc(address)}/holders_chart`, { days }, IntelTTL.holdersChart, "/onchain/tokens/{address}/holders_chart", HoldersChartSchema, o),
    liquidityEvents: (network: string, pool: string, o?: P) => get(`/onchain/networks/${enc(network)}/pools/${enc(pool)}/liquidity_events`, { per_page: 50 }, IntelTTL.liquidityEvents, "/onchain/pools/{pool}/liquidity_events", LiquidityEventsSchema, o),
    chartOhlcv: (mint: string, timeframe: "minute" | "hour" | "day", aggregate: number) =>
      get(`/onchain/networks/solana/tokens/${enc(mint)}/ohlcv/${timeframe}`, { limit: 1000, aggregate, currency: "usd" }, timeframe === "minute" ? 30_000 : 120_000, "/onchain/tokens/{address}/ohlcv", OhlcvSchema, { priority: "P1" }),
    tokenOhlcv: (network: string, address: string, timeframe: "minute" | "hour" | "day", limit = 100, o?: P) => get(`/onchain/networks/${enc(network)}/tokens/${enc(address)}/ohlcv/${timeframe}`, { limit, currency: "usd" }, IntelTTL.tokenOhlcv, "/onchain/tokens/{address}/ohlcv", OhlcvSchema, o),
    trendingSearchPools: (o?: P) => get("/onchain/pools/trending_search", {}, IntelTTL.trendingPools, "/onchain/pools/trending_search", PoolListSchema, o),
    onchainCategories: (o?: P) => get("/onchain/categories", { sort: "h24_volume_usd_desc" }, IntelTTL.onchainCategories, "/onchain/categories", CategoriesSchema, o),
    poolsMegafilter: (p: Record<string, string | number | boolean> = {}, o?: P) => get("/onchain/pools/megafilter", { networks: "solana", page: 1, ...p }, IntelTTL.megafilter, "/onchain/pools/megafilter", PoolListSchema, o),
    walletBalances: (address: string, networks = "solana", o?: P) => get(`/onchain/wallets/${enc(address)}/balances`, { networks, per_page: 50 }, IntelTTL.walletBalances, "/onchain/wallets/{address}/balances", WalletBalancesSchema, o),
    walletPnl: (address: string, networks = "solana", o?: P) => get(`/onchain/wallets/${enc(address)}/pnl`, { networks, per_page: 50 }, IntelTTL.walletPnl, "/onchain/wallets/{address}/pnl", WalletPnlSchema, o),
    walletTrades: (network: string, address: string, o?: P) => get(`/onchain/networks/${enc(network)}/wallets/${enc(address)}/trades`, { per_page: 50 }, IntelTTL.walletTrades, "/onchain/wallets/{address}/trades", TradesSchema, o),
    walletTransfers: (network: string, address: string, o?: P) => get(`/onchain/networks/${enc(network)}/wallets/${enc(address)}/transfers`, { per_page: 50 }, IntelTTL.walletTransfers, "/onchain/wallets/{address}/transfers", WalletTransfersSchema, o),
    derivativesUnderlyings: (p: { coin_ids?: string; rwa_ids?: string; underlying_type?: "coin" | "rwa"; per_page?: number } = {}, o?: P) => get("/derivatives/underlyings", { per_page: 50, ...p }, IntelTTL.underlyings, "/derivatives/underlyings", UnderlyingsSchema, o),
    rwaTickers: (id: string, o?: P) => get(`/rwas/${enc(id)}/tickers`, { page: 1, depth: true }, IntelTTL.rwaTickers, "/rwas/{id}/tickers", RwaTickersSchema, o),
    rwaChart: (id: string, days: number, o?: P) => get(`/rwas/${enc(id)}/market_chart`, { days }, IntelTTL.rwaChart, "/rwas/{id}/market_chart", RwaChartSchema, o),
    rwaIssuer: (id: string, o?: P) => get(`/rwas/issuers/${enc(id)}`, {}, IntelTTL.rwaIssuer, "/rwas/issuers/{id}", RwaIssuerSchema, o),
    rwaList: (o?: P) => get("/rwas/list", {}, IntelTTL.rwaList, "/rwas/list", RwaListSchema, o),
    keyUsage: () => get("/key", {}, IntelTTL.key, "/key", KeyUsageSchema, { priority: "P0" }),
  };
}
export type CgIntelEndpoints = ReturnType<typeof createIntelEndpoints>;
