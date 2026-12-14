import type { TicketMarket } from "../perps/PerpsTicket";

/** Reference feeds for perpetual contracts, separate from the verified spot mint registry. */
export const FUTURES_CONTRACTS = [
  { id: "sol", symbol: "SOL", coingeckoId: "solana" },
  { id: "btc", symbol: "BTC", coingeckoId: "bitcoin" },
  { id: "eth", symbol: "ETH", coingeckoId: "ethereum" },
] as const;

export type FuturesContract = (typeof FUTURES_CONTRACTS)[number];

export function futuresContract(symbol: string | null) {
  return FUTURES_CONTRACTS.find((c) => c.symbol === symbol?.toUpperCase()) ?? FUTURES_CONTRACTS[0];
}

/** Client view of the public market snapshot, including only fields rendered in futures. */
export interface PerpMarket extends TicketMarket {
  volume24hUsd: string | null;
  rateCheck: "MATCH" | "MISMATCH" | "API_UNAVAILABLE";
}

export interface PerpSnapshot {
  markets: PerpMarket[];
  fetchedAt: number;
}
