# Testing report

Results below are from actual runs on 2026-12-04 (IST). Nothing is mocked in the browser suite: it uses live keyless CoinGecko, live Jupiter quotes and the public Solana RPC.

## Unit, security and integration (Vitest): `pnpm test`

**184 passed / 184** across 19 files (run 2026-12-04, IST, on the merged `main` content):

| File | Tests |
|---|---|
| packages/financial-engine: decimal 13, financial 23, indicators 8, tracker 3, costv2 6 | 53 |
| packages/config/src/env.test.ts | 6 |
| packages/coingecko/src/client.test.ts | 13 |
| packages/asset-registry/src/registry.test.ts | 3 |
| packages/solana: solana 12 (captured Jupiter /order fixture), execution 13, rwa-onchain 4 | 29 |
| packages/lending/src/lending.test.ts | 12 (captured Jupiter Lend / Kamino responses) |
| packages/perps/src/perps.test.ts | 9 (captured custody accounts, real keeper fill) |
| packages/paper-trading: engine 16, lending 5 | 21 |
| packages/strategy/src/strategy.test.ts | 10 (look-ahead perturbation, exact accounting, report) |
| packages/alerts/src/alerts.test.ts | 8 |
| tests/security/safety.test.ts | 14 (broadcast gates, no perps execute path, paper isolation, alerts never trade, secret hygiene) |
| tests/integration/database.test.ts | 6 (migration applied to PGlite) |

## Browser (Playwright, headless Chromium): `pnpm test:browser`

**33 passed / 33** locally against the production build (`next start` on :3100), after the last code change. The same suite runs in CI against each PR's Vercel preview (`e2e-preview`) and against production after each deploy. Covers markets, long-tail, demo spot/limit/perp, live Jupiter quote, NVDAx, RWA intelligence, Earn & Borrow (live Jupiter Lend and Kamino), demo leveraged loan, Jupiter Perps and True Cost, Strategy Lab, Protection alerts, palette, themes, 1280 px and 390 px overflow checks for every primary page that has a workspace, and security checks.

Known CI flake: the preview runs on the keyless CoinGecko tier with cold serverless starts, and a first request to the long-tail pools or RWA intelligence route can exceed the 30 s assertion. A rerun of the failed job passed each time; these are not product failures, but they are not hidden either.

## Surfpool fork browser tests: `pnpm exec playwright test -c playwright.fork.config.ts`

**4 passed / 4** against a local Surfpool mainnet fork (not run in CI): Wallet Standard test wallet full swap lifecycle (quote → inspect → sign → send → reconcile), mainnet target never offers signing, Earn & Borrow markets render, and Jupiter Lend earn supply plus NVDAx-collateral borrow and close. Receipts: `docs/evidence/fork/*.json`.

## Other checks

- `pnpm typecheck`: all workspaces pass.
- `pnpm build`: passes (Next.js 16.5).
- `pnpm audit --prod --audit-level high`: passes (documented ignore, see SECURITY.md).
- Live API verification: `/api/v1/transactions/simulate` mainnet simulations, Jupiter Perps `/positions/increase` build simulated on mainnet (err null, ~233k CU), Perps fill reconciled to the cent.

## Not covered

A real wallet extension (Phantom etc.), Jupiter Perps execution (needs Jupiter's keeper and executor signatures, so it is BLOCKED), Kamino transactions, load tests, and the browser Notification permission prompt.

## Screenshots

`docs/screenshots/`: desktop 1440 (markets, long-tail, trade demo, trade perp, trade live quote, NVDAx, RWA, portfolio, funding, status, settings, earn, command palette, light theme), desktop 1280 trade, mobile 390 (trade, markets, RWA, portfolio, earn, strategies, intelligence, funding), plus Perps/True Cost, demo leveraged loan, Strategy Lab, Protection and fork receipt/inspection screens.
