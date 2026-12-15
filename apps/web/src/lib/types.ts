export interface MarketRow {
  fdv?: number | null; ath?: number | null; athChange?: number | null;
  id: string; symbol: string; name: string; image: string; price: number | null; marketCap: number | null; rank: number | null;
  volume24h: number | null; high24h: number | null; low24h: number | null; change1h: number | null; change24h: number | null; change7d: number | null;
  sparkline: number[] | null; lastUpdated: string | null; solana: { assetId: string; mint: string } | null;
}
export interface RwaRow {
  id: string; symbol: string; name: string; assetType: "stock" | "etf" | "commodity"; image: string; price: number | null; marketCap: number | null;
  volume24h: number | null; change24h: number | null; change7d: number | null; sparkline: number[] | null; lastUpdated: string | null;
  solanaInstruments: { assetId: string; symbol: string; mint: string; issuerId: string | null; underlying: string | null; coingeckoId: string | null }[];
}
export interface LongTailRow {
  poolAddress: string; name: string; dex: string; baseTokenAddress: string; quoteTokenAddress: string; priceUsd: number | null; liquidityUsd: number | null;
  volume24hUsd: number | null; fdvUsd: number | null; change24hPct: number | null; txns24h: number | null; buys24h: number | null; sells24h: number | null;
  ageHours: number | null; flags: string[]; qualityScore: number; baseSymbol: string | null; quoteSymbol: string | null;
}
export interface FundingRow {
  venue: string; venueId: string; symbol: string; underlying: string; coinId: string | null; rwaId: string | null; price: number | null; indexPrice: number | null;
  basisPct: number | null; periodicRate: number | null; intervalHours: number | null; direction: "LONGS_PAY_SHORTS" | "SHORTS_PAY_LONGS" | "NEUTRAL" | null;
  openInterestUsd: number | null; volume24hUsd: number | null; lastTradedAt: number | null;
}
export interface PriceMap { [coingeckoId: string]: { usd: number | null; change24h: number | null; lastUpdatedAt: number | null } }
