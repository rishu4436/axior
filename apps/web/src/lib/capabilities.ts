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
  { area: "RWA", name: "Issuer intelligence + on-chain Token-2022 controls", status: "READ_ONLY", evidence: "Sourced issuer profile; mint authority, freeze, permanent delegate, pausable, ScaledUiAmount multiplier decoded from the mint (unit-tested on captured account)" },
  { area: "RWA", name: "xStock collateral discovery and capacity", status: "READ_ONLY", evidence: "Jupiter Lend vaults + Kamino xStocks market from live APIs; capacity math in Earn & Borrow; NVDAx collateral borrow VERIFIED_FORK" },
  { area: "RWA", name: "Premium/discount vs underlying", status: "BLOCKED_EXTERNAL_DEPENDENCY", evidence: "Pipeline built (Pyth equity × mint multiplier, freshness-gated). Pyth Hermes returns 401 without a key; on-chain Pyth equity push accounts last updated 83–112 days ago, so no premium is shown" },
  { area: "Registry", name: "Verified Solana mint registry (19 entries: 17 tradable + USDC/USDT quote)", status: "READ_ONLY", evidence: "Cross-checked CoinGecko platforms vs Jupiter Tokens API" },
  { area: "Wallet", name: "Solana wallet connect (Wallet Standard)", status: "VERIFIED_FORK", evidence: "Headless Wallet Standard test wallet connects and signs in Playwright against a local Surfpool fork; a real extension (Phantom etc.) needs a desktop browser and is untested" },
  { area: "Wallet", name: "Wallet balances (SOL, SPL, Token-2022)", status: "READ_ONLY", evidence: "Mainnet RPC getTokenAccountsByOwner; unknown mints flagged" },
  { area: "Live spot", name: "Jupiter Swap V2 executable quotes", status: "READ_ONLY", evidence: "Live /swap/v2/order; mint/amount echo-checked" },
  { area: "Live spot", name: "Transaction prepare, inspect & mainnet simulate", status: "READ_ONLY", evidence: "Via /api/v1/transactions/simulate: real Jupiter tx simulated on mainnet, err null, 186,962 CU (preview, not execution)" },
  { area: "Live spot", name: "Full lifecycle on a local fork (quote → … → receipt)", status: "VERIFIED_FORK", evidence: "Surfpool fork: SOL→USDC, USDC→JUP, USDC→NVDAx executed and reconciled (docs/evidence/fork/swap-*.json); semantic inspection with on-chain ALT verification" },
  { area: "Live spot", name: "Mainnet signing and broadcast", status: "NOT_IMPLEMENTED", evidence: "Disabled by policy: mainnet prepares are simulation-only, submit returns 403, broadcast flags stay false" },
  { area: "Demo", name: "Demo spot market & limit orders", status: "VERIFIED_PAPER", evidence: "Engine unit tests + browser test; CoinGecko reference prices" },
  { area: "Demo", name: "Demo perpetuals (SOL) with TP/SL & liquidation", status: "VERIFIED_PAPER", evidence: "Engine unit tests; AXIOR margin assumptions; borrow fee accrues hourly at the live Jupiter Perps SOL rate (docs/DEMO.md)" },
  { area: "Demo", name: "Simulated lending, borrowing & leveraged spot", status: "VERIFIED_PAPER", evidence: "Jupiter Lend vault snapshot params; simple interest/yield, tick liquidation without look-ahead; 21 engine tests + browser test" },
  { area: "Demo", name: "Ledger, positions, PnL, reset", status: "VERIFIED_PAPER", evidence: "Append-only ledger; non-negative cash invariant tested" },
  { area: "Live perps", name: "Jupiter Perps market discovery (fees, borrow rates, utilization, leverage limits, liquidity)", status: "READ_ONLY", evidence: "Custody accounts decoded on-chain; derived hourly borrow rates match perps-api pool-info (unit-tested on captured accounts; /api/v1/perps/markets)" },
  { area: "Live perps", name: "Jupiter Perps request preparation, inspection, mainnet simulation", status: "READ_ONLY", evidence: "v2 /positions/increase built for a funded wallet, inspected and simulated on mainnet (err null, ~233k CU). Never submitted: needs Jupiter executor co-signature" },
  { area: "Live perps", name: "Settlement reconciliation of executed fills", status: "READ_ONLY", evidence: "Real keeper fill: base fee, linear impact fee, fee sum reproduced to the cent; on-chain tx confirmed with keeper signer; liquidation formula brackets the actual liquidation fill" },
  { area: "Live perps", name: "Perps execution (open/close on a fork or mainnet)", status: "BLOCKED_EXTERNAL_DEPENDENCY", evidence: "Requests need Jupiter's keeper + executor signatures; keepers do not run against a local Surfpool fork, and mainnet broadcast is disabled" },
  { area: "True cost", name: "True Cost Engine V2: spot vs Jupiter Lend vs Jupiter Perps, 1/7/30/90-day projections", status: "READ_ONLY", evidence: "Engine unit-tested (exact decimal math, no assumed funding interval, estimates vs actuals separated); live inputs via /api/v1/cost/compare; in the terminal, Funding and Portfolio" },
  { area: "Earn & borrow", name: "Jupiter Lend + Kamino markets (rates, LTV, liquidation LTV, liquidity)", status: "READ_ONLY", evidence: "Live protocol APIs, units unit-tested on captured responses (/api/v1/lending/markets)" },
  { area: "Earn & borrow", name: "Jupiter Lend Earn supply/withdraw, Borrow open/repay/withdraw/close", status: "VERIFIED_FORK", evidence: "Surfpool fork via CLI and browser Wallet Standard wallet (docs/evidence/fork/jupiter-lend.json, browser-jupiter-lend-run.json); mainnet simulate-only" },
  { area: "Earn & borrow", name: "Kamino transactions; Project 0", status: "NOT_IMPLEMENTED", evidence: "Kamino read-only; Project 0 SDK investigated (docs/LENDING.md)" },
  { area: "Strategies", name: "Backtesting & automation", status: "NOT_IMPLEMENTED", evidence: "Performance metrics library only" },
  { area: "Intelligence", name: "AI assistant", status: "NOT_IMPLEMENTED", evidence: "No model provider configured" },
  { area: "Persistence", name: "Server-side Postgres persistence", status: "IMPLEMENTED_UNVERIFIED", evidence: "Schema + migration verified on PGlite; app uses local storage for demo" },
  { area: "Deploy", name: "Public deployment (Vercel, GitHub-linked)", status: "READ_ONLY", evidence: "https://axior-app.vercel.app; deployed commit shown in rail footer + /api/v1/version" },
];
