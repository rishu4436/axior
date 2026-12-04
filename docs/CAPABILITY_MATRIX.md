# AXIOR capability matrix

Status labels follow spec §32. `VERIFIED_LIVE` is reserved for confirmed, authorized production execution, so **nothing in this build uses it**: AXIOR has not executed a real trade. Live *data* access is labelled `READ_ONLY`.

Last updated: 2026-12-04, 14:40 IST (Asia/Calcutta). The in-app copy lives at `/status` and is generated from `apps/web/src/lib/capabilities.ts`.

| Area | Capability | Status | Evidence |
|---|---|---|---|
| Market data | Crypto markets (CoinGecko `/coins/markets`) | READ_ONLY | Live keyless calls through the server proxy, cached and rate-limited. Browser test `markets: crypto table loads` |
| Market data | OHLC charts with SMA/EMA/Bollinger/RSI | READ_ONLY | `/coins/{id}/ohlc`; indicator math unit-tested (`indicators.test.ts`) |
| Market data | Solana long-tail pools (trending / new) | READ_ONLY | Pro key (2026-12-04): `/onchain/networks/solana/{trending,new}_pools` with `include=base_token,quote_token,dex` returns 200 and `included` token metadata (28 related records for 20 pools). Keyless still works only without `include`. |
| Market data | Pool Megafilter screener | READ_ONLY | Pro key (2026-12-04): `GET /onchain/pools/megafilter?networks=solana` returns 200, 20 pools; with `include=` also returns 28 included records. Surfaced as the default Long-tail source. CoinGecko honeypot / GT-score checks are **not supported for Solana**; AXIOR still shows heuristic flags only. |
| Market data | Derivatives tickers and funding | READ_ONLY | `/derivatives`. The funding interval is not reported, so rates are **not annualized** |
| RWA | Tokenized RWA screener | READ_ONLY | `/rwas/markets` (tokenized aggregate, labelled as such) |
| RWA | Premium/discount vs underlying | BLOCKED_EXTERNAL_DEPENDENCY | No licensed underlying equity price feed. The formula with all guards is implemented and tested (`rwaPremium`) |
| Registry | Verified Solana mint registry (19 entries: 17 tradable base assets + USDC/USDT quote assets) | READ_ONLY | Every mint cross-checked between CoinGecko `detail_platforms.solana` and the Jupiter Tokens API (`scripts/verify-registry.ts`) |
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
| Ops | CI (typecheck, tests, build, audit, gitleaks) | READ_ONLY | `.github/workflows/ci.yml` runs on every push/PR on GitHub (verify + secrets jobs green) |
| Deploy | Public deployment | READ_ONLY | Vercel project `axior`, production https://axior-app.vercel.app, GitHub-linked (push to main deploys production). Deployed commit visible in the rail footer and `/api/v1/version` |
