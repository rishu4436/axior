# AXIOR Intelligence: implementation plan

Plan date: 5 December 2026 (IST). Input: [`COINGECKO_CAPABILITY_AUDIT.md`](./COINGECKO_CAPABILITY_AUDIT.md) and `docs/evidence/coingecko/capability-registry.json`.

This is a **plan**. Nothing in it is implemented by the audit PR, and no feature status in `docs/CAPABILITY_MATRIX.md` changes until a phase ships with its own tests and evidence. Transaction broadcasting stays disabled (`MAINNET_BROADCAST_ENABLED=false`, `AUTONOMOUS_EXECUTION_ENABLED=false`).

## Ground rules (every phase)

1. **Every analytical output is an evidence envelope.** Proposed type, an extension of the existing `CgEnvelope`:
   ```ts
   interface Finding<T> {
     value: T | null;
     availability: "AVAILABLE" | "PARTIAL" | "STALE" | "EMPTY" | "ASSET_UNSUPPORTED" | "ENTITLEMENT_DENIED" | "NOT_IN_DOCS" | "NOT_IMPLEMENTED";
     sources: { provider: "coingecko" | "geckoterminal" | "pyth-hermes" | "jupiter" | "solana-rpc" | "axior"; endpoint: string; fetchedAt: string; sourceTimestamp: string | null }[];
     method: string;      // deterministic function that produced value, e.g. "financial-engine/indicators.rsi(14)"
     computedAt: string;  // ISO, rendered in IST in the UI
     caveats: string[];   // e.g. "funding period not reported; not annualised"
   }
   ```
   A null `value` with an honest `availability` is always preferred over a guess.
2. **Deterministic first.** Numbers come from `@axior/financial-engine`, `@axior/strategy` and the other packages. Third-party text (CoinGecko insights and news) is shown as attributed third-party content, never restated as AXIOR's own conclusion. AI (phase 5) may only explain findings that already exist and must cite their sources.
3. **Freshness gates.** Each finding has a maximum age (taken from the audit's observed cadence). Past it, the finding renders `STALE` with its source timestamp.
4. **Plan-aware.** Availability comes from the registry and from the client's existing `PLAN_RESTRICTED` handling. An Enterprise-only or untested capability shows as unavailable, not as an empty chart.
5. **Budget.** All calls go through the existing `CoinGeckoClient` (TTL cache, in-flight de-dup, limiter). Each phase states its expected credit draw.

## Area-by-area mapping

Data status uses the audit classes. "AXIOR module" lists what is reused; "New" lists what each phase adds.

| Area | CoinGecko data (status from audit) | Other sources | AXIOR modules reused | New work | Phase |
|---|---|---|---|---|---|
| **Fundamental analysis** | `/coins/{id}`, `/coins/markets`, `/coins/{id}/supply_breakdown` (**OK**); supply history charts (**ENTITLEMENT_DENIED**, Enterprise); RWA detail (**OK**, metadata only) | Token-2022 mint decoder (supply, authorities) | `packages/coingecko` client and `coinDetail`; `asset-registry`; `server/rwa-intel.ts` | Wrappers for `supply_breakdown` and the coins megafilter. Fundamentals card (MC/FDV ratio, circulating/total, categories, platforms). Supply history comes only from AXIOR snapshots, never from CoinGecko charts. | 1–2 |
| **Technical analysis** | `/coins/{id}/ohlc` (+`/range` Analyst+), `market_chart` (**OK**, 30-min/hourly/daily); on-chain pool and token OHLCV with volume (**OK**) | Pyth Hermes for equity underlyings | `financial-engine/indicators.ts` (sma, ema, rsi, macd, bollinger, atr, vwap, historicalVolatility); `strategy/signals.ts`, `strategy/data.ts` | Token OHLCV wrapper. A TA summary per asset (trend, momentum, volatility regime), each indicator a `Finding` that names its candle source and granularity. VWAP and ATR use the on-chain OHLCV, because the CEX OHLC has no volume. | 2 |
| **On-chain intelligence** | token data/info, token pools, pool trades, token trades (**OK**), top traders (**OK**; **ASSET_UNSUPPORTED** for BONK), liquidity events (**OK**, only PumpSwap/Meteora DAMM v2) | Solana RPC (`packages/solana/inspect.ts`) | `coingecko/normalize.ts assessPool`; `onchainPoolOhlcv`, `onchainTrendingPools` | Wrappers: token info, token trades, top traders, liquidity events. Flow metrics: buy/sell counts and unique traders, from pool `transactions`. Liquidity events only where supported, otherwise `ASSET_UNSUPPORTED`. | 2 |
| **AI insights** | `/insights` (**OK**, title/description/posted_at only) | none | none yet (the Intelligence page lists "AI explanations: NOT_IMPLEMENTED") | Phase 3: an insights panel that labels items "CoinGecko insight (third-party, AI-generated per CoinGecko docs)" with `posted_at`. Phase 5: optional AXIOR explanations that only paraphrase `Finding`s and cite their sources; stays off until a model provider is configured. | 3, 5 |
| **News** | `/news` (**OK**, url/source/posted_at; mixed language) | none | none | News wrapper with `coin_id` and `language=en`. A panel per held or watched asset. Every item links its original source URL. No AXIOR-generated sentiment from headlines. | 3 |
| **Token security** | token info `gt_score`, sub-scores, mint/freeze authority, `is_honeypot` (**OK**, honeypot `unknown` on Solana); dedicated scanner (**NOT_IN_DOCS**) | AXIOR Token-2022 decoder (permanent delegate, pausable, ScaledUiAmount) | `asset-registry` issuer profiles; milestone-2 mint decoder; `normalize.assessPool` | A risk card that sets GT score next to AXIOR's on-chain decode. When the two disagree, both are shown. An `unknown` honeypot stays "unknown", never "safe". | 2 |
| **Holder intelligence** | top holders (**OK**, beta, labels sparse), distribution buckets (**OK**), holders chart (**OK**, daily with gaps) | Solana RPC for exact supply | `database` (new `holder_snapshots` table proposed) | Concentration metrics (top-1, top-10, a Herfindahl index over the top 40) and the 30-day holder-count trend with gaps marked. Unlabelled whales stay "unlabelled". | 2 |
| **Derivatives** | `/derivatives` (**OK**, 28k tickers), `/derivatives/underlyings` (**OK**, OI + OI change + funding); funding, basis and OI history (**NOT_IN_DOCS**) | Jupiter Perps (`@axior/perps`) | `normalize.normalizeDerivative`; `financial-engine/funding.ts`; `funding_snapshots` table; `/api/v1/funding` | An underlyings wrapper and an OI/funding positioning view. Funding stays per-period and un-annualised (the interval is unknown). History comes only from AXIOR's own `funding_snapshots`, and backtests on it are labelled with their start date. | 2 |
| **Market narratives** | categories, trending, top gainers/losers, coins + pools megafilter, on-chain categories, trending search pools (**OK**); Fear & Greed daily (**OK**) | none | `endpoints.categories`, `trending`, `onchainMegafilter` | A narrative board: category momentum (24 h MC change), trending coins and pools, the F&G series. Each tile shows its endpoint and timestamp. | 3 |
| **RWA research** | `/rwas/markets`, tickers, market_chart, issuers (**OK**); some RWAs empty; `/rwas/{id}` metadata only | Pyth Hermes (TSLA and QQQ entitled; others NOT_ENTITLED) | `financial-engine/rwa.ts` (`rwaPremium`, `assessTrackerPremium`); `server/rwa-reference.ts`, `rwa-intel.ts`; `alerts/marketHours.ts` | RWA tickers and chart wrappers. Venue-liquidity view (CEX vs Solana DEX). Premium/discount remains Hermes-gated (MARKET_CLOSED handling unchanged). RWAs with empty tickers show `EMPTY`. | 2 |
| **Portfolio analysis** | wallet balances, P&L, trades, transfers (**OK** on public addresses; EMPTY for wallets without indexed DEX trades; native SOL transfers unsupported) | Solana RPC balances; paper-trading ledger | `paper-trading`, `financial-engine/performance.ts`, `spot.ts`, `portfolio_snapshots` table | Read-only wallet analytics for the user's connected address only, server-side. CoinGecko P&L is shown as "CoinGecko-computed", next to AXIOR's own ledger P&L; the two are never merged. | 4 |
| **Pre-trade execution intelligence** | pool reserves and trades (**OK**), token info risk (**OK**), holders (**OK**), liquidity events (narrow) | Jupiter quotes (`/build`), `server/cost.ts` | `financial-engine/costv2.ts` (True Cost V2), `spot.ts shortfallBps`, `server/execution.ts`, `normalize.assessPool`, `alerts` | A pre-trade checklist shown before the user confirms a quote: liquidity depth vs size, recent tape volatility, concentration, GT/authority flags, true-cost projection. Advisory only. It never signs, sends or auto-executes, and fork/paper labelling is unchanged. | 4 |

## Phases

| Phase | Deliverable | Exit criteria | Est. credits/day* |
|---|---|---|---|
| **0 (done, this PR)** | Capability audit, registry, this plan | Merged; evidence redacted; gitleaks clean | 145 (one-off) |
| **1: Data layer** | Typed wrappers for the audited endpoints in `packages/coingecko/src/endpoints.ts`, with TTLs from the observed cadence; a `Finding` envelope; a registry-driven capability gate; redacted fixture tests | Unit tests on recorded fixtures; no new UI; keyless and demo plans degrade to `ENTITLEMENT_DENIED` | ~0 (tests use fixtures) |
| **2: Deterministic analytics** | Fundamentals, TA, on-chain flow, token risk, holder concentration, derivatives positioning, RWA venue view, as server routes under `/api/v1/intelligence/*` | Each finding renders source, timestamp and availability; browser tests assert the labels; matrix rows added as `READ_ONLY` only after live verification | ~2–5k with caching, scoped to held/watched assets |
| **3: Context feeds** | News, insights, narratives, Fear & Greed panels | Attribution and links on every item; stale handling | ~1k |
| **4: Portfolio and pre-trade** | Wallet analytics for the connected address; pre-trade checklist next to the existing quote/True Cost flow | No signing or broadcast path touched; paper/fork labels unchanged; e2e tests | ~1–3k |
| **5: Optional AI explanations** | Explanations limited to existing findings, with citations | Model provider configured explicitly; refuses to output numbers that are not in findings; off by default | n/a |
| **Later: streaming** | WebSocket C1/G2 for watched assets only | Budget cap (0.1 credit per response); reconnect with backoff; beta, no SLA | depends on subscriptions |

\* Estimates against the 500,000 monthly credits on the current key. They will be measured and recorded when each phase ships.

## Known blockers carried forward

- Funding, basis and OI history and the funding interval are **NOT_IN_DOCS**, so funding-strategy backtests stay `BLOCKED_EXTERNAL_DEPENDENCY` until AXIOR's own `funding_snapshots` accumulate enough history.
- Supply history is **Enterprise-only**.
- Honeypot detection is `unknown` on Solana, and there is no dedicated security endpoint.
- Top traders do not cover every asset (BONK 404). Liquidity events only cover PumpSwap and Meteora DAMM v2.
- Webhooks are untested, and their event set does not cover positions or pools.
- Hermes equity entitlement still covers only TSLA, QQQ and VOO (milestone-2 finding).
