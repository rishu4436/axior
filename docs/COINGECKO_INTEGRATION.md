# CoinGecko integration

CoinGecko is AXIOR's market-intelligence backbone. All calls are **server-side** (`packages/coingecko`, used by Next.js route handlers under `/api/v1`). The browser never talks to CoinGecko: the CSP `connect-src 'self'` enforces it, and a browser test scans client bundles for key/header names.

## Terminal chart and trade tape

Start at `/trade/sol`. The terminal requests 15-minute candles by default on supported Solana markets. Select the source in the chart footer to switch between pool candles and global history.

| Request | Data and limitations |
|---|---|
| `/api/v1/charts/solana?bar=15m` | With a configured key, use [token OHLCV](https://docs.coingecko.com/reference/token-ohlcv-token-address) for the registered mint. Without a key, use [GeckoTerminal](https://api.geckoterminal.com/docs/index.html) and the first ranked pool whose base mint and pool address match exactly. |
| `/api/v1/charts/solana?days=1&only=candles` | Global OHLC. Requests only the required price history. The terminal converts close timestamps to bucket starts and omits all volume studies. Global hourly access depends on the plan. |
| `/api/v1/markets/activity?asset=sol` | Recent token swaps, or one explicitly identified pool in keyless mode. Side comes from the selected mint's position in the swap. The sample excludes anomalous trades. Wallet counts omit missing addresses. |
| `/api/v1/markets/activity?asset=sol&view=compare` | Paired hourly returns over seven days and a 24-hour return difference in percentage points. Requires at least 24 matched returns for correlation. |

The pool feed uses native 1m, 5m, 15m, 1h, 4h and daily buckets. Axior combines contiguous source buckets for 3m, 30m and Monday-based UTC weeks. Missing intervals remain gaps. The current candle can change until it closes. The countdown shows the bucket boundary, independent of provider refresh timing. Public charts, trades and token research share a separate nine-request-per-minute process budget and cache. No private CoinGecko credentials are forwarded to the public host.

Volume is USD turnover per pool candle. VWAP estimates base units using typical price, and the visible volume profile groups turnover at candle closes. Relative volume compares the selected candle against the previous 20. The most recent candle can have partial volume. Research pages reuse the closed snapshot supplied by the server.

Manual drawings persist locally by market, source and interval. Price alerts check successive chart refreshes while the chart is open and can miss intrabar crossings. Plan takes an independent snapshot from the ticket or chart. Its hypothetical results include configurable fees and exit slippage and exclude financing and network fees. Chart actions do not change orders. Demo market orders and perp entries require a separate fresh `simple/price` observation less than two minutes old.

### BabyGecko plan reviews

Open `/trade/sol?review=plan`, use **Generate plan** on the chart, or ask BabyGecko **Generate a plan** in chart chat. **Manual** opens an independent what-if calculator. A manual edit detaches the prior analysis. Plan generation never submits orders or reads wallet balances.

The review evaluates the active source and interval. It requires 61 consecutive, completed candles with positive USD volume, the latest completed interval, and a chart fetch at most five minutes old. The provider fetch time bounds the closed history. A locally advancing clock cannot turn a cached partial bar into evidence. Global OHLC alone cannot validate volume. Daily levels are optional context and do not set the intraday prices.

- Identify unbroken pivots on the prior 60 bars, with two lower highs or higher lows on each side.
- Require a directional retest within 0.4 ATR of the pivot and a close back on the expected side. Spot checks bullish support bounces. Futures also check bearish resistance rejections using the underlying spot chart.
- Require the close and RSI 14 on the same side of EMA 20 and 50 respectively, and volume at least equal to the preceding 20-bar average.
- Use the confirmation close as a hypothetical fill, the outer retest extreme plus a 0.5 ATR buffer for invalidation, and an exit 0.1 ATR before the nearest opposing pivot. The minimum modeled reward is 1.5 times risk after 10 bps fees per side and 10 bps exit slippage.
- Default sizing uses 1% of a hypothetical $1,000, capped by unleveraged capital including entry fees. These assumptions and the thresholds above are design choices with no claimed historical performance. The budget and capital are editable in the review.
- Recheck a retired review after a new completed interval, a stale feed, a touched exit, or a move over 0.5 ATR away from the entry. A forming candle can disqualify a setup but cannot confirm one. No monitoring occurs after the chart closes.

## Plans and authentication (verified against docs.coingecko.com, 2026-12-04)

| Plan | Base URL | Auth header | AXIOR local budget |
|---|---|---|---|
| Keyless (default) | `https://api.coingecko.com/api/v3` | none | 20 calls/min |
| Demo key | `https://api.coingecko.com/api/v3` | `x-cg-demo-api-key` | 90/min (documented limit 100) |
| Pro/Analyst+ | `https://pro-api.coingecko.com/api/v3` | `x-cg-pro-api-key` | 500/min |

`resolveCoinGecko()` (`packages/config/src/env.ts`) picks the plan from `COINGECKO_API_KEY` + `COINGECKO_API_PLAN`. A pro key on the public base gives error 10010, so it is rejected at boot.

## Client behaviour (`packages/coingecko/src/client.ts`)

- TTL cache per endpoint (table below) with in-flight de-duplication.
- Sliding-window per-minute limiter. A wait over 15s fails fast with `LOCAL_BUDGET` instead of piling up requests.
- 429: honours `retry-after`, then exponential backoff with full jitter.
- 401/403/10005: retried once (keyless 401s were observed to be occasionally transient), then the endpoint is marked `PLAN_RESTRICTED` for 5 minutes and the UI says "Unavailable on current data plan" rather than showing an empty table.
- Upstream outage: serves the last good response flagged `STALE`. The UI shows a warning dot and "stale".
- Every response carries `{source, endpoint, fetchedAt, cacheStatus, plan}`, rendered as a source tag on each panel.
- Usage stats at `/api/v1/usage`, shown on `/status`.

## Endpoint verification (live, keyless, 2026-12-04)

| Endpoint | Keyless | AXIOR use | TTL |
|---|---|---|---|
| `/ping` | 200 | health | n/a |
| `/coins/markets` (+`category=solana-ecosystem`, `ids=`) | 200 | Markets crypto/Solana/watchlist, terminal header and watchlist | 60s |
| `/simple/price` (`include_last_updated_at`) | 200 | Demo engine reference prices; the source timestamp gates limit fills | 30s |
| `/coins/{id}/ohlc` | 200 | Terminal candles (1–2d → 30m, 3–30d → 4h, 31d+ → 4d; no volume) | 5m |
| `/coins/{id}/market_chart` | 200 | Price series and 24h volume series | 5m |
| `/search` | 200 | ⌘K palette | 10m |
| `/derivatives` | 200 | Perpetuals tab, Funding monitor | 2m |
| `/derivatives/exchanges` | 200 | (client wrapper, not yet surfaced) | 10m |
| `/rwas/markets` (`asset_type=stock\|etf\|commodity`) | 200 | RWA screener, Markets RWA tabs | 2m |
| `/rwas/{id}` | 200 (metadata only) | wrapper ready | 10m |
| `/onchain/networks/solana/trending_pools` | Keyless: **200 without `include`; 401 with `include`**. Pro: **200 with `include`** (20 pools, 28 included) | Long-tail tab | 60s |
| `/onchain/networks/solana/new_pools` | same as trending (Pro **200** with `include`, 20 pools, 28 included) | Long-tail tab | 60s |
| `/onchain/pools/megafilter` | Keyless: **401**. Pro: **200** (20 pools; 28 included with `include=`) | Long-tail Megafilter source (default when a key is configured) | 2m |
| `/onchain/networks/solana/tokens/{addr}/info` | Keyless: **401**. Pro: **200** (verified on WSOL) | Unlocked; not yet a product surface | n/a |

## Data semantics AXIOR respects

- **Funding**: `/derivatives` `funding_rate` is a percent per funding period (0.01 = 0.01%). The interval is not provided, so AXIOR shows the per-period rate and direction and **never annualizes** it.
- **RWA**: `tokenized_market_data` aggregates tokenized markets across issuers and chains. It is not the underlying exchange price, and the UI says so on every RWA surface.
- **Long-tail**: CoinGecko indexing is not a safety signal. `assessPool()` produces transparent heuristic flags (liquidity, turnover, volatility, age, buy/sell imbalance) and always adds "Security data not verified".

## Upgrading to a key

Set `COINGECKO_API_KEY` and `COINGECKO_API_PLAN=demo|pro` in the **server** environment (`apps/web/.env.local`, gitignored). This unlocks Megafilter, token info, and `include=` on pool endpoints.

## Pro key verification (2026-12-04, 14:35 IST)

The owner provided a CoinGecko key. It was never printed, logged, or committed. Plan was identified only by `/ping` status codes:

| Call | Status |
|---|---|
| `GET https://api.coingecko.com/api/v3/ping` + `x-cg-demo-api-key` | 400 |
| `GET https://pro-api.coingecko.com/api/v3/ping` + `x-cg-pro-api-key` | **200** |
| `GET https://api.coingecko.com/api/v3/ping` + `x-cg-pro-api-key` | 400 (wrong base for a pro key; matches docs error 10010) |
| `GET https://pro-api.coingecko.com/api/v3/ping` + `x-cg-demo-api-key` | 401 |

Conclusion: **Pro** plan. `apps/web/.env.local` sets `COINGECKO_API_PLAN=pro` (file is gitignored). After restart, `/api/v1/health` reported `coingeckoPlan: "pro"` and CoinGecko ping 200 in 110 ms, with no restricted endpoints.

Live Pro-base results (same session, status only plus row counts; no secrets):

| Endpoint | Status | Shape |
|---|---|---|
| `/coins/markets` | 200 | 2-row probe; AXIOR `/api/v1/markets` returned 100 |
| `/simple/price` | 200 | solana + nvidia-xstock |
| `/coins/solana/ohlc?days=1` | 200 | 48 candles (30m) |
| `/search?query=sol` / `nvidia` | 200 | search hits |
| `/derivatives` | 200 | 100 tickers |
| `/rwas/markets?asset_type=stock` | 200 | 100 rows via the app |
| `/onchain/networks/solana/trending_pools` (bare) | 200 | 20 pools |
| same with `include=base_token,quote_token,dex` | **200** | 20 pools, 28 included; `/api/v1/markets/longtail?source=trending` had `baseSymbol` on all 20 |
| `/onchain/networks/solana/new_pools` with `include` | **200** | 20 pools, 28 included |
| `/onchain/pools/megafilter?networks=solana` | **200** | 20 pools (first: QI / SOL) |
| same with `include` | **200** | 20 pools, 28 included; app route `source=megafilter` 200, plan=pro |
| `/onchain/networks/solana/tokens/{WSOL}/info` | **200** | metadata object |

All of the app's `/api/v1/*` market routes also returned `meta.plan=pro` and `ok=true`.

## Full capability audit (2026-12-05)

The complete Pro-key audit (153 REST calls, 145 credits, every result classified, with redacted evidence) is in [`COINGECKO_CAPABILITY_AUDIT.md`](./COINGECKO_CAPABILITY_AUDIT.md). Rerun it with `pnpm tsx scripts/coingecko-audit.ts`.
