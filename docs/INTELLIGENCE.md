# AXIOR Intelligence

Read-only, deterministic market and portfolio intelligence on top of the audited CoinGecko Pro capabilities
(`docs/COINGECKO_CAPABILITY_AUDIT.md`) and free public sources. Owner authorization: `docs/INTELLIGENCE_AUTHORIZATION.md`.

**Principles.** Every finding is an evidence envelope (source, endpoint, fetch time, source timestamp, methodology, availability,
caveats). Nothing is fabricated: a missing value is an explicit availability state, never zero. Intelligence never trades, signs, sends
or simulates transactions, and it is never a required step before a trade. Labels such as "smart money" are applied only where a
reliable source provides them; an unlabelled wallet is "unknown", not "individual". Nothing here is a trading signal.

## Phase 1: data infrastructure

### Typed endpoint wrappers (`packages/coingecko/src/intel.ts`)
`createIntelEndpoints(client)` wraps every endpoint the audit verified (coin full/tickers/supply breakdown/OHLC range, megafilter,
gainers/losers, new listings, global + market-cap chart, Fear & Greed, news, insights, on-chain token/pools/price/trades/top
traders/top holders/holders chart/liquidity events/OHLCV, trending search pools, on-chain categories, pools megafilter, wallet
balances/PnL/trades/transfers, derivatives underlyings, RWA tickers/chart/issuer/list, `/key`). Each wrapper:

- uses the **shared** `CoinGeckoClient` (same base URL, key header, TTL cache, per-instance limiter, error policy);
- has an endpoint-specific TTL (`IntelTTL`, 30 s for trades up to 24 h for issuer metadata);
- validates the response with a loose zod schema; a shape change raises `SCHEMA_MISMATCH` instead of rendering garbage;
- carries a priority: **P0** user-blocking/accounting, **P1** user-initiated research, **P2** background collection.

### Failure classes
`CgErrorCode`: `PLAN_RESTRICTED` (entitlement), `AUTH_FAILURE` (401/403 with CoinGecko key error codes while a key is present),
`NOT_FOUND`, `BAD_REQUEST` (including "not tracked" → `ASSET_UNSUPPORTED`), `RATE_LIMITED`, `UPSTREAM`, `NETWORK`, `LOCAL_BUDGET`,
`BUDGET` (credit gate deferred the call), `SCHEMA_MISMATCH`. `availabilityFromError()` maps them onto the finding availability states
`ENTITLEMENT_DENIED`, `AUTH_FAILURE`, `ASSET_UNSUPPORTED`, `INVALID_PARAM`, `TEMPORARY_UNAVAILABLE`, `BUDGET_DEFERRED`,
`SCHEMA_MISMATCH`; empty-but-successful responses are `EMPTY`. HTTP mapping in `respond.ts`: BUDGET → 429, NOT_FOUND → 404, AUTH_FAILURE → 503.

### Evidence envelopes (`packages/intelligence/src/envelope.ts`)
`finding()` produces a `Finding` whose id is a stable FNV-1a hash of (kind, subject, method, value, sources) so identical inputs give
identical ids and the same JSON (`stableStringify`). `unavailable()` produces the same envelope with a null value and a reason.

### Capability detection (`capabilities.ts`)
A static table of every intelligence capability with the minimum CoinGecko tier, the audit result and coverage notes (e.g. BONK top
traders 404, liquidity events only on PumpSwap / Meteora DAMM v2, Solana honeypot "unknown", supply charts Enterprise-only, no funding
history). `detectCapabilities(plan)` resolves what the running deployment can call. `GET /api/v1/intelligence/capabilities` exposes it.

### Credit management (`credits.ts`, `kv.ts`)
Budget: 500,000 credits/month observed, routine ceiling 350,000, reserve 150,000, 400 req/min global ceiling (plan: 500).
`CreditLedger` records every upstream call by month, day, endpoint, priority and status; it forecasts the month from the daily average
and raises alerts at 50/75/90/100 % of the routine budget. Gate:

| Priority | Allowed while |
|---|---|
| P0 | provider remaining ≥ 2,000 and month < monthly − 2,000 |
| P1 | month < routine budget (350k) |
| P2 | month < 90 % of routine **and** today ≤ the daily pace (routine × background share ÷ days in month) |

A denied call returns `BUDGET` and serves stale cache if any (graceful degradation). Provider truth is synced from `/key` at most every
10 minutes (`GET /api/v1/usage`). Distributed state uses a pluggable `KvStore`: **Upstash Redis REST** (`KV_REST_API_*` or
`UPSTASH_REDIS_REST_*`), else **Postgres** (`POSTGRES_URL`/`DATABASE_URL`, table `intel_kv`), else **memory** (per instance, flagged in
the snapshot as non-distributed). Shared cache and the global per-minute limiter are only enabled when the store is distributed.

### Time series (`timeseries.ts`)
`ObservationStore` (memory or Postgres table `intel_observations`, unique on series + venue + subject + observed_at) stores funding,
borrow-rate, OI, supply and liquidity snapshots. Venues are never mixed; `coverage()` returns first/last observation and count so the
UI can show the start date of self-collected history.

### Provisioning status (Vercel project `axior`, checked 2026-12-05)
No storage integration, `DATABASE_URL`, KV or `CRON_SECRET` is configured, and `COINGECKO_API_KEY` exists in **Production only**.
Until the owner provisions storage, credit accounting and collection run in memory per instance and say so. See the final report for
the exact owner actions.

### Read-only enforcement
`tests/security/intelligence-readonly.test.ts` walks the static import graph from every intelligence entry point
(`packages/intelligence`, `server/intel`, `/api/v1/intelligence`, `/api/cron`, `components/intel`, `app/intelligence`) and fails if it reaches
transaction modules (`@axior/solana` root, lifecycle/assemble/fork/jupiter/rpc, `@axior/lending` root, `server/execution|jupiter|perps|lending|rwa-intel`)
or any file containing sign/send/simulate identifiers. Intelligence reads Solana through `@axior/solana/read`, whose `readRpc` refuses any
method outside a query allow-list at runtime, and `@axior/solana/token2022` for mint decoding.

### Fixtures
`packages/intelligence/src/__fixtures__/cg/*.json`: 48 sanitized captures (key scrubbed and asserted absent; long arrays trimmed) taken
2026-12-05 ~14:07 IST with `scripts/capture-intel-fixtures.ts` (49 calls). Error captures are kept as fixtures too (BONK top traders 404,
liquidity events on an unsupported DEX 404).

### WebSocket streaming test (bounded, 2026-12-05 14:11–14:17 IST)
Cap declared in `scripts/coingecko-ws-test.ts` before running: ≤ 2,000 credits (20,000 responses) and ≤ 10 minutes. Evidence:
`docs/evidence/coingecko/websocket-test.json`.

| Item | Result |
|---|---|
| Channels | CGSimplePrice (C1) bitcoin/solana/bonk; OnchainTrade (G2) Bonk/SOL pool `5zpyut…uyA9` |
| Real channel messages | 126 (C1 104: bitcoin 35, solana 36, bonk 33; G2 22 real swaps with tx hash, block number, side, USD volume) |
| Timestamps | C1 `t` in seconds, G2 `t` in milliseconds. Delivery lag vs source time: C1 p50 1.1 s / p95 5.4 s; G2 p50 14.1 s / p95 56.9 s (trade → message) |
| Reconnect | Deliberate close after 150 s, 1.5 s backoff, new connection, resubscribe confirmed (`code 2000`), messages resumed |
| `/key` | 725 → 748 (+23) over 6.5 minutes. Expected at 0.1 credit/response: 12.6. The counter also includes concurrent production traffic on the same key, so WebSocket billing is ≤ 23 credits for this run, consistent with the documented 0.1/response |

Conclusion: streaming works on this plan and is cheap for a handful of held/watched assets. AXIOR does not yet keep a server-side socket
open (Vercel Functions are request-scoped); a persistent streaming worker would need a long-running host, which is an account decision.
REST with endpoint TTLs remains the production path. No CoinGecko webhooks are configured.

## Phase 2: deterministic analytics, research workspace, smart money, historical funding

All analytics are pure functions in `packages/intelligence/src/analytics/*` (unit-tested on the sanitized live captures,
`analytics.test.ts`). Server orchestration is `apps/web/src/server/intel/research.ts`; each tab is loaded on demand
(`GET /api/v1/intelligence/asset/{id}?tab=…`, CoinGecko calls at P1) so credits are spent only on assets someone opens.

| Module | Inputs | Output (finding kinds) |
|---|---|---|
| Fundamentals | `/coins/{id}`, `/supply_breakdown` | `fundamentals.snapshot` (MC, FDV, FDV/MC, turnover, circulating %, ATH drawdown), `fundamentals.supply` |
| Stablecoin peg | `/coins/{id}` | `stablecoin.peg` (deviation bps, worst 24 h, ON_PEG / MINOR / DEPEG display bands). No speculative indicators for stablecoins |
| Technicals | `/ohlc/range` daily (two 180-day windows: CoinGecko caps a daily range at 180 days) | `technicals.daily` (SMA20/50/200, RSI14, MACD, %B, ATR%, 30d realized vol, 90d max drawdown). Descriptive, not signals |
| On-chain flow | `/onchain/tokens/{a}/trades`, `/pools` | `onchain.flow` (buy/sell, imbalance, unique signers, anomalies excluded), `onchain.large_trades`, `onchain.recent_flow_wallets`, `onchain.pool_activity` |
| Holders / smart money | `/top_holders`, `/info`, `/holders_chart`, `/top_traders` | `holders.concentration` (buckets, partial HHI), `holders.growth`, `holders.deltas` (needs two AXIOR snapshots), `smart.top_traders` |
| Token security | read-only RPC mint decode (Token-2022 TLV incl. new TransferFeeConfig, MintCloseAuthority, NonTransferable, InterestBearing), registry issuer, CoinGecko info | `risk.token_security`: independent checks; regulated-issuer controls = ISSUER_CONTROL, same controls without a disclosed issuer = WARN/RISK; honeypot stays UNKNOWN; GT score is "not a safety guarantee" |
| Derivatives | `/derivatives`, `/derivatives/underlyings` | `derivatives.positioning` (per-venue funding as reported, OI, basis; never averaged or annualized), `derivatives.underlying` |
| Hyperliquid funding | Hyperliquid `POST /info` `fundingHistory`, `metaAndAssetCtxs` | `funding.hyperliquid.current`, `funding.hyperliquid.history` (hourly; annualized on the 1 h interval for this venue only; coverage %) |
| Liquidity / venues | `/pools`, `/coins/{id}/tickers` | `liquidity.dex` (reserves ≠ executable depth), `liquidity.venues` (spread, ±2 % depth, dispersion) |
| RWA venues | `/rwas/{id}/tickers` | `rwa.venues` grouped by tokenized product; never used as the underlying price |

**Research workspace** `/intelligence/asset/{id}`: tabs depend on the category (stablecoins: overview, venues, holders, on-chain,
risk; tokenized equities add technicals and, where CoinGecko has an RWA derivatives underlying, derivatives; the overview reuses the
issuer / controls / Pyth reference / collateral panel). Linked from Markets rows, the Trade terminal header, RWA cards and `/intelligence`;
the workspace links back to Trade. Every card shows availability, and a provenance drawer with source, endpoint, fetch time, data
timestamp, method and caveats.

**Smart money rules.** Labels only from CoinGecko; unlabelled = unknown. Top traders come only from CoinGecko where covered (BONK and
wSOL return 404 → "Not covered"). The self-computed wallet ranking is explicitly a recent-flow window, never a historical top-trader list.

**Funding backtest (Strategy Lab).** `backtestFundingCarry`: short Hyperliquid perp + equal spot while the trailing mean funding APR ≥
entry; exits ≤ exit; fees per side on both legs; decisions use rates up to hour t, accrual from t+1 (a perturbation test proves no
look-ahead). Not applicable to Jupiter Perps (borrow fee, no funding).

**Collection** (`/api/cron/intel-collect`, `apps/web/vercel.json` daily 00:20 UTC): Hyperliquid funding + OI contexts, Jupiter Perps
custody borrow rates (on-chain), CoinGecko aggregate OI (1 call), supply snapshots (1 call), DEX liquidity and top holders for the 19
verified registry tokens (38 calls, P2) ≈ 40 credits/day. Refuses with 503 unless `CRON_SECRET` and a persistent store exist.
`GET /api/v1/intelligence/coverage` reports start date, last observation and count per series.

### External data sources and terms (checked 2026-12-05)
| Source | Use in AXIOR | Terms / status |
|---|---|---|
| Hyperliquid public info API | Funding history (from May 2023, 500 rows/page), current funding/OI/mark | Free, no key. Hyperliquid's published Terms cover the app interface and prohibit abusive automation; they grant no explicit data licence. AXIOR displays derived analytics with attribution, fetches on demand with caching, and stores only its own daily snapshots; it does not redistribute raw bulk data. **Owner/legal review recommended before commercial launch.** No OI history endpoint exists, so OI history is AXIOR-collected only |
| Drift data API (`data.api.drift.trade`) | Candidate for funding history | Unreachable from AXIOR's environment on 2026-12-05 (connection failed); not integrated |
| Jupiter Perps | Borrow rates from on-chain custody accounts | On-chain public state; no history API, so history is AXIOR-collected |
| CoinGecko Pro | Everything else | Existing subscription; attribution shown on every finding |
