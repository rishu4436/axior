# AXIOR capability matrix

Status labels follow spec §32. `VERIFIED_LIVE` is reserved for confirmed, authorized production execution, so **nothing in this build uses it**: AXIOR has not executed a real trade. Live *data* access is labelled `READ_ONLY`.

Last updated: 2026-12-04 (IST). The in-app copy lives at `/status` and is generated from `apps/web/src/lib/capabilities.ts`.

| Area | Capability | Status | Evidence |
|---|---|---|---|
| Market data | Crypto markets (CoinGecko `/coins/markets`) | READ_ONLY | Live keyless calls through the server proxy, cached and rate-limited. Browser test `markets: crypto table loads` |
| Market data | OHLC charts with SMA/EMA/Bollinger/RSI | READ_ONLY | `/coins/{id}/ohlc`; indicator math unit-tested (`indicators.test.ts`) |
| Market data | Solana long-tail pools (trending / new) | READ_ONLY | GeckoTerminal-backed onchain endpoints (keyless works only *without* `include`); heuristic quality flags; browser test |
| Market data | Pool Megafilter screener | BLOCKED_EXTERNAL_DEPENDENCY | Returns 401 keyless (observed 2026-12-04). Needs a CoinGecko API key |
| Market data | Derivatives tickers and funding | READ_ONLY | `/derivatives`. The funding interval is not reported, so rates are **not annualized** |
| RWA | Tokenized RWA screener | READ_ONLY | `/rwas/markets` (tokenized aggregate, labelled as such) |
| RWA | Premium/discount vs underlying | BLOCKED_EXTERNAL_DEPENDENCY | No licensed underlying equity price feed. The formula with all guards is implemented and tested (`rwaPremium`) |
| Registry | Verified Solana mint registry (19 assets) | READ_ONLY | Every mint cross-checked between CoinGecko `detail_platforms.solana` and the Jupiter Tokens API (`scripts/verify-registry.ts`) |
| Wallet | Solana wallet connect (Wallet Standard) | IMPLEMENTED_UNVERIFIED | Needs a browser extension wallet; not exercised in headless tests |
| Wallet | Wallet balances (SOL, SPL, Token-2022) | READ_ONLY | Mainnet RPC; unknown mints are flagged, never hidden |
| Live spot | Jupiter Swap V2 executable quotes | READ_ONLY | Live `/swap/v2/order`; mint and amount echo-checked; browser test `live mode fetches a real Jupiter quote` |
| Live spot | Transaction prepare, inspect and mainnet simulate | READ_ONLY | `POST /api/v1/transactions/simulate` simulated a real Jupiter tx on mainnet: err null, 186,962 CU, slot 477308443 (preview, not execution) |
| Live spot | Signing and broadcast | NOT_IMPLEMENTED | Deliberately absent. `/api/v1/transactions/send` always returns 403. The env loader refuses to boot with `MAINNET_BROADCAST_ENABLED=true` |
| Demo | Spot market and limit orders | VERIFIED_PAPER | Engine unit tests plus browser tests (market buy creates a fill and ledger entries; limit order rests and cancels) |
| Demo | Perpetuals (SOL) with TP/SL and liquidation | VERIFIED_PAPER | Engine unit tests plus browser test. Uses AXIOR assumptions, not Jupiter Perps parameters |
| Demo | Ledger, positions, PnL, reset | VERIFIED_PAPER | Append-only ledger; non-negative cash and duplicate-order invariants tested |
| Live perps | Jupiter Perps | NOT_IMPLEMENTED | Keeper-based request flow; official docs marked work-in-progress |
| Earn & borrow | Lending / yield integrations | NOT_IMPLEMENTED | Financing math only (`financing.ts`, tested) |
| Strategies | Backtesting and automation | NOT_IMPLEMENTED | Performance-metrics library only |
| Intelligence | AI assistant | NOT_IMPLEMENTED | No model provider configured |
| Persistence | Server-side Postgres persistence | IMPLEMENTED_UNVERIFIED | Schema and migration verified on PGlite (real Postgres in WASM). The app keeps the demo account in browser local storage |
| Ops | CI (typecheck, tests, build, audit, gitleaks) | IMPLEMENTED_UNVERIFIED | `.github/workflows/ci.yml`; runs once the repo is on GitHub |
| Deploy | Public deployment | NOT_IMPLEMENTED | No Vercel deploy yet, by owner instruction |
