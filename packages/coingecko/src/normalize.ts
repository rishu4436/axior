import type { DerivativeTicker, OnchainPool } from "./endpoints";

export interface NormalizedFunding {
  venue: string;
  venueId: string;
  symbol: string;
  underlying: string;
  coinId: string | null;
  rwaId: string | null;
  price: number | null;
  indexPrice: number | null;
  /** Basis % as reported by CoinGecko. */
  basisPct: number | null;
  /** Funding as a FRACTION per period (CoinGecko reports percent; 0.01 => 0.0001). null = unknown, never zero-filled. */
  periodicRate: number | null;
  /** CoinGecko does not report the interval; null means unknown, so we do not annualize. */
  intervalHours: number | null;
  direction: "LONGS_PAY_SHORTS" | "SHORTS_PAY_LONGS" | "NEUTRAL" | null;
  openInterestUsd: number | null;
  volume24hUsd: number | null;
  lastTradedAt: number | null;
  source: "coingecko:/derivatives";
}

export function normalizeDerivative(t: DerivativeTicker): NormalizedFunding {
  const rate = typeof t.funding_rate === "number" && Number.isFinite(t.funding_rate) ? t.funding_rate / 100 : null;
  const price = Number(t.price);
  return {
    venue: t.market,
    venueId: t.exchange_id,
    symbol: t.symbol,
    underlying: t.index_id,
    coinId: t.coin_id,
    rwaId: t.rwa_id,
    price: Number.isFinite(price) ? price : null,
    indexPrice: t.index ?? null,
    basisPct: t.basis ?? null,
    periodicRate: rate,
    intervalHours: null,
    direction: rate === null ? null : rate === 0 ? "NEUTRAL" : rate > 0 ? "LONGS_PAY_SHORTS" : "SHORTS_PAY_LONGS",
    openInterestUsd: t.open_interest ?? null,
    volume24hUsd: t.volume_24h ?? null,
    lastTradedAt: t.last_traded_at ? t.last_traded_at * 1000 : null,
    source: "coingecko:/derivatives",
  };
}

export interface LongTailPool {
  poolAddress: string;
  name: string;
  dex: string;
  baseTokenAddress: string;
  quoteTokenAddress: string;
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  fdvUsd: number | null;
  change24hPct: number | null;
  txns24h: number | null;
  buys24h: number | null;
  sells24h: number | null;
  ageHours: number | null;
  /** Heuristic market-quality flags. NOT a safety rating. */
  flags: string[];
  qualityScore: number;
}

const num = (v: string | null | undefined): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Long-tail market-quality assessment (spec §8.2). Produces transparent
 * flags + a 0–100 heuristic score from liquidity, activity, volatility and age.
 * Indexing by CoinGecko is never treated as a safety signal.
 */
export function assessPool(p: OnchainPool, now = Date.now()): LongTailPool {
  const a = p.attributes;
  const liq = num(a.reserve_in_usd);
  const vol = num(a.volume_usd?.h24);
  const ch = num(a.price_change_percentage?.h24);
  const tx = a.transactions?.h24;
  const created = a.pool_created_at ? Date.parse(a.pool_created_at) : NaN;
  const ageHours = Number.isFinite(created) ? (now - created) / 3_600_000 : null;
  const flags: string[] = [];
  let score = 50;
  if (liq === null) flags.push("Liquidity unknown");
  else if (liq < 10_000) { flags.push("Very low liquidity (<$10k)"); score -= 30; }
  else if (liq < 100_000) { flags.push("Low liquidity (<$100k)"); score -= 10; }
  else if (liq > 1_000_000) score += 15;
  if (vol !== null && liq !== null && liq > 0) {
    const turnover = vol / liq;
    if (turnover > 50) { flags.push("Volume ≫ liquidity (possible wash/volatile)"); score -= 15; }
    else if (turnover > 0.2) score += 10;
  }
  if (ch !== null && Math.abs(ch) > 50) { flags.push("Extreme 24h price move (>50%)"); score -= 15; }
  if (ageHours !== null && ageHours < 24) { flags.push("Pool younger than 24h"); score -= 15; }
  const buys = tx?.buys ?? null;
  const sells = tx?.sells ?? null;
  if (buys !== null && sells !== null && buys + sells > 0) {
    const ratio = sells / (buys + sells);
    if (ratio < 0.05) { flags.push("Almost no sells (possible honeypot pattern)"); score -= 25; }
  }
  flags.push("Security data not verified");
  return {
    poolAddress: a.address,
    name: a.name,
    dex: p.relationships?.dex?.data?.id ?? "unknown",
    baseTokenAddress: (p.relationships?.base_token?.data?.id ?? "").replace(/^solana_/, ""),
    quoteTokenAddress: (p.relationships?.quote_token?.data?.id ?? "").replace(/^solana_/, ""),
    priceUsd: num(a.base_token_price_usd),
    liquidityUsd: liq,
    volume24hUsd: vol,
    fdvUsd: num(a.fdv_usd),
    change24hPct: ch,
    txns24h: buys !== null && sells !== null ? buys + sells : null,
    buys24h: buys,
    sells24h: sells,
    ageHours,
    flags,
    qualityScore: Math.max(0, Math.min(100, score)),
  };
}
