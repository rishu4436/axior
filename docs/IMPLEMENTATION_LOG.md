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


