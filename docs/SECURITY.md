# Security and threat model

## Hard guarantees in this build

1. **No signing, no broadcast.** There is no code path that signs or sends a transaction. `/api/v1/transactions/send` is a constant 403. `loadServerEnv` throws at boot if `MAINNET_BROADCAST_ENABLED` or `AUTONOMOUS_EXECUTION_ENABLED` is true. A security test greps all source for `sendTransaction`, `sendRawTransaction`, `signTransaction`, `signAllTransactions`, `Keypair.from` and the Jupiter `/execute` path.
2. **Non-custodial.** AXIOR stores no keys and reads only the wallet's public key.
3. **Secrets stay server-side.** Provider keys are server env only. The CSP `connect-src 'self'` means the browser can only call AXIOR's own API. Tests check that client bundles contain no key or env names, that client components never read non-`NEXT_PUBLIC_` env, and that no `.env` file is tracked. CI runs gitleaks.

### Restricted mainnet QA (added 2026-12-05)

Guarantee 1 above still holds for every deployed build: there is no signing or broadcast path on public production. One narrowly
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

## Before enabling live execution (release gate)

External security review, server persistence of the execution audit log, per-user limits, simulation-diff checks (balance deltas match the quote), an explicit owner authorization flow, and a staged rollout. None of this is enabled here.

## Findings this milestone

- `pnpm audit --prod --audit-level high` (CI gate): passes. Remaining: moderate advisories in transitive dependencies, plus one high that is explicitly ignored with a recorded rationale (below).
  - `toml` (via `@jup-ag/lend` → `@anchor-lang/core`, GHSA-9qmh/-h895 and others): fixed by a pnpm override to `toml@^5.0.1` (CJS `parse` API unchanged; the SDK loads and the lending tests pass).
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
