# Security and threat model

## Hard guarantees in this build

1. **The server never signs; broadcast is user-signed only and switchable.** AXIOR holds no keys. Since 2026-12-07 (owner decision: public rollout) the only mainnet broadcast path for users is `apps/web/src/server/live/send.ts`, reached from `POST /api/v1/execution/submit` with an execution ticket. It is gated by `MAINNET_BROADCAST_ENABLED` (the kill switch) and needs `EXECUTION_TICKET_SECRET`; without either it refuses everything. `/api/v1/transactions/send` is still a constant 403. `loadServerEnv` still throws if `AUTONOMOUS_EXECUTION_ENABLED` is true, and if public broadcast is combined with `QA_MODE`. A security test pins `sendTransaction` to `fork.ts`, `qa/send.ts` and `live/send.ts`, and greps all app source for `sendRawTransaction`, `signAllTransactions`, `Keypair.from`, `Keypair.generate` and the Jupiter `/execute` path.
2. **Non-custodial.** AXIOR stores no keys and reads only the wallet's public key.
3. **Secrets stay server-side.** Provider keys are server env only. The CSP `connect-src 'self'` means the browser can only call AXIOR's own API. Tests check that client bundles contain no key or env names, that client components never read non-`NEXT_PUBLIC_` env, and that no `.env` file is tracked. CI runs gitleaks.

### Live mainnet execution (added 2026-12-07)

Supported flows: Jupiter spot swaps (including RWA/xStock tokens routed by Jupiter) and Jupiter Lend Earn supply/withdraw and Borrow
operate. Not enabled: Jupiter Perps (needs Jupiter's keeper/executor co-signature), Kamino (no transaction adapter), autonomous execution.

Every public mainnet transaction passes, server-side and fail-closed:

1. **Build server-side.** The server builds it from Jupiter `/build` (swaps) or the Jupiter Lend API/SDK (lending), with on-chain-verified lookup tables. Client-supplied transaction bytes are never accepted for preparation.
2. **Deep inspection.** Every instruction and account is checked against the program allowlist (`packages/solana/src/semantics.ts`). The fee payer and only signer must be the user's wallet, and there may be no hidden authority changes, approvals or unknown programs.
3. **Mandatory mainnet simulation.** It must succeed, and for swaps the simulated output must be at least the quote minimum.
4. **Guardrails.** Slippage must be at most `LIVE_MAX_SLIPPAGE_BPS` (default 300, hard max 500). The per-transaction USD value comes from the simulated balance changes at CoinGecko prices plus a 5% margin. It must be at most `LIVE_MAX_TX_USD` (default $100, hard max $10,000). An unknown price fails closed.
5. **Ticket.** Only then is an HMAC-SHA256 ticket issued (`EXECUTION_TICKET_SECRET`). It binds wallet, message hash, notional and quote, and expires in 60 s (quote and blockhash freshness).
6. **Confirm and sign.** The user sees a confirm step with the exact amounts, minimum received, slippage, estimated network fee and USD value, then signs in their own Wallet Standard wallet.
7. **Submit.** The submit route checks the following in order:
   - the kill switch;
   - a per-IP rate limit, then a per-wallet rate limit (`LIVE_SUBMIT_PER_MIN`, default 6/min);
   - the ticket's HMAC and expiry;
   - that the signed bytes hash to the ticketed message and that all signatures are valid;
   - that the wallet is the single signer;
   - the mainnet genesis hash.

   It then sends with RPC preflight on and labels the result `MAINNET_SETTLED` only after confirmation plus readable, error-free metadata.

Known limits:
- Rate limits are per serverless instance (no shared store is configured), so the global limit is a multiple.
- The per-transaction cap is not a per-user daily cap.
- The public Solana RPC is used unless `SOLANA_MAINNET_RPC_URL` is set.

**Kill switch / rollback:** set `MAINNET_BROADCAST_ENABLED=false` in Vercel Production and redeploy, or promote the previous deployment. See [DEPLOYMENT.md](./DEPLOYMENT.md).

### Restricted mainnet QA (added 2026-12-05)

The restricted QA gate is separate from public live execution and cannot be combined with it. One narrowly
scoped exception exists in the code, default **off**: the restricted QA broadcaster (`apps/web/src/server/qa/send.ts`,
route `POST /api/v1/qa/submit`). It cannot boot on Vercel or with `APP_ENV` other than `qa`, requires an owner wallet allowlist,
server-enforced USD caps (hard ceiling $50), a kill switch and a single-use owner authorization per transaction, and signs
nothing (the owner's own wallet extension signs). `safety.test.ts` pins `sendTransaction` to exactly `fork.ts` and `qa/send.ts`, and
`qa-isolation.test.ts` proves Intelligence code cannot import or call it. Design and limits: [MAINNET_QA_PLAN.md](./MAINNET_QA_PLAN.md).
Release controls: [RELEASE_POLICY.md](./RELEASE_POLICY.md).

## Threats and mitigations

| Threat | Mitigation |
|---|---|
| Malicious or spoofed token (symbol collision) | Mint-first registry, cross-verified (CoinGecko + Jupiter); quotes and simulations reject unverified mints |
| Transaction tampering / injected bytes | The server fetches the tx from Jupiter itself; the client cannot submit tx bytes. Inspection enforces fee payer = taker, flags extra signers, and applies a program allowlist |
| Wrong network | Genesis-hash check before simulation |
| Excessive priority fees | CU limit × price decoded; max priority fee shown |
| Stale or expired quotes | 30s expiry with countdown; simulate is disabled once expired |
| Upstream outage / rate limits | Cache, limiter, backoff, stale-while-error with a visible flag |
| Look-ahead in demo fills | Ticks carry the source timestamp; limit orders only fill on later, strictly crossing prices |
| Double processing | `clientOrderId` idempotency in the engine; unique index in the DB schema |
| Unknown execution outcome retried | Lifecycle forbids `UNKNOWN → SUBMITTED` |
| XSS / clickjacking | Strict CSP, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy` |
| EVM address confusion | Wallet endpoint accepts base58 Solana addresses only |

## Live execution: what was and was not done before enabling

Done: server-built transactions, deep inspection against the program allowlist, mandatory simulation with a simulated-output check, per-transaction USD cap, slippage cap, HMAC execution tickets, submit rate limiting, kill switch, user confirm step.

Not done, and the owner chose the public rollout knowing this (2026-12-07):
- no external security review;
- no persistent server-side execution audit log (the Vercel function logs only);
- no per-user daily limits;
- no staged rollout.

## Findings this milestone

- `pnpm audit --prod --audit-level high` (CI gate): passes. Remaining: moderate advisories in transitive dependencies, plus one high that is explicitly ignored with a recorded rationale (below).
  - `toml` (via `@jup-ag/lend` → `@anchor-lang/core`, GHSA-9qmh/-h895 and others): fixed by a pnpm override to `toml@^5.0.1` (CJS `parse` API unchanged; the SDK loads and the lending tests pass).
  - `rpc-websockets` (via `@solana/web3.js`): pinned to `9.3.8` with a pnpm override. `9.3.9` is CommonJS but requires the ESM-only `uuid@14`, so the Jupiter Lend borrow SDK failed to load on Vercel (`ERR_REQUIRE_ESM`). `9.3.8` uses `uuid@^11`, which ships CJS.
  - `vitest`/`tinypool` (dev only, critical prototype-pollution → RCE gadgets): fixed by upgrading to `vitest@^4.1.12`.
  - `bigint-buffer@1.1.5` (GHSA-3gc7-fjrx-p6mg, buffer overflow in the native `toBigIntLE`): no patched version exists. Reached only through `@solana/spl-token` → `@solana/buffer-layout-utils` inside the server-side `@jup-ag/lend` SDK, which decodes fixed-size account layouts returned by RPC. The native binding is not built in this install (the package logs "Failed to load bindings, pure JS will be used"), so the vulnerable native path is not executed. Ignored via `pnpm.auditConfig.ignoreGhsas` in `package.json`; revisit when `@solana/spl-token` drops the dependency.
- Milestone 2 additions, all checked by tests in `tests/security/safety.test.ts`:
  - Jupiter Perps: requests are prepared, inspected and simulated only. No `/transaction/execute` call exists in source, and `server/perps.ts` has no signing path. The program is on the allowlist for inspection only.
  - Demo isolation: `@axior/paper-trading` imports only the financial engine and has no network, wallet or signing code.
  - Alerts: monitors import no order or position mutators and make no network or signing calls. Autonomous execution stays disabled.
  - Broadcast flags are `false` on Production (`MAINNET_BROADCAST_ENABLED`, `AUTONOMOUS_EXECUTION_ENABLED`). No `NEXT_PUBLIC_` secrets. The CoinGecko key is a Production-only secret and is not in Preview or GitHub secrets.
- Process note: during the milestone a `pkill -f next-server` was run once to free a port, which could have stopped a Next server not started by this work. Only the work's own `next start -p 3100/3101` processes are stopped now.
- Operational note: the work box was replaced mid-milestone, which lost uncommitted work (re-applied from pushed commits). No secret was involved.
- No secrets in the repo (see TESTING.md for the checks).
