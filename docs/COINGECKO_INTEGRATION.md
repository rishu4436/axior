# CoinGecko integration

CoinGecko is AXIOR's market-intelligence backbone. All calls are **server-side** (`packages/coingecko`, used by Next.js route handlers under `/api/v1`). The browser never talks to CoinGecko: the CSP `connect-src 'self'` enforces it, and a browser test scans client bundles for key/header names.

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
| `/onchain/networks/solana/trending_pools` | **200 without `include`; 401 with `include=...`** | Long-tail tab | 60s |
| `/onchain/networks/solana/new_pools` | same as above | Long-tail tab | 60s |
| `/onchain/pools/megafilter` | **401** | Blocked; documented and labelled in the UI | n/a |
| `/onchain/networks/solana/tokens/{addr}/info` | **401** | not used keyless | n/a |

## Data semantics AXIOR respects

- **Funding**: `/derivatives` `funding_rate` is a percent per funding period (0.01 = 0.01%). The interval is not provided, so AXIOR shows the per-period rate and direction and **never annualizes** it.
- **RWA**: `tokenized_market_data` aggregates tokenized markets across issuers and chains. It is not the underlying exchange price, and the UI says so on every RWA surface.
- **Long-tail**: CoinGecko indexing is not a safety signal. `assessPool()` produces transparent heuristic flags (liquidity, turnover, volatility, age, buy/sell imbalance) and always adds "Security data not verified".

## Upgrading to a key

Set `COINGECKO_API_KEY` (and `COINGECKO_API_PLAN=demo|pro`) in the server environment. This unlocks the megafilter, token info, and `include=` on pool endpoints. No code change is needed.
