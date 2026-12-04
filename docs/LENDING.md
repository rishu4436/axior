# Earn & Borrow (Milestone 2, section 3)

Classification rules: market rows are **LIVE_DATA** (read from protocol APIs at request time, 60 s server cache).
Transactions executed through AXIOR are **FORK** (local Surfpool fork of mainnet-beta, locally generated test keypairs).
Mainnet lending transactions are prepared and **simulated only**; signing is refused by policy and the submit route returns 403.

## Venues

| Venue | Status | Data source (verified 2026-12-04) | Execution |
|---|---|---|---|
| Jupiter Lend (Borrow vaults + Earn) | Primary | `GET https://api.jup.ag/lend/v1/borrow/vaults` (89 vaults), `GET /lend/v1/earn/tokens` (8 markets). Keyless. | Earn: `POST /lend/v1/earn/{deposit,withdraw}-instructions`. Borrow: official SDK `@jup-ag/lend@1.0.0` `getOperateIx` reading the **target cluster** |
| Kamino Lend | Read-only | `GET https://api.kamino.finance/kamino-market/{market}/reserves/metrics`, `GET /markets/collateral-reserves` (main market `7u3He…PfF`, xStocks market `5wJeM…sua`) | Not wired. The KTX instruction API (`/ktx/klend/*-instructions`) was verified to return instructions + LUTs, but it includes an Address Lookup Table program instruction (user LUT) that the inspection policy does not yet allow |
| Project 0 (formerly marginfi) | Investigated | Official SDK `@0dotxyz/p0-ts-sdk@^2.8.0` (`Project0Client`, wallet-free, returns unsigned transactions; cross-venue loops with Kamino and Jupiter Lend). The legacy marginfi API/SDK were sunset in mid-2026 | Not integrated: the SDK pins `@coral-xyz/anchor 0.30.1`/`web3.js 1.98.4` peers and initialises the full bank set on start; integration is a follow-up for cross-venue capital management |

## Units (from protocol docs, enforced in `@axior/lending` and unit-tested on captured responses)

- Jupiter Lend `collateralFactor` / `liquidationThreshold`: per-mille (800 = 80 %). Rates: basis points per year → APR.
- Kamino `maxLtv`, `liquidationLtv`: fractions. `supplyApy`/`borrowApy`: **APY** fractions. The UI shows an APR equivalent (hourly compounding) marked `APR≈`, with the published APY on hover.
- Kamino token decimals are not in these endpoints; AXIOR keeps them `null` (unknown) instead of guessing.
- Repay-all / withdraw-all use the protocol's `MIN_I128` sentinel.

## Capacity and health (fixed-point, `packages/lending/src/risk.ts`)

```
collateralUsd    = qty × price
maxDebtUsd       = collateralUsd × maxLtv
health           = collateralUsd × liquidationLtv / debtUsd     (< 1 ⇒ liquidatable)
liquidationPrice = debtUsd / (qty × liquidationLtv)
```
Example (unit test): 2 × $150 collateral, 100 USDC debt, 65 %/75 % → max debt $195, remaining $95, LTV 33.33 %, health 2.25, liquidation price $66.666667, 55.56 % drop to liquidation.

## Transaction flow

`POST /api/v1/lending/prepare` → build (Jupiter API or SDK) → assemble a v0 transaction with **on-chain-verified** lookup tables and
the target cluster's blockhash → semantic inspection (Jupiter Lend programs are named and allowlisted; unknown programs block) →
simulation with wallet balance diffs → policy. Submission reuses `POST /api/v1/execution/submit` (fork only; signed bytes must
hash to the inspected message) and reconciles wallet token deltas from the confirmed transaction.

The Earn API assumes the jlToken account exists; AXIOR prepends an idempotent ATA creation owned by the wallet.

### Fork-state consistency (Surfpool)

Surfpool mirrors mainnet lazily. Before simulating, AXIOR re-syncs (`surfnet_resetAccount`) protocol accounts the operation touches,
**except** accounts already written by fork transactions (persisted in `FORK_STATE_FILE`, default `<tmp>/axior-fork-dirty.json`),
so a position created on the fork stays consistent with the vault state that created it. Observed and fixed:
- Resetting the vault state after the SDK derived the next position id → `VaultInvalidNextPositionId (6037)`.
- Rebuilding against freshly reset (cold) accounts → SDK emitted `InitTick` for an existing tick (`account already in use`).
  Fix: reset, warm each account individually with `getAccountInfo`, then rebuild.

## Fork evidence (classification FORK, local Surfpool, not mainnet)

CLI (`scripts/fork/lending-e2e.ts` → `docs/evidence/fork/jupiter-lend.json`, 2026-12-04 16:06 IST):

| Operation | Signature | Wallet deltas |
|---|---|---|
| Earn supply 50 USDC | `2VGNxZd2…mL2mZUzK7E` | USDC −50.000000, jlUSDC +46.637973 |
| Earn withdraw 25 USDC | `4p2wVXA6…FuRymRPiZ` | jlUSDC −23.318987, USDC +25.000000 |
| Vault 80: open position, deposit 1 NVDAx, borrow 20 USDC | `38bHq6fW…Ep2iMTjrjh` | NVDAx −1.00000001, USDC +20, position NFT +1 |
| Repay 5 USDC | `3g1GVnyM…t8MPLrtWo` | USDC −5.000001 |
| Repay all + withdraw all | `2omhARrn…2it7j` | NVDAx +0.99999999, USDC −15.000001 |

The 1-unit differences are protocol rounding (collateral rounded against the user, debt rounded up), observed on-chain and not hidden.

Browser (`tests/fork/fork-lending.spec.ts` → `docs/evidence/fork/browser-jupiter-lend-run.json`): the headless Wallet Standard test
wallet signed Earn supply 10 USDC, open vault 80 position (1 NVDAx / 20 USDC) and close (repay all + withdraw all) on `/earn`.
Screenshots: `docs/screenshots/lend-1440-earn-*.png`, `lend-1440-borrow-*.png`, `desktop-1440-earn-borrow-detail.png`, `mobile-390-earn.png`.
