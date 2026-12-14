# Security and threat model

## Trust boundaries

- AXIOR never holds a user's private key or signs for the user. A connected wallet shares its public address. Demo does not initiate signing. In Live, users review a specific operation and sign through a Solana wallet. A mode switch, account change or expired request during the prompt prevents the UI from submitting that signature. Reloading restores the deployment's configured mode, normally Demo.
- Server controls apply independently of the UI. Public submission requires `MAINNET_BROADCAST_ENABLED=true` and a private `EXECUTION_TICKET_SECRET` of at least 32 characters. `LIVE_PERPS_ENABLED=true` is an additional requirement for new or increased leverage. All three settings are server-side.
- `AUTONOMOUS_EXECUTION_ENABLED=true` fails configuration validation. Alerts, research and strategy signals have no wallet signing authority. Kamino remains read-only. The generic `/api/v1/transactions/send` route refuses submissions.
- Provider credentials stay server-side. The browser's CSP restricts connections to the same origin. The current script policy allows inline bootstrap scripts, so avoid injecting untrusted HTML. CI checks for tracked environment files and runs gitleaks.

## Live mainnet execution

The server constructs the transaction, inspects it, simulates it and checks configured limits. An eligible request gets an HMAC-SHA256 ticket binding the prepared wallet, message hash, operation and expiry. The submit route checks the applicable switches, ticket, matching signed bytes and signatures before sending. Tickets expire in at most 60 seconds. A ticket alone cannot authorize a transaction.

| Path | Checks and outcome |
|---|---|
| Jupiter swaps and Jupiter Lend, `POST /api/v1/execution/submit` | [Direct submission](../apps/web/src/server/live/send.ts) requires the wallet as sole signer and fee payer, verifies mainnet genesis and uses RPC preflight. An error-free confirmed transaction with readable metadata is needed for `MAINNET_SETTLED`. A confirmation outage after broadcast leaves the result unresolved. |
| Jupiter Perps, `POST /api/v1/perps/submit` | [Perps submission](../apps/web/src/server/live/perps-send.ts) checks wallet and keeper signatures and sends the partially signed transaction to Jupiter for executor co-signing and broadcast. A returned transaction ID means submitted. The independent perps switch is rechecked at submission. Full closes still require the global gate and the user's signature. |

### Valuation and execution limits

- **Spot and lending.** The server uses simulated wallet balance changes and a 5% buffer. A moving, valued leg needs a positive CoinGecko price with a fetch no older than 30 seconds and an observation under 120 seconds old. Missing, future-dated or stale references block a ticket. The earliest observation deadline also bounds the ticket. Server-identified receipt tokens are excluded. Unreviewed Jupiter-listed tokens can trade only against SOL or USDC, with the reviewed leg determining the cap. Mint controls and poor liquidity can still make a trade risky.
- **Perpetuals.** USDC collateral starts at $10. `LIVE_MAX_TX_USD` limits collateral per increase, with leverage up to 20×. Gross exposure, accumulated exposure across requests and losses on an existing position can exceed the per-request collateral limit. Borrow charges apply to position size. Liquidation can consume the full collateral. The perps adapter uses a program allowlist and simulation and relies on Jupiter's transaction builder, keeper and executor.
- **Server limits.** The USD limit defaults to $100. The swap and perps slippage ceiling defaults to 300 bps. Submission throttling defaults to six requests per minute per IP and wallet, local to each route and server instance. There is no aggregate daily wallet cap or durable server-side execution ledger for public trading.

### Additional risks

| Risk | Mitigation and residual risk |
|---|---|
| Spoofed token | Identify the asset by mint address and inspect the on-chain account. A matching ticker or a Jupiter listing cannot establish safety. |
| Modified transaction | The ticket binds the exact message hash. Any different bytes require a new inspection and simulation. Check the wallet prompt independently. |
| Post-simulation state change | Quotes, wallet balances and venue state can change before submission. A failed transaction may still incur fees. |
| Uncertain settlement | Check the original public signature and wallet state before retrying. Local history is incomplete if a browser closes or clears storage. |

### Perps confirmation and recovery

[Status reconciliation](../apps/web/src/server/perps.ts) requires a confirmed or finalized, error-free transaction signed by the expected fee payer and keeper. It reports `FILLED` only after Jupiter's trade index returns a positive-size market trade matching the transaction ID, owner, position and action. Index delay produces `AWAITING_INDEX`. An RPC outage produces `UNKNOWN`. An unseen request after its deadline is `EXPIRED_UNSEEN`. Reconcile the original signature and position before retrying.

Only public request identifiers, action and submission time are kept for perps recovery in browser storage. Reconnecting the same wallet resumes tracking. Storage is local to that browser and can be cleared. No signed transaction bytes, execution tickets or wallet approvals are persisted for recovery.

### Restricted mainnet QA

The local [QA gate](./MAINNET_QA_PLAN.md) is separate from public execution. It requires `APP_ENV=qa`, `QA_MODE=true`, an allowlisted wallet, a local spend ledger, caps up to $50, a kill switch and single-use authorization. It cannot run on Vercel or with public broadcast enabled. The QA submit route returns 404 when disabled.

## Verification and limits

[Historical mainnet evidence](./evidence/mainnet/SUMMARY.md) covers four swaps and two Earn operations. Borrow and AXIOR-submitted perps fills remain unverified on mainnet. Local forks do not reproduce Jupiter's keeper service. Mocked submission tests exercise policy and reconciliation without real funds. No independent security audit is recorded here.

See [Deployment](./DEPLOYMENT.md#rollback) to pause increases, stop all public submissions or roll back. The old automated promotion check expects broadcasting off and runs after moving traffic. Verify both flags before and after any release.

## Dependency audit rationale

CI runs `pnpm audit --prod --audit-level high` and `pnpm audit --dev --audit-level critical`. The following records the dependency decisions and exception in the root package manifest.

- A pnpm override selects `toml@^5.0.1` for `@jup-ag/lend` through `@anchor-lang/core`. It preserves the CommonJS `parse` interface.
- A pnpm override pins `rpc-websockets` to 9.3.8 for `@solana/web3.js`. `9.3.9` is CommonJS but requires the ESM-only `uuid@14`, so the Jupiter Lend borrow SDK failed to load on Vercel (`ERR_REQUIRE_ESM`). `9.3.8` uses `uuid@^11`, which ships CJS.
- The development dependency `vitest@^4.1.12` addresses the earlier `vitest` and `tinypool` prototype pollution advisory.
- `bigint-buffer@1.1.5` has a native `toBigIntLE` buffer overflow advisory (GHSA-3gc7-fjrx-p6mg). Reached only through `@solana/spl-token` → `@solana/buffer-layout-utils` inside the server-side `@jup-ag/lend` SDK, which decodes fixed-size account layouts returned by RPC. The native binding is not built in this install (the package logs "Failed to load bindings, pure JS will be used"), so the vulnerable native path is not executed. The exception is in `pnpm.auditConfig.ignoreGhsas` in `package.json`. Revisit it if native bindings become available or `@solana/spl-token` drops the dependency.
