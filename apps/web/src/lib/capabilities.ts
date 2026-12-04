import type { CapStatus } from "@/components/ui";

export interface Capability { area: string; name: string; status: CapStatus; evidence: string }

/** Single source for the in-app status page. Mirrors docs/CAPABILITY_MATRIX.md. */
export const CAPABILITIES: Capability[] = [
  { area: "Market data", name: "Crypto markets (CoinGecko coins/markets)", status: "READ_ONLY", evidence: "Live keyless calls via server proxy; cached + rate-limited" },
  { area: "Market data", name: "OHLC charts with SMA/EMA/BB/RSI", status: "READ_ONLY", evidence: "CoinGecko /coins/{id}/ohlc; indicators unit-tested" },
  { area: "Market data", name: "Solana long-tail pools (trending/new)", status: "READ_ONLY", evidence: "Pro key: /onchain/networks/solana/{trending,new}_pools with include= returns 200 and included token metadata" },
  { area: "Market data", name: "Megafilter pool screener", status: "READ_ONLY", evidence: "Pro key: GET /onchain/pools/megafilter?networks=solana 200, 20 pools + included; Solana honeypot checks unsupported" },
  { area: "Market data", name: "Derivatives tickers & funding", status: "READ_ONLY", evidence: "CoinGecko /derivatives; funding interval not reported, so not annualized" },
  { area: "RWA", name: "Tokenized RWA screener", status: "READ_ONLY", evidence: "CoinGecko /rwas/markets (tokenized aggregate)" },
  { area: "RWA", name: "Premium/discount vs underlying", status: "BLOCKED_EXTERNAL_DEPENDENCY", evidence: "No licensed underlying equity price feed configured; formula implemented + tested" },
  { area: "Registry", name: "Verified Solana mint registry (19 entries: 17 tradable + USDC/USDT quote)", status: "READ_ONLY", evidence: "Cross-checked CoinGecko platforms vs Jupiter Tokens API" },
  { area: "Wallet", name: "Solana wallet connect (Wallet Standard)", status: "IMPLEMENTED_UNVERIFIED", evidence: "Needs a browser extension; not exercised in headless tests" },
  { area: "Wallet", name: "Wallet balances (SOL, SPL, Token-2022)", status: "READ_ONLY", evidence: "Mainnet RPC getTokenAccountsByOwner; unknown mints flagged" },
  { area: "Live spot", name: "Jupiter Swap V2 executable quotes", status: "READ_ONLY", evidence: "Live /swap/v2/order; mint/amount echo-checked" },
  { area: "Live spot", name: "Transaction prepare, inspect & mainnet simulate", status: "READ_ONLY", evidence: "Via /api/v1/transactions/simulate: real Jupiter tx simulated on mainnet, err null, 186,962 CU (preview, not execution)" },
  { area: "Live spot", name: "Signing and broadcast", status: "NOT_IMPLEMENTED", evidence: "Deliberately absent; /transactions/send returns 403" },
  { area: "Demo", name: "Demo spot market & limit orders", status: "VERIFIED_PAPER", evidence: "Engine unit tests + browser test; CoinGecko reference prices" },
  { area: "Demo", name: "Demo perpetuals (SOL) with TP/SL & liquidation", status: "VERIFIED_PAPER", evidence: "Engine unit tests; AXIOR assumptions, not Jupiter Perps params" },
  { area: "Demo", name: "Ledger, positions, PnL, reset", status: "VERIFIED_PAPER", evidence: "Append-only ledger; non-negative cash invariant tested" },
  { area: "Live perps", name: "Jupiter Perps", status: "NOT_IMPLEMENTED", evidence: "Keeper-based request flow; docs marked WIP" },
  { area: "Earn & borrow", name: "Lending / yield integrations", status: "NOT_IMPLEMENTED", evidence: "Financing math implemented + tested only" },
  { area: "Strategies", name: "Backtesting & automation", status: "NOT_IMPLEMENTED", evidence: "Performance metrics library only" },
  { area: "Intelligence", name: "AI assistant", status: "NOT_IMPLEMENTED", evidence: "No model provider configured" },
  { area: "Persistence", name: "Server-side Postgres persistence", status: "IMPLEMENTED_UNVERIFIED", evidence: "Schema + migration verified on PGlite; app uses local storage for demo" },
  { area: "Deploy", name: "Public deployment (Vercel, GitHub-linked)", status: "READ_ONLY", evidence: "https://axior-app.vercel.app; deployed commit shown in rail footer + /api/v1/version" },
];
