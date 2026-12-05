# CoinGecko API capability audit

**Run:** Saturday 5 December 2026. Pass 1 ran 13:17:17–13:17:49 IST and pass 2 ran 13:19:18–13:19:55 IST. Pass 2 is the reference run; pass 1 is kept for transparency.
**Tool:** `scripts/coingecko-audit.ts` (read-only GETs, no retries, per-family stop on 401/403/10005, every output scrubbed and asserted free of the key before it is written).
**Key:** the existing server-side `COINGECKO_API_KEY` (Pro base `https://pro-api.coingecko.com/api/v3`, header `x-cg-pro-api-key`). It was never printed, logged, committed or transferred.
**Docs checked:** https://docs.coingecko.com/reference/endpoint-overview, https://docs.coingecko.com/llms.txt, and each endpoint page linked in the registry (all fetched 5 Dec 2026).
**Evidence:** `docs/evidence/coingecko/audit-run.json` (pass 2), `docs/evidence/coingecko/audit-run-pass1.json`, and `docs/evidence/coingecko/capability-registry.json` (the machine-readable registry).

> Scope: an audit, not a feature. No product code, route, flag or capability-matrix status changed. Every family below is an **upstream capability observation**; nothing is marked operational in AXIOR because of this audit. Market values quoted here are what the API returned at the stated time. They are evidence of coverage, not recommendations.

## 1. Budget and plan

| Item | Value |
|---|---|
| REST calls | 74 (pass 1) + 79 (pass 2) = **153** |
| WebSocket | 2 handshakes (one per pass), no channel subscriptions |
| `/key` monthly counter | 496 before pass 1 → 573 before pass 2 → **641** after pass 2 = **145 credits** for both passes |
| Plan reported by `/key` | `plan: "Other"`, `rate_limit_request_per_minute: 500`, `monthly_call_credit: 500000` (account-level and `api_key_*` key-level counters both present) |
| Remaining after audit | 499,359 credits |
| 429 / 5xx / network errors | 0 |

Credit accounting: the counter moved 69 for 74 calls in pass 1 and 68 for 79 calls in pass 2. The `/key` calls themselves do not appear to count, and the counter may lag by a few calls. So the cost is at most 1 credit per REST call on these endpoints, and the true total is 145–153. WebSocket credits (0.1 per streamed response) were not drawn, because nothing was subscribed.

## 2. Classification scheme

| Class | Meaning | How it was decided |
|---|---|---|
| `OK` | 200 with data | non-empty payload |
| `EMPTY` | 200, valid request, no rows | e.g. a wallet with no indexed DEX trades |
| `ENTITLEMENT_DENIED` | subscription does not include the endpoint | 401/403 or CoinGecko `error_code 10005` |
| `AUTH_FAILURE` | key missing or of the wrong type | 401 with 10002/10010/10011 (not observed) |
| `INVALID_PARAM` | request rejected as malformed or unsupported in that form | 400/422/10014 |
| `ASSET_UNSUPPORTED` | entitled endpoint, but no coverage for that asset | 404 on an asset-specific path |
| `RATE_LIMITED` / `NETWORK_ERROR` | temporary | 429 / timeout, 5xx (not observed) |
| `NOT_IN_DOCS` | the capability is not in the official docs | checked against the endpoint overview and llms.txt |
| `NOT_TESTED` | documented but deliberately not exercised | reason stated |

## 3. Capability summary

| Capability family | Tier (docs) | Result | Asset coverage observed | Key notes |
|---|---|---|---|---|
| Market data and token fundamentals | All (some Analyst+) | **OK** | listed, long-tail (by mint), xStock, stablecoin | Price age 15–30 s. `roi` null for all; `trust_score` null on all 100 BONK tickers. `supply_breakdown` (Analyst+) OK. |
| Historical market data and OHLC | All; ranges Analyst+ | **OK** | all four classes | 30 d market_chart = 721 hourly points. `/ohlc` 1 d = 30-min candles with no volume. `/ohlc/range` daily OK. On-chain OHLCV has volume. |
| Supply history charts | Enterprise | **ENTITLEMENT_DENIED** | — | `/coins/solana/circulating_supply_chart` → 401, `10005` "exclusive to Enterprise plan". One call; family stopped. |
| Coin Insights (AI) | Analyst+ | **OK** | solana (5,683 total), nvidia-xstock (163) | Only `title, description, related_coin_ids, posted_at`: no source URL, no score. Newest global insight was about 54 min old; the newest NVDAx insight was 3.4 days old. |
| Crypto news | Analyst+ | **OK** | solana filter | `title, url, image, author, posted_at, type, source_name, related_coin_ids`. Newest item was about 8 min old. Mixed languages. |
| Fear & Greed history | Analyst+ | **OK** | global only | Daily points; latest was 4 Dec 05:30 IST with value 15, "extreme_fear" (about 32 h old). No intraday value; no per-asset sentiment. |
| Coin and pool megafilters | Analyst+ | **OK** | Solana pools filtered by `good_gt_score` | Coins megafilter is fixed at 20 per page (no `per_page`); pools megafilter `no_honeypot` is not supported on Solana (docs). |
| Token security and GT score | All | **OK, partial** | BONK 59.6, NVDAx 79.2, USDC 79.2 | `gt_score` plus five sub-scores, mint/freeze authority and holder distribution. `is_honeypot` was `unknown` for all three. There is no dedicated security endpoint (NOT_IN_DOCS). |
| Top holders | Analyst+ (beta) | **OK** | BONK, NVDAx, USDC | Top-10 share: 40.8% / 64.3% / 37.4%. Labels are mostly null. Updated 1.5–9 min before the call. Solana max is 40 holders. |
| Historical holder charts | Analyst+ | **OK** | BONK, NVDAx | Daily points with gaps (24 points for 30 days). NVDAx holders rose from 190,856 to 236,068. |
| Token trades | All / Analyst+ | **OK** | BONK, NVDAx | 300 latest trades per call, newest 6–18 s old. |
| Top traders | Analyst+ (beta) | **OK** for WIF and NVDAx; **ASSET_UNSUPPORTED** for BONK | — | BONK → 404 "Not found". `unrealized_pnl_usd` and `token_balance` null for 10/10 NVDAx traders. |
| Liquidity events | Analyst+ | **OK, narrow** | Meteora DAMM v2 only (1 event) | Solana is limited to PumpSwap and Meteora DAMM v2. The PumpSwap top pool was EMPTY; the BONK Orca pool → 400 "not tracked". No registry asset is covered. |
| Wallet balances, transfers, trades, P&L | Analyst+ | **OK** | public Solana wallets; EVM docs example | A custodial-style holder had balances and transfers but EMPTY trades and P&L. An active NVDAx trader had trades and P&L across 216 tokens. Native SOL transfers are unsupported (docs). |
| Derivatives funding, basis, OI | All; underlyings Analyst+ | **OK, current only** | BTC, SOL; 859 RWA underlyings | 28,143 tickers, all of the first 100 with funding, basis and OI. History and the funding interval are **NOT_IN_DOCS**. |
| RWA markets, issuers, tickers, history | All | **OK** | nvidia: tickers on 100 venues incl. Raydium CLMM; 721-point chart; xStocks issuer has 907 tokens | `/rwas/nvidia` returned metadata only. Some RWAs (a GraniteShares ETF in pass 1) return empty tickers and charts. |
| WebSocket | Basic+ (beta) | **OK, handshake only** | — | Server sent `code 3000` "Connection established" plus a `welcome` frame. Streaming not tested. |
| Webhooks | Basic+ (beta) | **NOT_TESTED** | — | Set up in the dashboard with a public receiver (an external account change). Only 4 coin-level event types. 10 credits per event. |
| API usage and rate limits | Paid | **OK** | — | 500/min, 500k credits/month. |

## 4. Asset coverage matrix (reference run)

| Asset (class) | ID / mint | Price | Fundamentals | History | On-chain info / GT score | Holders | Trades | Top traders | Insights / news |
|---|---|---|---|---|---|---|---|---|---|
| Bitcoin (listed) | `bitcoin` | OK | not tested | OK | n/a | n/a | n/a | n/a | not tested |
| Solana (listed) | `solana` | OK | OK (+ supply breakdown) | OK (OHLC, range, history) | n/a | n/a | n/a | n/a | OK / OK |
| BONK (long-tail) | `bonk`, `DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263` | OK (id + mint) | via markets | OK (range, pool + token OHLCV) | OK, 59.6 | OK + chart | OK | **404** | not tested |
| WIF (long-tail) | `dogwifcoin`, `EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm` | via markets | OK (contract lookup) | not tested | OK (token data) | not tested | not tested | OK | not tested |
| NVDAx (tokenized equity) | `nvidia-xstock`, `Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh` | OK (id + mint) | OK (14 categories, 10 platforms) | OK | OK, 79.2 | OK + chart | OK | OK | OK / not tested |
| USDC (stablecoin) | `usd-coin`, `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` | OK (id + mint) | via markets | OK (contract chart) | OK, 79.2 | OK | not tested | not tested | not tested |

IDs and mints come from `packages/asset-registry/src/registry.generated.json` (verified against CoinGecko platforms and the Jupiter Tokens API in milestone 2).

## 5. Per-endpoint results (pass 2, times IST)

"Newest source time" is the newest timestamp in the payload: the price `last_updated_at`, the newest trade or post, or the open time of the latest candle. Daily series naturally show hours of age.

| Evidence id | Endpoint | Asset class | Tier (docs) | HTTP | Class | ms | Items | Newest source time (IST) / age |
|---|---|---|---|---|---|---|---|---|
| `usage.key.before` | `/key` | n/a | Paid | 200 | OK | 286 | 1 |  |
| `md.simple_price.multi` | `/simple/price` | listed+longtail+equity+stable | All | 200 | OK | 80 | 1 | 05 Dec 13:19:04 / 15 s |
| `md.token_price.solana` | `/simple/token_price/{id}` | longtail+equity+stable | All | 200 | OK | 74 | 1 | 05 Dec 13:19:04 / 15 s |
| `md.coins_markets` | `/coins/markets` | listed+longtail+equity+stable | All | 200 | OK | 139 | 6 | 05 Dec 13:18:52 / 27 s |
| `md.coin_detail.solana` | `/coins/{id}` | listed | All | 200 | OK | 82 | 1 | 05 Dec 13:18:52 / 28 s |
| `md.coin_detail.nvidia-xstock` | `/coins/{id}` | equity | All | 200 | OK | 158 | 1 | 05 Dec 13:18:52 / 28 s |
| `md.coin_contract.wif` | `/coins/{id}/contract/{contract_address}` | longtail | All | 200 | OK | 237 | 100 | 05 Dec 13:18:52 / 28 s |
| `md.coin_tickers.bonk` | `/coins/{id}/tickers` | longtail | All | 200 | OK | 146 | 100 | 05 Dec 13:17:53 / 88 s |
| `md.supply_breakdown.solana` | `/coins/{id}/supply_breakdown` | listed | Analyst+ | 200 | OK | 102 | 1 | 05 Dec 13:18:10 / 71 s |
| `md.top_gainers_losers` | `/coins/top_gainers_losers` | listed | Analyst+ | 200 | OK | 16 | 1 |  |
| `md.coins_list_new` | `/coins/list/new` | listed | Analyst+ | 200 | OK | 67 | 200 |  |
| `md.categories` | `/coins/categories` | n/a | All | 200 | OK | 22 | 783 | 05 Dec 13:13:40 / 6 min |
| `md.trending` | `/search/trending` | n/a | All | 200 | OK | 18 | 15 |  |
| `md.global` | `/global` | n/a | All | 200 | OK | 82 | 1 | 05 Dec 13:12:06 / 7 min |
| `hist.market_chart.bitcoin` | `/coins/{id}/market_chart` | listed | All | 200 | OK | 94 | 1 | 05 Dec 13:18:10 / 72 s |
| `hist.market_chart.nvidia-xstock` | `/coins/{id}/market_chart` | equity | All | 200 | OK | 102 | 1 | 05 Dec 13:18:20 / 63 s |
| `hist.market_chart_range.bonk` | `/coins/{id}/market_chart/range` | longtail | All | 200 | OK | 91 | 1 | 05 Dec 12:30:00 / 49 min |
| `hist.contract_chart.usdc` | `/coins/{id}/contract/{addr}/market_chart` | stable | All | 200 | OK | 73 | 1 | 05 Dec 13:17:50 / 93 s |
| `hist.ohlc.solana` | `/coins/{id}/ohlc` | listed | All | 200 | OK | 15 | 48 | 05 Dec 13:00:00 / 19 min |
| `hist.ohlc_range.solana` | `/coins/{id}/ohlc/range` | listed | Analyst+ | 200 | OK | 98 | 31 | 05 Dec 05:30:00 / 7.8 h |
| `hist.history.solana` | `/coins/{id}/history` | listed | All | 200 | OK | 17 | 1 |  |
| `hist.circ_supply_chart.solana` | `/coins/{id}/circulating_supply_chart` | listed | Enterprise | 401 | ENTITLEMENT_DENIED | 68 |  |  |
| `hist.global_mcap_chart` | `/global/market_cap_chart` | n/a | Analyst+ | 200 | OK | 76 | 1 | 05 Dec 05:30:00 / 7.8 h |
| `news.latest` | `/news` | n/a | Analyst+ | 200 | OK | 78 | 5 | 05 Dec 13:11:01 / 8 min |
| `news.coin.solana` | `/news?coin_id=` | listed | Analyst+ | 200 | OK | 86 | 5 | 05 Dec 12:05:43 / 74 min |
| `insights.latest` | `/insights` | n/a | Analyst+ | 200 | OK | 103 | 5 | 05 Dec 12:25:48 / 54 min |
| `insights.coin.solana` | `/insights?coin_id=` | listed | Analyst+ | 200 | OK | 87 | 5 | 05 Dec 09:25:49 / 3.9 h |
| `insights.coin.nvidia-xstock` | `/insights?coin_id=` | equity | Analyst+ | 200 | OK | 79 | 5 | 02 Dec 04:26:27 / 3.4 d |
| `sentiment.fear_greed.30d` | `/global/fear_and_greed_chart` | n/a | Analyst+ | 200 | OK | 81 | 1 | 04 Dec 05:30:00 / 31.8 h |
| `mf.coins` | `/coins/megafilter` | listed | Analyst+ | 200 | OK | 177 | 20 | 05 Dec 13:18:52 / 35 s |
| `mf.pools.solana` | `/onchain/pools/megafilter` | longtail | Analyst+ | 200 | OK | 259 | 20 |  |
| `sec.token_info.bonk` | `/onchain/networks/{network}/tokens/{address}/info` | longtail | All | 200 | OK | 178 | 1 | 05 Dec 13:10:40 / 9 min |
| `sec.token_info.nvdax` | `/onchain/networks/{network}/tokens/{address}/info` | equity | All | 200 | OK | 164 | 3 | 05 Dec 13:17:53 / 95 s |
| `sec.token_info.usdc` | `/onchain/networks/{network}/tokens/{address}/info` | stable | All | 200 | OK | 145 | 1 | 05 Dec 13:18:21 / 67 s |
| `oc.token.wif` | `/onchain/networks/{network}/tokens/{address}` | longtail | All | 200 | OK | 244 | 1 |  |
| `oc.onchain_price.multi` | `/onchain/simple/networks/{network}/token_price/{addresses}` | longtail+equity+stable | All | 200 | OK | 134 | 1 |  |
| `oc.token_pools.bonk` | `/onchain/networks/{network}/tokens/{address}/pools` | longtail | All | 200 | OK | 225 | 20 |  |
| `oc.token_pools.nvdax` | `/onchain/networks/{network}/tokens/{address}/pools` | equity | All | 200 | OK | 309 | 20 |  |
| `oc.trending_search_pools` | `/onchain/pools/trending_search` | longtail | Analyst+ | 200 | OK | 486 | 3 |  |
| `oc.categories` | `/onchain/categories` | n/a | Analyst+ | 200 | OK | 553 | 50 |  |
| `oc.pool_ohlcv.bonk` | `/onchain/networks/{network}/pools/{pool}/ohlcv/{timeframe}` | longtail | All | 200 | OK | 174 | 24 | 05 Dec 12:30:00 / 50 min |
| `trades.pool.bonk` | `/onchain/networks/{network}/pools/{pool}/trades` | longtail | All | 200 | OK | 1795 | 300 | 05 Dec 13:19:16 / 16 s |
| `oc.token_ohlcv.bonk` | `/onchain/networks/{network}/tokens/{token}/ohlcv/{timeframe}` | longtail | Analyst+ | 200 | OK | 182 | 30 | 05 Dec 05:30:00 / 7.8 h |
| `trades.token.bonk` | `/onchain/networks/{network}/tokens/{token}/trades` | longtail | Analyst+ | 200 | OK | 1371 | 300 | 05 Dec 13:19:30 / 4 s |
| `trades.token.nvdax` | `/onchain/networks/{network}/tokens/{token}/trades` | equity | Analyst+ | 200 | OK | 853 | 300 | 05 Dec 13:19:31 / 5 s |
| `traders.top.bonk` | `/onchain/networks/{network_id}/tokens/{token}/top_traders` | longtail | Analyst+ (beta) | 404 | ASSET_UNSUPPORTED | 96 |  |  |
| `traders.top.wif` | `/onchain/networks/{network_id}/tokens/{token}/top_traders` | longtail | Analyst+ (beta) | 200 | OK | 1365 | 10 |  |
| `traders.top.nvdax` | `/onchain/networks/{network_id}/tokens/{token}/top_traders` | equity | Analyst+ (beta) | 200 | OK | 1064 | 10 |  |
| `oc.dexes.solana` | `/onchain/networks/{network}/dexes` | n/a | All | 200 | OK | 96 | 40 |  |
| `oc.dex_pools.pumpswap` | `/onchain/networks/{network}/dexes/{dex}/pools` | longtail | All | 200 | OK | 226 | 20 |  |
| `liq.events.pumpswap` | `/onchain/networks/{network}/pools/{pool}/liquidity_events` | longtail | Analyst+ | 200 | EMPTY | 108 | 0 |  |
| `oc.dex_pools.meteora-damm-v2` | `/onchain/networks/{network}/dexes/{dex}/pools` | longtail | All | 200 | OK | 421 | 20 |  |
| `liq.events.meteora_damm_v2` | `/onchain/networks/{network}/pools/{pool}/liquidity_events` | longtail | Analyst+ | 200 | OK | 341 | 1 | 05 Dec 04:22:29 / 9.0 h |
| `liq.events.bonk_top_pool` | `/onchain/networks/{network}/pools/{pool}/liquidity_events` | longtail | Analyst+ | 400 | INVALID_PARAM | 306 |  |  |
| `holders.top.bonk` | `/onchain/networks/{network}/tokens/{address}/top_holders` | longtail | Analyst+ (beta) | 200 | OK | 118 | 20 | 05 Dec 13:10:40 / 9 min |
| `holders.top.nvdax` | `/onchain/networks/{network}/tokens/{address}/top_holders` | equity | Analyst+ (beta) | 200 | OK | 298 | 20 | 05 Dec 13:17:53 / 110 s |
| `holders.top.usdc` | `/onchain/networks/{network}/tokens/{address}/top_holders` | stable | Analyst+ (beta) | 200 | OK | 118 | 10 | 05 Dec 13:18:21 / 82 s |
| `holders.chart.bonk` | `/onchain/networks/{network}/tokens/{token}/holders_chart` | longtail | Analyst+ | 200 | OK | 109 | 24 | 05 Dec 05:30:00 / 7.8 h |
| `holders.chart.nvdax` | `/onchain/networks/{network}/tokens/{token}/holders_chart` | equity | Analyst+ | 200 | OK | 124 | 26 | 05 Dec 05:30:00 / 7.8 h |
| `wallet.balances.solana` | `/onchain/wallets/{address}/balances` | longtail | Analyst+ | 200 | OK | 590 | 1 | 05 Dec 13:19:29 / 16 s |
| `wallet.transfers.solana` | `/onchain/networks/{network}/wallets/{address}/transfers` | longtail | Analyst+ | 200 | OK | 303 | 6 | 05 Dec 01:05:59 / 12.2 h |
| `wallet.trades.solana` | `/onchain/networks/{network}/wallets/{address}/trades` | longtail | Analyst+ | 200 | EMPTY | 119 | 0 |  |
| `wallet.pnl.solana` | `/onchain/wallets/{address}/pnl` | longtail | Analyst+ | 200 | EMPTY | 578 | 0 |  |
| `wallet.trades.solana_active` | `/onchain/networks/{network}/wallets/{address}/trades` | equity | Analyst+ | 200 | OK | 187 | 10 | 05 Dec 06:23:58 / 6.9 h |
| `wallet.pnl.solana_active` | `/onchain/wallets/{address}/pnl` | equity | Analyst+ | 200 | OK | 553 | 1 |  |
| `wallet.pnl.evm_doc_example` | `/onchain/wallets/{address}/pnl` | evm (docs example wallet) | Analyst+ | 200 | OK | 188 | 2 |  |
| `deriv.tickers` | `/derivatives` | listed+equity | All | 200 | OK | 386 | 100 | 05 Dec 13:11:08 / 9 min |
| `deriv.underlyings_list` | `/derivatives/underlyings/list` | listed+equity | All | 200 | OK | 15 | 1707 |  |
| `deriv.underlyings.sol_btc` | `/derivatives/underlyings` | listed | Analyst+ | 200 | OK | 185 | 2 |  |
| `deriv.underlyings.rwa` | `/derivatives/underlyings` | equity | Analyst+ | 200 | OK | 167 | 10 |  |
| `deriv.exchanges` | `/derivatives/exchanges` | n/a | All | 200 | OK | 88 | 10 |  |
| `rwa.list` | `/rwas/list` | equity | All | 200 | OK | 18 | 1912 |  |
| `rwa.markets.stock` | `/rwas/markets` | equity | All | 200 | OK | 253 | 10 | 05 Dec 13:18:20 / 91 s |
| `rwa.detail.nvidia` | `/rwas/{id}` | equity | All | 200 | OK | 111 | 1 | 05 Dec 13:18:20 / 91 s |
| `rwa.tickers.nvidia` | `/rwas/{id}/tickers` | equity | All | 200 | OK | 249 | 100 | 05 Dec 13:17:54 / 117 s |
| `rwa.market_chart.nvidia` | `/rwas/{id}/market_chart` | equity | All | 200 | OK | 154 | 1 | 05 Dec 12:30:00 / 50 min |
| `rwa.issuers_list` | `/rwas/issuers/list` | equity | All | 200 | OK | 14 | 34 |  |
| `rwa.issuer.xstocks-ecosystem` | `/rwas/issuers/{id}` | equity | All | 200 | OK | 143 | 1 | 05 Dec 11:30:00 / 110 min |
| `ws.handshake` | `wss://stream.coingecko.com/v1 (connect only)` | n/a | Basic+ (beta) | WS | OK | 141 |  |  |
| `usage.key.after` | `/key` | n/a | Paid | 200 | OK | 212 | 1 |  |

Field lists, null fields, pagination headers and a truncated first-row sample for each call are in `audit-run.json`.

## 6. Findings that matter for AXIOR

**Unlocked by the current key (tested 200 today, not yet used by AXIOR):**
1. **Holder intelligence on Solana**: top holders (beta), the distribution buckets in token info, and daily holder-count history all work for BONK, NVDAx and USDC.
2. **Token risk inputs**: GT score with its five sub-scores, mint/freeze authority and developer holding %. These are useful as a third-party cross-check next to AXIOR's own Token-2022 decoder.
3. **Live trade tape and smart money**: token trades within seconds, top traders by realised P&L (WIF, NVDAx), and wallet trades and P&L for public addresses.
4. **Coin insights and news**: per-coin feeds with `total` headers. They are ready to show as clearly attributed third-party context.
5. **Derivatives OI and funding by underlying** (`/derivatives/underlyings`), including 859 RWA underlyings with OI change over 1 h and 24 h.
6. **RWA tickers and history for `nvidia`**, plus the xStocks issuer view (907 tokens).
7. **Fear & Greed history** (daily), the global market-cap chart, and the coins and pools megafilters.
8. **WebSocket** connects with this key. Streaming would cost 0.1 credit per response and is beta with no SLA.

**Hard gaps:**
- **Enterprise only:** circulating and total supply history (401/10005). Also, per the docs: `/onchain/simple/token_price/multi`, `/onchain/tokens/multi`, and the `interval` parameter on some charts.
- **NOT_IN_DOCS:** funding-rate, basis and OI history, and the funding interval. So funding still cannot be annualised or backtested from CoinGecko, which matches the existing `BLOCKED_EXTERNAL_DEPENDENCY` row.
- **NOT_IN_DOCS:** a dedicated token-security scan. Honeypot status was `unknown` on every Solana token tested.
- **Coverage:** top traders 404 for BONK. Liquidity events only for PumpSwap and Meteora DAMM v2 pools, so none of the registry assets' main pools. Some RWAs (e.g. GraniteShares ETF) have empty tickers and charts. `/rwas/{id}` returned metadata only.
- **Quality:** ticker `trust_score` null; holder labels sparse; top-trader unrealised P&L and balance often null; insight age varies by asset (3.4 days for NVDAx).
- **Webhooks:** not tested. Only coin-level events, so they cannot replace AXIOR's position monitors.

## 7. Existing AXIOR integration reviewed

| Area | Location | Observation |
|---|---|---|
| Client | `packages/coingecko/src/client.ts` | TTL cache, in-flight de-dup, per-minute limiter, 429 backoff. On 401/403/10005 it retries once, then marks the endpoint `PLAN_RESTRICTED` for 5 min and serves stale. Ready for new endpoints as is. |
| Endpoints | `packages/coingecko/src/endpoints.ts` | Wraps ping, markets, simple price, OHLC, market_chart, coin detail, search, trending, categories, derivatives (+ exchanges), RWA markets/detail/issuers, trending/new pools, pool megafilter, pool OHLCV. **Not wrapped:** insights, news, fear & greed, token info, holders, holders chart, trades, top traders, liquidity events, wallets, derivatives underlyings, RWA tickers/chart, coins megafilter. |
| Normalisation | `packages/coingecko/src/normalize.ts` | `normalizeDerivative` (funding period unknown, so not annualised) and `assessPool` (long-tail liquidity checks). |
| Config | `packages/config/src/env.ts` | `resolveCoinGecko` picks pro/demo/keyless and rejects a pro key on the public base. |
| Registry | `packages/asset-registry` | 19 verified mints with `coingeckoId`; used for every asset in this audit. |
| Routes | `apps/web/src/app/api/v1/*` | markets, prices, charts, search, funding, rwa (+ intelligence), usage, and others. No intelligence route uses the endpoints audited here. |
| Database | `packages/database/src/schema.ts` | `market_snapshots` and `funding_snapshots` already exist. They could store derived history that CoinGecko does not provide (e.g. a funding history built from snapshots). |
| Matrix | `docs/CAPABILITY_MATRIX.md`, `apps/web/src/lib/capabilities.ts` | Unchanged by this audit, except a pointer row to this document. |

## 8. Machine-readable registry

The full registry, with endpoints, null fields, limitations and per-call evidence, is `docs/evidence/coingecko/capability-registry.json`. Compact form:

```json
{
  "schema": "axior.coingecko.capability-registry/v1",
  "generatedAt": "2026-12-05T13:19:55+05:30",
  "plan": {
    "plan": "Other",
    "rate_limit_request_per_minute": 500,
    "monthly_call_credit": 500000,
    "current_total_monthly_calls": 641,
    "current_remaining_monthly_calls": 499359
  },
  "budget": {
    "restCallsPass1": 74,
    "restCallsPass2": 79,
    "websocketHandshakes": 2,
    "monthlyCounterBefore": 496,
    "monthlyCounterAfter": 641,
    "creditsUsed": 145
  },
  "families": [
    {
      "id": "market_data_fundamentals",
      "capability": "Market data and token fundamentals",
      "docTier": "All plans; supply_breakdown, top_gainers_losers, list/new Analyst+",
      "classification": "OK",
      "coverage": {
        "listed": "OK bitcoin, solana",
        "solanaLongTail": "OK bonk, dogwifcoin (by mint)",
        "tokenizedEquity": "OK nvidia-xstock (id + mint)",
        "stablecoin": "OK usd-coin (id + mint)"
      },
      "axiorStatus": "NOT_WIRED (upstream observation only)",
      "evidence": [
        "md.simple_price.multi",
        "md.token_price.solana",
        "md.coins_markets",
        "md.coin_detail.solana",
        "md.coin_detail.nvidia-xstock",
        "md.coin_contract.wif",
        "md.coin_tickers.bonk",
        "md.supply_breakdown.solana",
        "md.top_gainers_losers",
        "md.coins_list_new",
        "md.categories",
        "md.trending",
        "md.global"
      ]
    },
    {
      "id": "historical_ohlc",
      "capability": "Historical market data and OHLC",
      "docTier": "All; ranges Analyst+; supply charts Enterprise",
      "classification": "OK (supply charts ENTITLEMENT_DENIED)",
      "coverage": {
        "listed": "OK bitcoin, solana",
        "solanaLongTail": "OK bonk (range, pool + token OHLCV with volume)",
        "tokenizedEquity": "OK nvidia-xstock (30 d hourly)",
        "stablecoin": "OK USDC contract chart (min 0.99898, max 0.99987 over 7 d)"
      },
      "axiorStatus": "NOT_WIRED (upstream observation only)",
      "evidence": [
        "hist.market_chart.bitcoin",
        "hist.market_chart.nvidia-xstock",
        "hist.market_chart_range.bonk",
        "hist.contract_chart.usdc",
        "hist.ohlc.solana",
        "hist.ohlc_range.solana",
        "hist.history.solana",
        "hist.circ_supply_chart.solana",
        "hist.global_mcap_chart",
        "oc.pool_ohlcv.bonk",
        "oc.token_ohlcv.bonk"
      ]
    },
    {
      "id": "coin_insights",
      "capability": "Coin Insights AI endpoint",
      "docTier": "Analyst+",
      "classification": "OK",
      "coverage": {
        "listed": "OK solana (5,683 total per header)",
        "solanaLongTail": "not tested (budget)",
        "tokenizedEquity": "OK nvidia-xstock (163 total)",
        "stablecoin": "not tested"
      },
      "axiorStatus": "NOT_WIRED (upstream observation only)",
      "evidence": [
        "insights.latest",
        "insights.coin.solana",
        "insights.coin.nvidia-xstock"
      ]
    },
    {
      "id": "news",
      "capability": "Cryptocurrency news endpoint",
      "docTier": "Analyst+",
      "classification": "OK",
      "coverage": {
        "listed": "OK solana filter",
        "solanaLongTail": "not tested",
        "tokenizedEquity": "not tested",
        "stablecoin": "not tested"
      },
      "axiorStatus": "NOT_WIRED (upstream observation only)",
      "evidence": [
        "news.latest",
        "news.coin.solana"
      ]
    },
    {
      "id": "sentiment_fear_greed",
      "capability": "Global sentiment and Fear & Greed history",
      "docTier": "Analyst+",
      "classification": "OK",
      "coverage": {
        "listed": "global only",
        "solanaLongTail": "n/a",
        "tokenizedEquity": "n/a",
        "stablecoin": "n/a"
      },
      "axiorStatus": "NOT_WIRED (upstream observation only)",
      "evidence": [
        "sentiment.fear_greed.30d"
      ]
    },
    {
      "id": "megafilters",
      "capability": "Coin and pool megafilters",
      "docTier": "Analyst+",
      "classification": "OK",
      "coverage": {
        "listed": "OK",
        "solanaLongTail": "OK (solana, checks=good_gt_score)",
        "tokenizedEquity": "filterable by category",
        "stablecoin": "OK"
      },
      "axiorStatus": "NOT_WIRED (upstream observation only)",
      "evidence": [
        "mf.coins",
        "mf.pools.solana"
      ]
    },
    {
      "id": "token_security_gt_score",
      "capability": "Token security and GeckoTerminal scores",
      "docTier": "All",
      "classification": "OK (partial security coverage)",
      "coverage": {
        "listed": "n/a",
        "solanaLongTail": "OK BONK: gt_score 59.6, mint/freeze authority no",
        "tokenizedEquity": "OK NVDAx: gt_score 79.2, mint/freeze authority yes",
        "stablecoin": "OK USDC: gt_score 79.2, mint/freeze authority yes"
      },
      "axiorStatus": "NOT_WIRED (upstream observation only)",
      "evidence": [
        "sec.token_info.bonk",
        "sec.token_info.nvdax",
        "sec.token_info.usdc"
      ]
    },
    {
      "id": "holders_top",
      "capability": "Holder distribution and top holders",
      "docTier": "Analyst+ (beta)",
      "classification": "OK",
      "coverage": {
        "listed": "n/a",
        "solanaLongTail": "OK BONK top10 40.8%",
        "tokenizedEquity": "OK NVDAx top10 64.3%",
        "stablecoin": "OK USDC top10 37.4%"
      },
      "axiorStatus": "NOT_WIRED (upstream observation only)",
      "evidence": [
        "holders.top.bonk",
        "holders.top.nvdax",
        "holders.top.usdc"
      ]
    },
    {
      "id": "holders_chart",
      "capability": "Historical holder charts",
      "docTier": "Analyst+",
      "classification": "OK",
      "coverage": {
        "listed": "n/a",
        "solanaLongTail": "OK BONK 1,027,347 -> 1,015,166",
        "tokenizedEquity": "OK NVDAx 190,856 -> 236,068",
        "stablecoin": "not tested"
      },
      "axiorStatus": "NOT_WIRED (upstream observation only)",
      "evidence": [
        "holders.chart.bonk",
        "holders.chart.nvdax"
      ]
    },
    {
      "id": "trades_top_traders",
      "capability": "Top traders and token trades",
      "docTier": "Trades All/Analyst+; top traders Analyst+ beta",
      "classification": "OK (top traders ASSET_UNSUPPORTED for BONK)",
      "coverage": {
        "listed": "n/a",
        "solanaLongTail": "trades OK BONK; top traders OK WIF, 404 for BONK",
        "tokenizedEquity": "OK NVDAx trades and top traders",
        "stablecoin": "not tested"
      },
      "axiorStatus": "NOT_WIRED (upstream observation only)",
      "evidence": [
        "trades.pool.bonk",
        "trades.token.bonk",
        "trades.token.nvdax",
        "traders.top.bonk",
        "traders.top.wif",
        "traders.top.nvdax"
      ]
    },
    {
      "id": "liquidity_events",
      "capability": "Liquidity events",
      "docTier": "Analyst+",
      "classification": "OK (narrow DEX coverage)",
      "coverage": {
        "listed": "n/a",
        "solanaLongTail": "Meteora DAMM v2 pool: 1 'remove' event; PumpSwap top pool: EMPTY; BONK Orca pool: 400",
        "tokenizedEquity": "not supported (NVDAx trades on Raydium CLMM)",
        "stablecoin": "not tested"
      },
      "axiorStatus": "NOT_WIRED (upstream observation only)",
      "evidence": [
        "liq.events.pumpswap",
        "liq.events.meteora_damm_v2",
        "liq.events.bonk_top_pool"
      ]
    },
    {
      "id": "wallets",
      "capability": "Wallet balances, transfers, trades and P&L",
      "docTier": "Analyst+",
      "classification": "OK",
      "coverage": {
        "listed": "n/a",
        "solanaLongTail": "OK (public BONK top-holder wallet: balances 96 holdings, transfers; trades and P&L EMPTY for that wallet)",
        "tokenizedEquity": "OK (public NVDAx top-trader wallet: trades, P&L 216 tokens)",
        "stablecoin": "USDC within balances"
      },
      "axiorStatus": "NOT_WIRED (upstream observation only)",
      "evidence": [
        "wallet.balances.solana",
        "wallet.transfers.solana",
        "wallet.trades.solana",
        "wallet.pnl.solana",
        "wallet.trades.solana_active",
        "wallet.pnl.solana_active",
        "wallet.pnl.evm_doc_example"
      ]
    },
    {
      "id": "derivatives",
      "capability": "Derivatives funding rates, basis and open interest",
      "docTier": "All; underlyings with data Analyst+",
      "classification": "OK (current snapshot only)",
      "coverage": {
        "listed": "OK bitcoin, solana (OI, funding, OI change 1h/24h)",
        "solanaLongTail": "not listed as underlyings",
        "tokenizedEquity": "OK 859 RWA underlyings (e.g. gold, anthropic, leveraged ETFs)",
        "stablecoin": "n/a"
      },
      "axiorStatus": "NOT_WIRED (upstream observation only)",
      "evidence": [
        "deriv.tickers",
        "deriv.underlyings_list",
        "deriv.underlyings.sol_btc",
        "deriv.underlyings.rwa",
        "deriv.exchanges"
      ]
    },
    {
      "id": "rwa",
      "capability": "RWA markets, issuers, tickers and historical data",
      "docTier": "All",
      "classification": "OK",
      "coverage": {
        "listed": "n/a",
        "solanaLongTail": "n/a",
        "tokenizedEquity": "OK nvidia: tickers on 100 venues incl. raydium-clmm, 721-point 30 d chart; xStocks issuer 907 tokens",
        "stablecoin": "n/a"
      },
      "axiorStatus": "NOT_WIRED (upstream observation only)",
      "evidence": [
        "rwa.list",
        "rwa.markets.stock",
        "rwa.detail.nvidia",
        "rwa.tickers.nvidia",
        "rwa.market_chart.nvidia",
        "rwa.issuers_list",
        "rwa.issuer.xstocks-ecosystem"
      ]
    },
    {
      "id": "onchain_discovery",
      "capability": "On-chain token/pool data (supporting)",
      "docTier": "All; trending_search and categories Analyst+",
      "classification": "OK",
      "coverage": {
        "listed": "n/a",
        "solanaLongTail": "OK WIF, BONK",
        "tokenizedEquity": "OK NVDAx (top pool Raydium CLMM NVDAx/USDC, reserve ~$2.39M)",
        "stablecoin": "OK USDC"
      },
      "axiorStatus": "NOT_WIRED (upstream observation only)",
      "evidence": [
        "oc.token.wif",
        "oc.onchain_price.multi",
        "oc.token_pools.bonk",
        "oc.token_pools.nvdax",
        "oc.dexes.solana",
        "oc.trending_search_pools",
        "oc.categories"
      ]
    },
    {
      "id": "websocket",
      "capability": "WebSocket access",
      "docTier": "Basic+ (beta, no SLA)",
      "classification": "OK (handshake only)",
      "coverage": {
        "listed": "not subscribed",
        "solanaLongTail": "not subscribed",
        "tokenizedEquity": "not subscribed",
        "stablecoin": "not subscribed"
      },
      "axiorStatus": "NOT_WIRED (upstream observation only)",
      "evidence": [
        "ws.handshake"
      ]
    },
    {
      "id": "webhooks",
      "capability": "Webhook access",
      "docTier": "Basic+ (beta)",
      "classification": "NOT_TESTED",
      "coverage": {
        "listed": "n/a",
        "solanaLongTail": "n/a",
        "tokenizedEquity": "n/a",
        "stablecoin": "n/a"
      },
      "axiorStatus": "NOT_WIRED (upstream observation only)",
      "evidence": []
    },
    {
      "id": "api_usage",
      "capability": "API usage and rate limits",
      "docTier": "Paid",
      "classification": "OK",
      "coverage": {
        "listed": "n/a",
        "solanaLongTail": "n/a",
        "tokenizedEquity": "n/a",
        "stablecoin": "n/a"
      },
      "axiorStatus": "NOT_WIRED (upstream observation only)",
      "evidence": [
        "usage.key.before",
        "usage.key.after"
      ]
    }
  ],
  "notInDocs": [
    "Funding-rate, basis and open-interest history; funding interval",
    "Dedicated token-security/audit endpoint (beyond token info gt_score, authorities, honeypot flag)",
    "Per-asset sentiment score"
  ]
}
```

## 9. Reproducing

```bash
pnpm tsx scripts/coingecko-audit.ts   # needs COINGECKO_API_KEY (env or apps/web/.env.local); about 80 calls, about 70 credits
```

The script refuses to write if the key appears anywhere in its output. It makes one call per endpoint and asset class, never retries, and skips the rest of a family after a 401/403. The AXIOR Intelligence implementation plan built on these results is in [`docs/INTELLIGENCE_PLAN.md`](./INTELLIGENCE_PLAN.md).
