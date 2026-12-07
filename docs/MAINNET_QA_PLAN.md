# Mainnet QA plan (restricted, owner-run, up to $50)

**Status (2026-12-05): PREPARED ONLY. No mainnet transaction has been signed, sent or simulated for real-funds purposes by this work.**
Everything below that touches real funds is gated behind flags that default **off**, and turning them on is the owner's decision.
Authorization source: owner message "up to $50 in real mainnet capital for testing" (brief section 11) plus the earlier rule
"no financial transaction without individual owner authorization", which this design enforces in code, step by step.

## 1. Environment design

**The QA environment is a local process on the owner's own computer, not a Vercel deployment.**

| Decision | Reason |
|---|---|
| Local `next start` with `APP_ENV=qa`, `QA_MODE=true` | A global spend cap needs a strongly consistent ledger. Serverless has no shared memory and AXIOR has no shared store configured, so a hosted cap could be exceeded by parallel instances. A single local process with an append-only ledger is exact. |
| Refuses to boot on Vercel | `loadServerEnv` throws if `QA_MODE=true` with `APP_ENV` other than `qa`, with `VERCEL`/`VERCEL_ENV` set, with `FORK_RPC_URL` set (FORK and MAINNET_SETTLED never mix), without an allowlist, with a total cap above **$50** or a per-tx cap above the total. Public production can therefore never run QA. |
| Wallets sign in the owner's own extension | AXIOR never receives a seed phrase or private key; the server only ever sees a signed transaction. A test bans `Keypair`, key-material and seed-phrase handling in the QA code. |
| `MAINNET_BROADCAST_ENABLED` stays `false` everywhere | The old global flag is still refused at boot. QA uses a different, narrower mechanism: one route, `POST /api/v1/qa/submit`, which answers **404** unless QA mode is on. `POST /api/v1/execution/submit` still returns 403 for every mainnet transaction. |
| Dedicated QA wallets | Fresh Phantom and Backpack accounts funded only for this test. Do not use a wallet that holds other funds. |

Run it (owner's computer, repo checked out at the `next` commit being tested; the commit is shown in the build badge and recorded in every evidence file):

```bash
git checkout next && git pull && pnpm install --frozen-lockfile
pnpm test                                   # must be green before anything else
cat > apps/web/.env.local <<'EOF2'
APP_ENV=qa
QA_MODE=true
QA_WALLET_ALLOWLIST=<phantom QA pubkey>,<backpack QA pubkey>
QA_TOTAL_CAP_USD=50
QA_PER_TX_CAP_USD=6
QA_MAX_TX_COUNT=20
# SOLANA_MAINNET_RPC_URL=...   optional dedicated RPC; the public endpoint is rate-limited. Choosing/paying for one is an owner decision.
EOF2
pnpm build && pnpm start                     # http://localhost:3100, ledger in ./.qa/ (git-ignored)
pnpm qa:ledger status
```

### What the server enforces (all fail-closed, all unit-tested)

`apps/web/src/server/qa/gate.ts` (`QaGate`), `send.ts`, `execute.ts`; owner CLI `scripts/qa-ledger.ts`.

| Control | Enforcement |
|---|---|
| Mode off by default | `QA_MODE` unset/false: gate refuses everything (`QA_DISABLED`), routes 404 |
| Wallet allowlist | `QA_WALLET_ALLOWLIST` (1-4 addresses). Not on the list: refused. The transaction must also be signed by that wallet as its only signer and fee payer |
| Per-transaction cap | USD notional > `QA_PER_TX_CAP_USD` refused. Default $6 |
| Total cap | Cumulative reserved USD > `QA_TOTAL_CAP_USD` refused. **Hard ceiling $50 compiled in**: even a hand-built config cannot exceed it |
| Count cap | `QA_MAX_TX_COUNT` (default 20) |
| How USD is measured | Server-side, from the **simulated wallet balance changes** of the exact prepared transaction, valued with CoinGecko prices at prepare time. Gross notional = larger of total value out and total value in (a borrow is sized by the debt drawn, a deposit by the amount deposited), SOL fees and rent included, plus a **5% margin**. Any asset without a verified registry entry or a price makes the notional unknown and the gate refuses |
| One owner authorization per transaction | Each transaction needs an unused, unexpired `step-auth` ledger entry for that wallet and at least that USD. It is consumed when the cap is reserved. The owner creates it with `pnpm qa:ledger authorize` (see 3) |
| One at a time | A second transaction is refused while one is in flight or has an unknown outcome (`TX_IN_FLIGHT`, `UNRESOLVED_TX`) until the owner reconciles it |
| Kill switch | `QA_KILL_SWITCH=true`, or the file `.qa/KILL` exists (`pnpm qa:ledger kill`, the red button in the QA panel, or `POST /api/v1/qa/kill`). Checked on every evaluation **and again immediately before the network send, after signing**. Nothing in the app can release it (delete the file or `pnpm qa:ledger unkill`) |
| Exact bytes | The broadcaster verifies the signed bytes hash to the message that was inspected and simulated, and that every signature is valid |
| Cluster | RPC genesis hash must be mainnet-beta |
| Single use | A `QaAuthorization` can only be minted inside `QaGate.authorize()` (module-private WeakSet, frozen), expires in 2 minutes, and is consumed before the send |
| Honest outcomes | `MAINNET_SETTLED` only after confirmation **and** readable, error-free transaction metadata. On-chain failure = `FAILED_ONCHAIN` (cap stays reserved: fees were burned). Timeout or ambiguous error = `UNKNOWN` (cap stays reserved, further QA blocked). A cap is released only when the transaction provably never reached the network |
| No Intelligence bypass | See 2 |

Residual limits, stated plainly: the ledger is a local file protected only by file permissions, so anyone with shell access
to the QA machine could edit it; prices come from CoinGecko (cached up to 30 s) so the 5% margin is the price-drift
allowance; a wallet extension can still sign things outside AXIOR, which no server can prevent. The caps bound what AXIOR
itself will prepare and send.

## 2. Intelligence cannot bypass transaction security

Tests, run in CI on every PR: `tests/security/qa-isolation.test.ts`, `tests/security/safety.test.ts`,
`apps/web/src/server/qa/qa.test.ts`.

- Only `server/execution.ts` and `server/lending.ts` (evaluate-only), the three `/api/v1/qa/*` routes and the owner CLI may
  import the QA modules; `send.ts` is imported only by `execute.ts`, and `execute.ts` only by the submit route. Any other
  import, from any directory, fails the test. No client component may import server code.
- Files under Intelligence-type names (`intelligence`, `analytics`, `research`, `radar`, `narratives`, `insights`,
  `smart-money`, `sentiment`, `news`, `risk`, `holders`, `ai`, ...; the matcher is itself tested so it cannot silently match nothing) may not contain: signing or
  sending symbols (`signTransaction`, `signMessage`, `sendTransaction`, `VersionedTransaction`, `Keypair`, ...), preparing
  symbols (`prepareSwap`, `prepareLending`, `preparePerpIncrease`, `getPrepared`, ...), the QA/gate symbols, calls to `/api/v1/qa|execution|lending/prepare|perps/prepare|transactions/send`, or imports of `server/execution|lending|perps|qa`.
  Proven with a deliberately violating file: both rules failed as expected, then the file was removed.
- The only `sendTransaction` RPC call sites in the repository are `fork.ts` (loopback Surfpool only) and `qa/send.ts`
  (pinned by `safety.test.ts`). The send path consumes a gate-issued authorization before any network call (order asserted).
- Runtime proof: forged authorization objects (same shape, or from another gate instance), reuse, expiry, kill-after-sign,
  hash mismatch, wrong signer and non-mainnet RPC are each refused with **zero** `sendTransaction` calls (mock RPC records calls).

## 3. Owner authorization, per step

There is no standing permission. For each step in section 5 the owner types an explicit authorization in chat naming the step
and USD amount, then runs (on the QA machine, or has an assistant run only after that message and quote it in `--owner-ref`):

```bash
pnpm qa:ledger authorize --wallet <allowlisted pubkey> --step Q1a --max-usd 2.10 \
  --ttl-min 15 --owner-ref "owner message 2026-12-06 14:03 IST: authorize Q1a, SOL->USDC 2 USD, Phantom"
```

The entry is single-use, capped, bound to one wallet and expires. The wallet extension then shows the transaction; the
owner approves it there (a second, independent approval). `pnpm qa:ledger status` shows spend, remaining cap and open authorizations.

## 4. Recording `MAINNET_SETTLED`

A step is recorded as `MAINNET_SETTLED` only when **all** hold:
1. the QA panel reports `MAINNET_SETTLED` (confirmed on mainnet-beta, no error in metadata) and the ledger has a `settle` entry;
2. the signature is independently confirmed on a block explorer by the owner (explorer URL in the evidence file);
3. the reconciled wallet deltas match the expected on-chain evidence listed for the step;
4. an evidence file `docs/evidence/mainnet-qa/<step>.json` is committed in a PR with: step id, commit SHA of the QA build,
   public wallet address, signature, slot, block time (IST and UTC), program ids touched, wallet deltas, USD notional used,
   explorer URL. No keys, no RPC URLs with tokens;
5. only then may `docs/CAPABILITY_MATRIX.md` move that capability to `VERIFIED_LIVE`, citing the evidence file.

A perps position **request** is never recorded as a completed trade: the request tx and the keeper fill are different events,
and only a reconciled fill counts (step Q7).

## 5. Test matrix

Amounts are USD at execution time. "Cap" is what the gate counts for the step (base amount + 5% margin). Every step has an exit
leg inside the budget. Total gross notional counted by the gate: **46.2** of the **$50** hard cap, leaving **$3.80** for fees/rent
and at most one retry. A failed or ambiguous transaction keeps its reserve, so retries consume that margin; when it is spent the
remaining steps wait, and the owner cannot raise the cap above $50 (the code refuses).

Capital to deposit: the cap measures gross turnover, not capital at risk, because exit legs recycle the funds. The most capital
ever out of the wallet at once is about $9 (Q5), so **deposit about $28** (Phantom QA wallet $20: ~$14 USDC + ~$6 SOL for
fees and rent; Backpack QA wallet $8: ~$5 USDC + ~$3 SOL). The other ~$22 of the allocation stays unspent. Unspent funds remain the owner's.

| ID | Step | Wallet | Base USD | Cap (x1.05) | Needs |
|---|---|---|---|---|---|
| Q0 | Wallet connection and rejection behaviour | Phantom, Backpack | 0 | 0 | none |
| N1-N5 | Negative gate tests | any | 0 | 0 | some need a funded wallet to simulate; none are signed |
| Q1a/Q1b | Jupiter spot SOL->USDC, then USDC->SOL | Phantom | 2 + 2 | 2.10 + 2.10 | Q0 |
| Q2a/Q2b | Jupiter spot SOL->USDC, then USDC->SOL | Backpack | 2 + 2 | 2.10 + 2.10 | Q0, Q1 |
| Q3a/Q3b | RWA swap USDC->NVDAx, then NVDAx->USDC | Phantom | 4 + 4 | 4.20 + 4.20 | Q1 |
| Q4a/Q4b | Jupiter Lend Earn deposit USDC, then withdraw | Phantom | 3 + 3 | 3.15 + 3.15 | Q1 |
| Q5a/Q5b | Jupiter Lend Borrow vault 80: deposit NVDAx collateral and borrow USDC; then repay and withdraw | Phantom | 4 + 4 | 4.20 + 4.20 | Q3a |
| Q6a/Q6b | Kamino deposit USDC, then withdraw | Phantom | 3 + 3 | 3.15 + 3.15 | **Kamino adapter PR** (see 6) |
| Q7a/Q7b | Jupiter Perps: open request with $4 collateral, then close | Phantom | 4 + 4 | 4.20 + 4.20 | **Perps QA adapter PR** (see 7) |

Every mainnet step also needs: the matching fork run green first where one exists (spot, RWA, Lend are `VERIFIED_FORK`), the
gate showing the transaction eligible with the expected notional, a fresh owner authorization (3), and an unchanged-green `pnpm test`.

### Q0 Wallet connection verification ($0, no transaction)

- **Preconditions:** QA instance running (1); Phantom and Backpack desktop extensions installed with the QA accounts; allowlist
  contains both public keys; no funds required.
- **Procedure and expected evidence:** for each wallet: it appears in the Connect menu (Wallet Standard detection); connect shows the
  expected public key and `GET /api/v1/qa/status?wallet=` reports `walletAllowed: true`; disconnect and reconnect work; switching
  to another account in the extension does not silently keep the old address; a wallet not on the allowlist reports
  `walletAllowed: false` and cannot be authorized; rejecting a connection prompt leaves the app usable with no error loop.
  Evidence: screenshots (wallet prompt and app state), the two public keys, build SHA. No signature is produced.
- **Recorded as:** wallet capability moves from "headless test wallet only" to `VERIFIED_LIVE` for that wallet, with the evidence file. Not `MAINNET_SETTLED` (no settlement occurs).
- **Rollback/exit:** disconnect. **Owner authorization:** the owner starts the instance and connects their own wallets; no ledger authorization needed, no funds involved.

### N1-N5 Negative gate tests (no signing, $0)

N1 a non-allowlisted wallet is refused at prepare. N2 a prepare above the per-tx cap shows `PER_TX_CAP`, no sign button.
N3 prepare with no owner authorization shows `NO_OWNER_AUTHORIZATION`. N4 engage the kill switch after a prepare: the button
disables and a direct `POST /api/v1/qa/submit` returns a refusal. N5 public production: `POST https://axior-app.vercel.app/api/v1/qa/submit` is 404 and `/api/v1/health`
shows `broadcastEnabled:false`, `qaMode:false`. Evidence: responses and screenshots. These are the safety proof before any funds move.

### Q1a / Q1b Jupiter spot, Phantom (SOL->USDC $2, then USDC->SOL $2)

- **Preconditions:** Q0, N1-N5 done; wallet funded per above; `pnpm qa:ledger authorize --step Q1a --max-usd 2.10`; quote fresh (30 s), price impact < 0.5%, slippage 50 bps, simulation passed, inspection `ok`.
- **Expected on-chain evidence:** one confirmed v0 transaction, `err: null`, fee payer and only signer = the Phantom QA wallet; programs only System, Compute Budget, Token, ATA, Jupiter v6 (inspection lists them); wallet SOL delta about -$2 worth (incl. fee and any ATA rent) and USDC delta >= the quote's minimum out; `reconcile()` receipt with shortfall bps and `minimumRespected: true`.
- **Recorded as `MAINNET_SETTLED`:** per section 4. **Rollback/exit:** Q1b is the exit leg (needs its own authorization). If Q1a ends `UNKNOWN`: stop, check the signature on the explorer, `pnpm qa:ledger reconcile <id>`, then `release` (proven not landed) or `settle` (proven landed).
- **Owner authorization required:** yes, per transaction (3).

### Q2a / Q2b Jupiter spot, Backpack

Same as Q1 on the Backpack QA wallet. Additional evidence: Backpack displays the transaction for approval and the signed bytes hash to the inspected message (the server enforces this; a mismatch is `BROADCAST_REJECTED`). Exit: Q2b. Authorization: per transaction.

### Q3a / Q3b RWA swap, Phantom (USDC->NVDAx $4, then NVDAx->USDC $4)

- **Preconditions:** Q1 done; NVDAx verified in the registry (mint, Token-2022, decimals); the token's transfer controls understood (see `docs/RWA_MARKETS.md`); route liquidity and price impact acceptable (< 1%); if US equity markets are closed the AXIOR reference shows `MARKET_CLOSED` and the premium is held back: **trading is still possible on-chain, so record the venue premium honestly as "no reference available"**. Prefer a US-session window for the step if the owner wants a reference comparison.
- **Expected evidence:** as Q1, with a Token-2022 output account; token delta matches `minimumOut`; any Token-2022 extension behaviour (transfer fee/hook) visible in the simulation diffs and in the receipt.
- **Recorded as:** `MAINNET_SETTLED` per section 4; RWA swap -> `VERIFIED_LIVE`. **Exit:** Q3b, but only after Q5 if the owner wants Q5 to use this NVDAx (Q5a needs about $4 of NVDAx; order: Q3a, Q5a, Q5b, Q3b). **Authorization:** per transaction.

### Q4a / Q4b Jupiter Lend Earn, Phantom (deposit $3 USDC, withdraw $3)

- **Preconditions:** Q1; the Earn USDC market exists in the live `GET /lend/v1/earn/tokens` response at execution time (never assumed); minimum deposit verified from the API/fork first (if it exceeds $3 the step is skipped, not enlarged); idempotent jlToken ATA creation shown in inspection.
- **Expected evidence:** programs Jupiter Lend Earn + Liquidity + Token/ATA; wallet USDC delta -$3, jlUSDC delta +x (exchange rate within 1% of the API's); on withdraw, USDC back minus rounding; no authority changes.
- **Recorded as:** `MAINNET_SETTLED`, Earn -> `VERIFIED_LIVE`. **Exit:** Q4b (withdraw all). **Authorization:** per transaction.

### Q5a / Q5b Jupiter Lend Borrow, vault 80, Phantom (collateral about $4 NVDAx, borrow about $1.50 USDC; then repay and withdraw)

- **Preconditions:** Q3a done; vault 80 still accepts NVDAx as collateral per the live vault list (RWA eligibility is checked live, not assumed; it can change); LTV after borrow <= 40% (well under the vault's liquidation threshold, health >= 2); position-NFT creation visible in inspection; minimum debt/dust limits verified on the fork first.
- **Expected evidence:** open: position NFT +1, NVDAx -collateral, USDC +debt. Close: USDC -(debt + interest), NVDAx +collateral, position closed. Health factor read back from the protocol after open.
- **Recorded as:** `MAINNET_SETTLED`; RWA collateral workflow and Borrow -> `VERIFIED_LIVE`. **Exit:** Q5b repays all and withdraws all (uses the protocol's MIN_I128 sentinel). If Q5b fails, the position stays owned by the owner's wallet: repay manually in the Jupiter Lend UI. **Authorization:** per transaction, and the owner confirms the displayed health factor before authorizing Q5a.

### Q6a / Q6b Kamino (deposit $3 USDC, withdraw $3)

- **Blocked until:** the Kamino execution adapter exists (section 6). The lookup-table policy extension is implemented and tested; wiring the KTX API into `/api/v1/lending/prepare`, and running the same flow on the Surfpool fork (`VERIFIED_FORK`) first, are the remaining work.
- **Expected evidence:** Kamino Lend program instructions, a user lookup table created and extended only by the wallet (inspection shows `ALT_USER_CREATE`/`ALT_USER_EXTEND` as info), reserve collateral state read back from Kamino's API. **Exit:** Q6b withdraw. **Authorization:** per transaction.

### Q7a / Q7b Jupiter Perps (request with $4 collateral, then close)

- **Blocked until:** the Perps QA adapter exists (section 7). Today's perps path is prepare-only, and the general QA broadcaster cannot send these transactions by design (they need three signers; `send.ts` requires the wallet as the sole signer).
- **Preconditions:** Jupiter's current minimum collateral/size verified at prepare time (if above $4 the step is skipped, not enlarged); leverage <= 2x; liquidation price far from market; keeper deadline (`maxRequestExecutionSec`, now 45 s) shown.
- **Expected evidence and recording:** two distinct events. (1) The **request** transaction landing is **not** a trade. (2) `GET /api/v1/perps/reconcile?wallet=&tx=` finds an **executed fill** with a keeper-signed transaction, err null, and AXIOR's fee model matches the fill (base + impact fee). Only (2) is recorded `MAINNET_SETTLED`. If no fill arrives within the deadline, the request expires and the collateral is refunded on-chain; record "no fill", not a trade.
- **Exit:** Q7b close request, again reconciled against its own fill. **Authorization:** per transaction, plus owner confirmation of leverage and liquidation price.

## 6. Kamino lookup-table inspection policy (implemented, tested)

Gap: Kamino's KTX instruction API returns a user Address Lookup Table instruction, which the inspector blocked as an
unrecognized program. Extension in `packages/solana/src/semantics.ts`; the Address Lookup Table program is **not** added to the
program allowlist. Instead each instruction is decoded and judged:

| ALT instruction | Policy |
|---|---|
| CreateLookupTable | allowed (info `ALT_USER_CREATE`) only if authority **and** payer are the wallet **and** the table address equals the canonical PDA of (authority, recent slot, bump); otherwise block |
| ExtendLookupTable | allowed (info `ALT_USER_EXTEND`, with an extra-rent estimate) only if authority is the wallet, payer is the wallet or absent, 1-30 addresses, and the payload length matches; otherwise block |
| Freeze / Deactivate | warn if wallet-authorised, block if not |
| Close | allowed (info) only if authority and recipient are both the wallet; block otherwise |
| any other tag | block |

Existing rules still apply (fee payer = wallet, no extra signers, lookup tables used by the message are verified on-chain). 7 tests in
`packages/solana/src/alt-policy.test.ts` use the official `AddressLookupTableProgram` builders: canonical create+extend passes; foreign
authority/payer, forged table address, oversized or truncated extend, close-to-other and unknown tags block; smuggling an unknown program or a wallet `Assign` next to a
valid ALT instruction still blocks. Not yet done: the older `inspectTransaction` (used by perps) is unchanged, and no Kamino
transaction is built by AXIOR yet, so **Kamino stays `READ_ONLY`** in the capability matrix.

## 7. Work that must land before the blocked steps (each its own PR into `next`)

1. **Kamino adapter:** build from the KTX API, assemble with verified LUTs, inspect, simulate on the fork, `VERIFIED_FORK` evidence, then QA-gated mainnet.
2. **Perps QA adapter:** a gate-consuming call to Jupiter's `/transaction/execute` (the only way the executor signature is added), host-pinned, with the same ledger reserve/settle/unknown handling, plus fill reconciliation before `MAINNET_SETTLED`. Needs new tests and a change to the safety test that currently forbids the `/transaction/execute` path.
3. **Real-wallet UI check** at Q0: confirm `signTransaction` support differences between Phantom and Backpack on the connected adapters.

## 8. First authorized QA step

**Q0 (wallet connection, $0)** followed immediately by **N1-N5**, none of which spend anything. The first step that moves funds is
**Q1a** (Phantom, SOL->USDC about $2). Before Q1a the owner must: create and fund the dedicated QA wallets (about $28), put both public keys in the allowlist, run the
instance locally, and say explicitly "authorize Q1a, up to $2.10". Until then nothing in this plan runs.

## 9. Capability classification (no overclaiming)

| Capability | Status now | Moves to | Evidence needed |
|---|---|---|---|
| QA gate, caps, kill switch, ledger | IMPLEMENTED_UNVERIFIED (unit tests only; never exercised against mainnet) | VERIFIED_LIVE after Q1a | Q1a evidence |
| Phantom / Backpack connection | VERIFIED_FORK (headless test wallet only) | VERIFIED_LIVE | Q0 |
| Jupiter spot on mainnet | simulate-only; VERIFIED_FORK | VERIFIED_LIVE | Q1, Q2 |
| RWA swap on mainnet | simulate-only; VERIFIED_FORK | VERIFIED_LIVE | Q3 |
| Jupiter Lend Earn / Borrow, RWA collateral | simulate-only; VERIFIED_FORK | VERIFIED_LIVE | Q4, Q5 |
| Kamino | READ_ONLY (ALT policy implemented, adapter missing) | VERIFIED_FORK, then VERIFIED_LIVE | section 7 item 1, Q6 |
| Jupiter Perps | BLOCKED_EXTERNAL_DEPENDENCY (keepers; prepare-only) | VERIFIED_LIVE only via a reconciled fill | section 7 item 2, Q7 |
