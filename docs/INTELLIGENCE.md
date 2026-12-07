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

## Phase 3: market context, narratives and Market Radar

### Market context (`/api/v1/intelligence/context`, `analytics/narratives.ts`)
Global market (cap, volume, dominance), Fear & Greed (CoinGecko), sector rotation (category 24h moves), trending assets, on-chain categories (GeckoTerminal), top gainers/losers. About 6 calls per request, cached by endpoint TTL. Each block is a finding with source, timestamp and method; a missing input is shown with its availability status, never filled in.

### News and insights (Research → News tab)
CoinGecko news and coin insights per asset, listed with publisher, time and link. Headlines are shown verbatim; AXIOR adds no sentiment score or interpretation.

### Market Radar (`/api/v1/intelligence/radar?scope=&off=&t.<rule>=`, `analytics/radar.ts`)
11 deterministic rules, each measured against the asset's own baseline:

| Rule | Measurement | Default | Needs |
|---|---|---|---|
| abnormal_volume | 24h volume ÷ 30-day median daily volume | ≥ 2.5× | markets + 31-day chart (cached 6 h) |
| price_move | \|24h change\| ÷ 30-day daily σ | ≥ 3σ | same |
| liquidity_drop | DEX reserves vs last stored snapshot | ≥ 25 % | persistent store (NOT_COLLECTED without it) |
| holder_change | 7-day holder-count change | ≥ 5 % | holders chart (scope assets; not applied to native SOL, whose registry mint is wrapped SOL) |
| flow_imbalance | buy share of 24h DEX transactions (≥ 200 tx) away from 50 % | ≥ 0.15 | token pools (scope) |
| oi_change | aggregate OI 24h change | ≥ 15 % | CoinGecko derivatives underlyings |
| funding_divergence | share of OI on venues paying funding opposite to the OI majority | ≥ 25 % of OI | CoinGecko /derivatives |
| funding_shift | Hyperliquid 24h vs 7d mean funding (APR) | ≥ 20 pp | Hyperliquid public API |
| stablecoin_deviation | \|price − 1\| | ≥ 30 bps | markets |
| rwa_divergence | tokenized-equity price vs other products on the same underlying (CoinGecko RWA tickers, venue analysis only) | ≥ 150 bps | RWA tickers (scope) |
| borrow_rate_change | Jupiter Perps hourly borrow rate vs stored observation | ≥ 50 % relative | persistent store |

- Scope: held, watched and recently researched assets (max 8; 3 on a deployment without a CoinGecko key, with sequential calls). Volume and price rules need a per-asset 31-day baseline (one call per scope asset, cached 6 h), so they cover the scope only; stablecoin, OI, funding and borrow rules cover the registry from single calls. A run costs about 3 + 2–3 per scope asset credits (+ uncached baselines); results are cached 60 s per scope/config.
- Every alert carries the caveat "Unusual measurement only: not evidence of manipulation or insider activity, and not a trading opportunity." Coverage shows, per rule, how many assets were evaluated and why a rule could not run.
- Each alert cites the request for its own subject (per-subject sources).
- Thresholds and on/off are user-configurable (stored locally, `axior.radar.v1`). Radar never trades and never feeds execution.

### Latest insight card (Overview tab, owner request t26u, added 2026-12-07)
- A compact card at the top of Research → Overview shows the newest CoinGecko Insight for the asset: title, a verbatim excerpt (prefix of CoinGecko's own description, cut at a word boundary), "by CoinGecko", publish time in IST with its age, related coins (linked when they are in the registry) and a "See all insights" link to the News tab.
- Source: the same `context.insights` finding as the News tab (`/insights?coin_id=…&per_page=10`, 10-minute cache). Same request and cache key, so the News tab is served from cache after Overview. No polling, no generated text.
- When there is no insight, the asset has no CoinGecko id, or the plan is not entitled, the card stays visible and shows the availability badge and reason (`EMPTY`, `ASSET_UNSUPPORTED`, `ENTITLEMENT_DENIED`, `NOT_CONFIGURED` and so on).
- `latestInsight()` in `analytics/narratives.ts` is covered by unit tests (`latest-insight.test.ts`). Browser checks run at 1440 and 390 (`tests/browser/intel.spec.ts`). Screenshots: `docs/screenshots/intel/*-latest-insight.png`.

### Live check (local, CoinGecko Pro, 2026-12-05 ~15:08 IST)
Context: all 6 blocks AVAILABLE. Radar (scope SOL, JUP, BONK, NVDAX): 17 alerts during a broad sell-off (SOL −15 % in 24 h = 3.6σ; aggregate SOL OI −17.9 %); liquidity_drop and borrow_rate_change reported NOT_COLLECTED (no persistent store); Hyperliquid RAY temporarily unavailable.

## Phase 4: portfolio intelligence and pre-trade checks

Both features run **only on request** (one button press). Neither runs on page load, polls, or feeds execution.

### Wallet intelligence (`/api/v1/intelligence/portfolio?address=`, Portfolio → Wallet intelligence)
- **Composition** (`portfolio.composition`): balances from Solana RPC (`getBalance` + `getTokenAccountsByOwner`, read-only allow-list). Verified registry assets are valued at CoinGecko `/simple/price`. Unverified or unpriced tokens are listed but never valued, and then availability is `PARTIAL`. Outputs: total, HHI with bands (<1,500 diversified, 1,500–2,500 moderate, 2,500–5,000 concentrated, ≥5,000 highly concentrated), top-1/top-3 share, category exposure (crypto / stablecoin / tokenized equity) and issuer exposure (for example xStocks (Backed)).
- **Performance** (`portfolio.performance`): CoinGecko on-chain wallet P&L (Pro). `EMPTY` means no indexed trades, never "zero P&L".
- **Activity** (`portfolio.activity`): recent DEX trades from CoinGecko wallet trades (Pro).
- Without a CoinGecko key, performance and activity are `NOT_CONFIGURED`, and composition still works.
- Any public Solana address works, so no wallet connection is needed. A connected wallet pre-fills the address. Invalid addresses return 400.

### Pre-trade check (`/api/v1/intelligence/pretrade?asset&side&sizeUsd[&quotePriceUsd]`, terminal → order entry)
- Collapsed by default under the order panel. It never gates, delays or changes the order form, and it has no signing or sending path.
- Inputs: GeckoTerminal top pools for the token, CoinGecko reference price, and token info (holder concentration, mint and freeze authority) when a key is present.
- Outputs: size as a share of the top pools' reserves and of their 24h volume; a constant-product impact estimate on the largest pool (Δp ≈ size ÷ (reserve/2 + size), labelled as an estimate); quote vs reference in bps (positive = worse for you); top pool vs reference; reference age; flags for stale reference (>5 min), stablecoin peg deviation, US market closed (tokenized equities), holder concentration and freeze authority.
- The pool price is read from the token's own side of each pool (base or quote by mint). An unknown side gives `null`, never a guess. (A bug found in local review read the base price even when the token was the quote, as in USDC pools. Fixed and unit-tested.)
- Limitations: reserves are not executable depth. GeckoTerminal can list pools with implausible reserves (for example large MONERO/SOL CLMM pools), which makes the impact estimate optimistic. The route quote is the binding price.
- Unknown asset → 404; bad side or size → 400.

### Credits
Per run with a key: wallet ≈ 3 calls (simple price, wallet P&L, wallet trades); pre-trade ≈ 3 calls (token pools, simple price, token info). Keyless deployments make no Pro calls. Usage is not metered per feature; these figures are call counts from the code paths.

## Phase 5: optional AI explanations

AI is **off by default**, and nothing in AXIOR depends on it. With no provider configured, `/api/v1/intelligence/explain` returns `NOT_CONFIGURED` without making any data or model calls.

- **Providers.** A server provider can be set with `AI_PROVIDER=openai-compatible`, `AI_BASE_URL`, `AI_API_KEY` and `AI_MODEL` (server-only; none is configured). Users can also bring their own key in Settings → AI explanations. The key is stored in that browser's local storage only and sent in `x-axior-ai-*` headers to AXIOR's same-origin endpoint, which uses it for that one request. It is never stored, logged or returned. User endpoints are restricted to an HTTPS allow-list of OpenAI-compatible hosts (OpenAI, OpenRouter, Groq, xAI, Mistral, Together, DeepSeek, Google), so there is no SSRF.
- **Grounding.** The server recomputes the tab's findings itself and never accepts findings from the client. Only AVAILABLE, PARTIAL or STALE findings are sent, as compact JSON (title, metrics, caveats, sources). Temperature is 0, with a 400-token cap.
- **Verification (`verifyAnswer`).** Every number in the answer must match a number in the findings (2 % or ±0.05 tolerance for rounding; small counting integers ≤10 are allowed). At least one citation is required, and every citation must be a supplied finding id. Otherwise the answer is **withheld** (`WITHHELD`) and the ungrounded values are listed. The model is told not to give advice, predictions or price targets.
- **Statuses:** ANSWERED, WITHHELD, NOT_CONFIGURED, INVALID_CONFIG, PROVIDER_ERROR, NO_FINDINGS. Provider errors report only the HTTP status, never the body or the key.
- **Abuse limits:** a same-origin check (403 otherwise), 10 requests per minute per IP per instance, and questions of at most 500 characters.
- **Verification status:** IMPLEMENTED_UNVERIFIED. It is unit-tested with a mocked provider (`ai.test.ts`), and browser-tested for the not-configured path and key storage (`tests/browser/ai.spec.ts`). No live model call has been made, because no provider key is available and paid AI is not mandatory.
