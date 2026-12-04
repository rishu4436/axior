# AXIOR capability matrix

Status labels follow spec §32. `VERIFIED_LIVE` is reserved for confirmed, authorized production execution, so **nothing in this build uses it**: AXIOR has not executed a real trade. Live *data* access is labelled `READ_ONLY`.

Last updated: 2026-12-04, 16:40 IST (Asia/Calcutta). The in-app copy lives at `/status` and is generated from `apps/web/src/lib/capabilities.ts`.

| Area | Capability | Status | Evidence |
|---|---|---|---|
| Market data | Crypto markets (CoinGecko `/coins/markets`) | READ_ONLY | Live keyless calls through the server proxy, cached and rate-limited. Browser test `markets: crypto table loads` |
| Market data | OHLC charts with SMA/EMA/Bollinger/RSI | READ_ONLY | `/coins/{id}/ohlc`; indicator math unit-tested (`indicators.test.ts`) |
| Market data | Solana long-tail pools (trending / new) | READ_ONLY | Pro key (2026-12-04): `/onchain/networks/solana/{trending,new}_pools` with `include=base_token,quote_token,dex` returns 200 and `included` token metadata (28 related records for 20 pools). Keyless still works only without `include`. |
| Market data | Pool Megafilter screener | READ_ONLY | Pro key (2026-12-04): `GET /onchain/pools/megafilter?networks=solana` returns 200, 20 pools; with `include=` also returns 28 included records. Surfaced as the default Long-tail source. CoinGecko honeypot / GT-score checks are **not supported for Solana**; AXIOR still shows heuristic flags only. |
| Market data | Derivatives tickers and funding | READ_ONLY | `/derivatives`. The funding interval is not reported, so rates are **not annualized** |
| RWA | Tokenized RWA screener | READ_ONLY | `/rwas/markets` (tokenized aggregate, labelled as such) |
| RWA | Issuer intelligence and on-chain controls | READ_ONLY | `/api/v1/rwa/intelligence`: sourced issuer profile (Backed Assets (JE) Limited) and Token-2022 mint state (mint/freeze authority, permanent delegate, pausable, transfer hook, ScaledUiAmount multiplier); decoder unit-tested on a captured NVDAx mint |
| RWA | xStock collateral discovery and capacity | READ_ONLY | Live Jupiter Lend vaults and Kamino xStocks reserves; 6 of 8 registry xStocks are accepted collateral (MSFTx, COINx are not, 2026-12-04); capacity/health in Earn & Borrow; NVDAx collateral lifecycle VERIFIED_FORK |
| RWA | Premium/discount vs underlying | BLOCKED_EXTERNAL_DEPENDENCY | Pipeline implemented: reference per token = Pyth `Equity.US.<T>/USD` × the mint's shares-per-token multiplier, token price = Pyth `Crypto.<T>X/USD`, each ≤ 15 min old and ≤ 5 min apart (`assessTrackerPremium`, tested). Blocked because Pyth Hermes now returns 401 without an API key and the public on-chain equity push accounts were last updated 83–112 days ago. Enabling needs a Pyth Pro/Hermes key (owner decision) or resumed on-chain pushes |
| Registry | Verified Solana mint registry (19 entries: 17 tradable base assets + USDC/USDT quote assets) | READ_ONLY | Every mint cross-checked between CoinGecko `detail_platforms.solana` and the Jupiter Tokens API (`scripts/verify-registry.ts`) |
| Wallet | Solana wallet connect (Wallet Standard) | VERIFIED_FORK | A headless Wallet Standard test wallet (`tests/fork/test-wallet.ts`, key held in Node, local test keypair) connects through the real wallet-adapter UI and signs; transactions settle on a local Surfpool fork. A real browser extension (Phantom, Solflare) needs a desktop browser and has **not** been tested |
| Wallet | Wallet balances (SOL, SPL, Token-2022) | READ_ONLY | Mainnet RPC; unknown mints are flagged, never hidden |
| Live spot | Jupiter Swap V2 executable quotes | READ_ONLY | Live `/swap/v2/order`; mint and amount echo-checked; browser test `live mode fetches a real Jupiter quote` |
| Live spot | Transaction prepare, inspect and mainnet simulate | READ_ONLY | `POST /api/v1/transactions/simulate` simulated a real Jupiter tx on mainnet: err null, 186,962 CU, slot 477308443 (preview, not execution) |
| Live spot | Full lifecycle on a local fork | VERIFIED_FORK | Quote → prepare (`/build` + on-chain ALTs + target blockhash) → semantic inspection → balance-diff simulation → authorize → wallet sign → fork submit → confirm → reconcile → receipt. Evidence: `docs/evidence/fork/swap-{sol-usdc,usdc-jup,usdc-nvdax}.json`, browser run `browser-wallet-standard-run.json` |
| Live spot | Mainnet signing and broadcast | NOT_IMPLEMENTED | Disabled by policy. Mainnet prepares are simulation-only; `/api/v1/execution/submit` returns 403 for mainnet; `/api/v1/transactions/send` returns 403; broadcast flags stay false |
| Demo | Spot market and limit orders | VERIFIED_PAPER | Engine unit tests plus browser tests (market buy creates a fill and ledger entries; limit order rests and cancels) |
| Demo | Perpetuals (SOL) with TP/SL and liquidation | VERIFIED_PAPER | Engine unit tests plus browser test. Uses AXIOR assumptions, not Jupiter Perps parameters |
| Demo | Ledger, positions, PnL, reset | VERIFIED_PAPER | Append-only ledger; non-negative cash and duplicate-order invariants tested |
| Live perps | Jupiter Perps market discovery (fees, hourly borrow rates, utilization, leverage limits, liquidity) | READ_ONLY | Custody accounts decoded on-chain; derived borrow rates match perps-api pool-info within its display precision (unit tests on captured accounts). `/api/v1/perps/markets` |
| Live perps | Request preparation, inspection, mainnet simulation | READ_ONLY | v2 `/positions/increase` built for a funded wallet, inspected (Jupiter Perpetuals, SPL Token, ATA, Compute Budget) and simulated on mainnet: err null, ~233k CU. Never submitted |
| Live perps | Settlement reconciliation of executed fills | READ_ONLY | A real keeper fill reproduced to the cent (base fee, linear impact, fee sum); on-chain tx confirmed with the keeper signer; docs liquidation formula brackets an actual liquidation fill |
| Live perps | Perps execution (open/close) on fork or mainnet | BLOCKED_EXTERNAL_DEPENDENCY | API transactions need Jupiter's keeper (pre-signed) and executor (added only by Jupiter's execute endpoint) signatures. Keepers do not serve a local Surfpool fork; mainnet broadcast disabled |
| True cost | True Cost Engine V2: spot vs Jupiter Lend vs Jupiter Perps, 1/7/30/90 days | READ_ONLY | Engine unit-tested (exact decimals, unknown funding interval → unavailable, estimates and actuals are separate types). Live inputs via `/api/v1/cost/compare`; shown in the terminal, Funding and Portfolio |
| Earn & borrow | Jupiter Lend + Kamino markets | READ_ONLY | `/api/v1/lending/markets`: Jupiter Lend vaults/Earn and Kamino main + xStocks reserves; unit conversions tested on captured responses (`packages/lending/src/lending.test.ts`); browser test `earn & borrow` |
| Earn & borrow | Jupiter Lend Earn + Borrow transactions | VERIFIED_FORK | Earn supply/withdraw and vault 80 (NVDAx→USDC) open/borrow/repay/close executed on Surfpool (CLI + browser). See `docs/LENDING.md`. Mainnet: simulate-only |
| Earn & borrow | Kamino transactions; Project 0 | NOT_IMPLEMENTED | Kamino read-only (KTX API verified, needs an ALT-program policy); Project 0 SDK investigated only |
| Strategies | Backtesting and automation | NOT_IMPLEMENTED | Performance-metrics library only |
| Intelligence | AI assistant | NOT_IMPLEMENTED | No model provider configured |
| Persistence | Server-side Postgres persistence | IMPLEMENTED_UNVERIFIED | Schema and migration verified on PGlite (real Postgres in WASM). The app keeps the demo account in browser local storage |
| Ops | CI (typecheck, tests, build, audit, gitleaks) | READ_ONLY | `.github/workflows/ci.yml` runs on every push/PR on GitHub (verify + secrets jobs green) |
| Deploy | Public deployment | READ_ONLY | Vercel project `axior`, production https://axior-app.vercel.app, GitHub-linked (push to main deploys production). Deployed commit visible in the rail footer and `/api/v1/version` |
