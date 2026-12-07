# Implementation log

All times are IST (UTC+5:30). All work was done during the Long Tail competition period, starting 2026-12-04.

## 2026-12-04, milestone 1 (spec Phases A–E)

| Time (IST) | Commit | Work |
|---|---|---|
| 13:38 | 7e4f17f | Monorepo scaffold (pnpm, TS strict). Fixed-point `Dec` financial engine (bigint, 18 dp, explicit rounding): spot, perps, funding, financing, RWA premium, true cost, performance, indicators. Zod env validation with broadcast hard-off. CoinGecko client (TTL cache, in-flight dedupe, sliding-window limiter, 429 backoff, plan-restriction detection, stale-while-error) |
| 13:45 | 92a48ec | Asset registry with live cross-verification (CoinGecko + Jupiter Tokens, 19/19 verified). Solana tx inspection (program allowlist, fee payer, compute budget), mainnet genesis check, simulate-only RPC. Jupiter Swap V2 `/order` client. Pure demo trading engine with ledger |
| 13:46 | 7b2b654 | Drizzle schema (33 tables, NUMERIC money, idempotency and non-negative constraints). Migration verified on PGlite |
| 13:49 | 0a020ef | Brand: SVG reconstruction of the AXIOR mark, wordmark, lockups, monochrome, app icon, favicon and OG image from the 16K brand board. Tokens derived from #2563FF / #0B0F1A / #14D4A4 |
| 14:02 | f702715 | Web app (Next.js 16): shell (rail, top bar, ⌘K palette, Demo/Live switch, mobile nav), Markets (8 tabs), trading terminal (lightweight-charts, indicators, fill markers, TP/SL/entry lines, demo spot market/limit, demo SOL perps, live Jupiter quote with true-cost breakdown, prepare + inspect + mainnet simulate), RWA, Portfolio, Funding, Status, Settings, honest roadmap pages |
| 14:13 | 38bfed9 | Playwright browser tests and screenshots. Fixes found by live testing: keyless onchain pools return 401 when `include` is passed (now omitted keyless); a transient keyless 401 is retried once and restrictions last 5 min, not 30; the command palette has dialog semantics and closes on Escape; mobile terminal layout no longer overlaps |
| 14:18 | 9072fee | Security test suite, CI workflow, documentation set |
| 14:40 | f3d12ff | CoinGecko **Pro** key configured in gitignored `apps/web/.env.local` (value never committed). `/ping` status codes: demo-header/public 400, pro-header/pro-base 200. Megafilter and onchain `include=` unlocked (both 200, 20 pools + 28 included). Long-tail tab gains a Megafilter source (default). Token info also 200; not yet a product surface. Docs and capability matrix updated. No Vercel deploy. |

| 15:15 | (this commit) | Deployed to Vercel production as project `axior`. `axior.vercel.app` was taken; public alias is **https://axior-app.vercel.app**. Deployment Protection disabled. Pro key set as a Production Secret (stdin, never committed). Live health/markets/megafilter/Jupiter quote verified; Playwright 25/25 against the production URL. |

### Decisions

- **Next.js route handlers act as the API/BFF** instead of a separate Fastify service. One deployable, and the same server-only boundary for keys. See ARCHITECTURE.md.
- **The demo account lives in browser local storage** (the spec allows local). The Postgres schema is ready for server persistence.
- **No funding annualization**: CoinGecko does not report each venue's funding interval.
- **Live perps are not built**: Jupiter Perps uses keeper-fulfilled position requests and its docs are WIP. The demo perp uses explicit AXIOR assumptions.
- **The simulation taker for evidence** was a public mainnet fee payer taken from a recent successful Jupiter transaction (read-only; no keys involved). Nothing was signed.



## 2026-12-04, milestone 2

Rollback point: production deployment `axior-cczmiawb9-rishu4436s-projects.vercel.app` (`dpl_49FJ7Z3aqtPURpesUyR3quNiz9zf`, commit 57be7b3). See DEPLOYMENT.md.

| Time (IST) | Commit | Work |
|---|---|---|
| 15:39 | 25cef26 | §1 baseline: build-version indicator (rail footer, /status, `/api/v1/version`), 17/19 asset reconciliation, matrix deploy/CI rows, rollback point |
| 15:42 | 09331d7 | §11 CI: PR gate runs Playwright against the branch's Vercel preview once it serves the PR head commit; production e2e workflow on `vercel.deployment.ready` |
| 15:58 | 2ab45e3 | Preview e2e: skip the Vercel toolbar |
| 15:58 | 6c117f9 | §2 spot execution: full lifecycle on a local Surfpool fork, semantic inspection (instruction decoding, ALT verification, signer/fee payer/transfer/authority policy), signed-bytes binding, headless Wallet Standard test wallet, fork receipts |
| 16:17 | 7485581 | §3 lending WIP: `@axior/lending` (Jupiter Lend + Kamino normalisation, capacity math), `/api/v1/lending/{markets,prepare}`, Earn & Borrow workspace, CLI fork evidence |
| 16:18 | 80f00b0 | Preview e2e: ignore the Vercel feedback widget that our CSP blocks |
| 16:40 | 3d83665 | §3 verified: browser fork test (Earn supply, open NVDAx-collateral borrow, close), fork-state consistency fixes, Project 0 investigation, docs |
| 16:55 | (this commit) | §4 RWA: issuer profile (sourced), Token-2022 mint decoder (authorities, permanent delegate, pausable, ScaledUiAmount), Pyth on-chain push-account decoder, feed discovery (`scripts/discover-pyth-feeds.ts`), `assessTrackerPremium` (freshness-gated), `/api/v1/rwa/intelligence`, collateral eligibility in the RWA workspace with a deep link into Earn & Borrow. Premium remains BLOCKED (stale reference) |
| 17:06 | 5db5189 | §5/§6 Jupiter Perps adapter (`@axior/perps`: on-chain custody decode, borrow-rate curve, fees, liquidation, fill reconciliation) + True Cost Engine V2 (spot vs lend vs perps, 1/7/30/90 d) |
| 17:09 | 7901e70, 7095b30 | §7 refinancing: `estimateRefinancing` over live strategy specs; shown in TrueCostPanel; recommendation only, no auto-migration |
| 17:11 | 4a16462 | §8 engine: hourly perp borrow accrual, simulated lending/borrowing/leveraged spot, liquidation, ledger types |
| 17:30 | b33f2e7, 8a21765 | §8 UI: demo loan panel in Earn & Borrow, live borrow accrual in the price engine, portfolio KPIs, browser test. The box was replaced mid-work; the lost UI was re-applied from the pushed engine commit |
| 17:33 | (this commit) | §8 docs (DEMO.md), matrix rows, paper-isolation security test |
| 17:50 | cfac854 | §9 Strategy Lab: `@axior/strategy`, CoinGecko daily history route, builder, replay, report, confirm-to-run demo execution |
| 18:05 | de35911 | §10 Protection: `@axior/alerts`, bell, Protection center, channel interface |
| 18:30 | (wrap-up) | §11 merge gating docs, §12 responsive checks, §13 full runs: 184 unit, 33 browser, 4 fork |
| 12:40 | (this commit) | RWA premium via Pyth Hermes: Bearer auth, confidence and freshness gates, MARKET_CLOSED labelling, CoinGecko token leg, entitlement retry so one unentitled feed cannot 403 the batch. Live: TSLA $405.3150 and QQQ $647.6934 at 06:29:59 IST on 2026-12-05 (Saturday, stale — premium withheld). Key not entitled to NVDA/AAPL/SPY/GOOGL/MSFT/COIN or the xStock crypto feeds |
| 13:19 | (this commit) | CoinGecko capability audit: `scripts/coingecko-audit.ts` (budgeted, no retries, stops a family on 401/403, key-redacted output). 153 REST calls + 2 WS handshakes, 145 credits. `docs/COINGECKO_CAPABILITY_AUDIT.md`, capability registry JSON, `docs/INTELLIGENCE_PLAN.md`. Docs only; no product behaviour change |
| 14:20 | (this commit) | Intelligence Phase 1: typed CoinGecko intel endpoints, failure classes, evidence envelopes, credit ledger/gate, KV + observation stores (memory/Upstash/Postgres), capability detection, 48 fixtures (49 calls), read-only import-graph test, bounded WebSocket test (126 messages, ≤ 23 credits) |

### Decisions (milestone 2)

- **`/build`, not `/order`, for fork execution**: Jupiter `/order` refuses unfunded takers; `/build` returns instructions + ALTs that AXIOR assembles itself with on-chain-verified tables and the target cluster's blockhash.
- **Fork identity**: Surfpool reports the mainnet genesis hash, so a fork target must be loopback **and** answer `surfnet_getSurfnetInfo`.
- **Jupiter Lend borrow via the SDK on the target cluster**: the hosted operate API reads mainnet, so it cannot build follow-ups for positions created on a fork.
- **Kamino read-only**: its instruction API includes a user lookup-table instruction the inspection policy does not yet allow.
- **Known flake**: a fork swap can fail simulation with Jupiter `SlippageToleranceExceeded (6001)` when the route's pools move between the mainnet quote and fork state; the inspection blocks signing, and a re-prepare succeeds.
- **RWA reference prices**: Pyth Hermes (`/v2/updates/price/latest`) is called server-side with `Authorization: Bearer` (`PYTH_HERMES_API_KEY`, Production + Preview secrets). The key authenticates and serves live crypto (BTC, SOL) plus the entitled equity feeds TSLA, QQQ and VOO. Other Equity.US feeds and the xStock crypto/redemption feeds return `403 Not entitled`. A 403 on one id is stripped and the rest retried so the batch still returns the entitled quotes. Premium uses Hermes equity × the mint multiplier versus the CoinGecko token price, only when ≤ 15 min fresh; outside US regular hours the UI shows MARKET_CLOSED and never uses the last close. On-chain push accounts remain a stale fallback only.
- **Shares per token from the mint**: xStocks reinvest dividends through the Token-2022 ScaledUiAmount multiplier; AXIOR reads it from the mint (always current) and shows Pyth's redemption-rate feed only as a cross-check.
- 2026-12-05: Intelligence Phase 3: market context, news tab, Market Radar (11 rules, per-subject provenance, coverage).
- 2026-12-07: P3 fix: on a deployment without a CoinGecko key, context and radar make 2 calls instead of the full fan-out (the #18 preview e2e timeouts and rate-limit cascade). Phase 4: wallet intelligence and pre-trade check (on request only). P3 addendum (owner t26u): Latest insight card on research Overview.
- 2026-12-07: Phase 5: optional AI explanations (off by default, bring-your-own key, grounded + verified, withheld on ungrounded numbers). /status matrix gains the intelligence rows.
