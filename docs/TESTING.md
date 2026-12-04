# Testing report

Results below are from actual runs on 2026-12-04 (IST). Nothing is mocked in the browser suite: it uses live keyless CoinGecko, live Jupiter quotes and the public Solana RPC.

## Unit, security and integration (Vitest): `pnpm test`

**107 passed / 107** across 10 files:

| File | Tests |
|---|---|
| packages/financial-engine/src/decimal.test.ts | 13 |
| packages/financial-engine/src/financial.test.ts | 23 |
| packages/financial-engine/src/indicators.test.ts | 8 |
| packages/config/src/env.test.ts | 6 |
| packages/coingecko/src/client.test.ts | 13 |
| packages/asset-registry/src/registry.test.ts | 3 |
| packages/solana/src/solana.test.ts | 12 (includes a real captured Jupiter /order fixture) |
| packages/paper-trading/src/engine.test.ts | 16 |
| tests/security/safety.test.ts | 7 |
| tests/integration/database.test.ts | 6 (migration applied to PGlite; constraints exercised) |

## Browser (Playwright, headless Chromium): `pnpm test:browser`

**25 passed / 25** against the production build (`next start` on :3100). Covers: markets table and long-tail tab; demo market buy → fill → ledger; demo limit order rest and cancel; demo perp open with liquidation estimate; live Jupiter quote with true-cost breakdown and the disabled sign button; NVDAx terminal; RWA, portfolio, funding, status, settings and earn pages with no console errors; ⌘K palette; light theme; 1280px; mobile 390px with no horizontal overflow; security checks (send 403, unverified mint 400, EVM address 400, CSP headers, no secrets in client bundles).

## Other checks

- `pnpm typecheck`: all 8 workspaces pass.
- `pnpm build`: passes (Next.js 16.5.0; 17 SSG trade pages).
- Live API verification: `/api/v1/transactions/simulate` produced a successful mainnet simulation (see SOLANA_INTEGRATION.md).

## Not yet covered

Wallet-extension flows (they need a real extension), fork tests with Surfpool (spec §26.1), load tests.

## Screenshots

`docs/screenshots/`: desktop 1440 (markets, long-tail, trade demo, trade perp, trade live quote, NVDAx, RWA, portfolio, funding, status, settings, earn, command palette, light theme), desktop 1280 trade, and mobile 390 (trade, markets, RWA, portfolio).
