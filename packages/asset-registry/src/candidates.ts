import type { InstrumentCategory } from "./types";

/**
 * Candidate assets to verify. `expectedMint` is optional: when given it must
 * match BOTH CoinGecko's Solana platform address and Jupiter's token record;
 * when omitted (xStocks) the mint is taken from CoinGecko and must be
 * confirmed by Jupiter. Nothing here is trusted until scripts/verify-registry.ts
 * writes a VERIFIED record.
 */
export interface Candidate {
  id: string;
  coingeckoId: string;
  expectedMint?: string;
  categories: InstrumentCategory[];
  coingeckoRwaId?: string;
  issuerId?: string;
  underlying?: string;
}

export const CANDIDATES: Candidate[] = [
  { id: "sol", coingeckoId: "solana", expectedMint: "So11111111111111111111111111111111111111112", categories: ["NATIVE", "WRAPPED"] },
  { id: "usdc", coingeckoId: "usd-coin", expectedMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", categories: ["SPL_TOKEN", "STABLECOIN"] },
  { id: "usdt", coingeckoId: "tether", expectedMint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", categories: ["SPL_TOKEN", "STABLECOIN"] },
  { id: "jup", coingeckoId: "jupiter-exchange-solana", expectedMint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", categories: ["SPL_TOKEN"] },
  { id: "bonk", coingeckoId: "bonk", expectedMint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", categories: ["SPL_TOKEN"] },
  { id: "jto", coingeckoId: "jito-governance-token", expectedMint: "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL", categories: ["SPL_TOKEN"] },
  { id: "pyth", coingeckoId: "pyth-network", expectedMint: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3", categories: ["SPL_TOKEN"] },
  { id: "ray", coingeckoId: "raydium", expectedMint: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R", categories: ["SPL_TOKEN"] },
  { id: "wif", coingeckoId: "dogwifcoin", expectedMint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", categories: ["SPL_TOKEN"] },
  { id: "jitosol", coingeckoId: "jito-staked-sol", expectedMint: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", categories: ["SPL_TOKEN", "YIELD_BEARING"] },
  { id: "msol", coingeckoId: "msol", expectedMint: "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So", categories: ["SPL_TOKEN", "YIELD_BEARING"] },
  { id: "nvdax", coingeckoId: "nvidia-xstock", categories: ["TOKEN_2022", "TOKENIZED_SECURITY"], coingeckoRwaId: "nvidia", issuerId: "backed-finance", underlying: "NASDAQ:NVDA" },
  { id: "tslax", coingeckoId: "tesla-xstock", categories: ["TOKEN_2022", "TOKENIZED_SECURITY"], coingeckoRwaId: "tesla", issuerId: "backed-finance", underlying: "NASDAQ:TSLA" },
  { id: "aaplx", coingeckoId: "apple-xstock", categories: ["TOKEN_2022", "TOKENIZED_SECURITY"], coingeckoRwaId: "apple", issuerId: "backed-finance", underlying: "NASDAQ:AAPL" },
  { id: "spyx", coingeckoId: "sp500-xstock", categories: ["TOKEN_2022", "TOKENIZED_SECURITY"], issuerId: "backed-finance", underlying: "NYSEARCA:SPY" },
  { id: "qqqx", coingeckoId: "nasdaq-xstock", categories: ["TOKEN_2022", "TOKENIZED_SECURITY"], issuerId: "backed-finance", underlying: "NASDAQ:QQQ" },
  { id: "googlx", coingeckoId: "alphabet-xstock", categories: ["TOKEN_2022", "TOKENIZED_SECURITY"], coingeckoRwaId: "alphabet", issuerId: "backed-finance", underlying: "NASDAQ:GOOGL" },
  { id: "msftx", coingeckoId: "microsoft-xstock", categories: ["TOKEN_2022", "TOKENIZED_SECURITY"], coingeckoRwaId: "microsoft", issuerId: "backed-finance", underlying: "NASDAQ:MSFT" },
  { id: "coinx", coingeckoId: "coinbase-xstock", categories: ["TOKEN_2022", "TOKENIZED_SECURITY"], coingeckoRwaId: "coinbase", issuerId: "backed-finance", underlying: "NASDAQ:COIN" },
];
