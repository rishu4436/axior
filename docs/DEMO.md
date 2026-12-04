# Demo account (paper trading)

The demo account is a **PAPER** simulation. It runs entirely in the browser (`@axior/paper-trading`, persisted in local storage under `axior:v1`). It never builds, signs or sends a transaction, and the engine package has no network or wallet imports (a security test enforces this). Prices come from CoinGecko reference marks; perp borrow rates come from live Jupiter Perps custody accounts. Every balance change is an append-only ledger entry with `cashAfter`, so the account can be replayed exactly.

## Instruments

| Instrument | Where | Source of parameters |
|---|---|---|
| Spot market / limit orders | Trade terminal | CoinGecko reference price, AXIOR fee/slippage assumptions |
| SOL perpetual (long/short, TP/SL, liquidation) | Trade terminal | AXIOR margin assumptions; **borrow fee accrues at the live Jupiter Perps SOL hourly rate** |
| Simulated lending (borrow USDC against collateral) | Earn & Borrow → vault detail | Snapshot of the selected Jupiter Lend vault (max LTV, liquidation threshold, borrow APR, collateral supply APR) |
| Leveraged spot (buy collateral, borrow part of it) | Earn & Borrow → vault detail | Same snapshot |

Perps stay **SOL-only** in the demo. Jupiter Perps also lists ETH and BTC, but the only Jupiter Perps asset in AXIOR's verified Solana mint registry is SOL. Adding the others would need verified mints, which the brief's "where data permits" rule doesn't yet allow.

## Accrual assumptions (explicit)

- **Perp borrow fee.** Jupiter Perps charges an hourly borrow fee on position size. The demo price engine fetches `/api/v1/perps/markets` every 60 s and calls `accruePerpBorrow(account, id, hourlyRate, now, source)`. The accrued fee is `size × hourlyRate × elapsedHours`, and it is charged from collateral as a `BORROW_FEE` ledger entry that names its rate source. When the rate is unavailable, nothing accrues (no fallback rate is used). This is **not** a funding payment: Jupiter Perps has no periodic funding, and CoinGecko doesn't report venue funding intervals, so the demo invents none.
- **Loan interest.** Simple interest on debt using a 365-day year, at the snapshot's borrow APR: `LOAN_INTEREST`.
- **Collateral yield.** Simple yield at the snapshot's supply APR, paid in kind (it adds collateral quantity): `COLLATERAL_YIELD`.
- **Market snapshot.** A loan stores the vault parameters from when it was opened. Later live rate changes don't apply to it retroactively.
- **Liquidation.** The check runs on each price tick, using only the observed price (no look-ahead). When LTV ≥ the liquidation threshold, collateral worth debt × (1 + 1%) is seized at that price and any remainder returns to the account: `LOAN_LIQUIDATION`. The 1% penalty is an AXIOR assumption (`DEMO_LIQUIDATION_PENALTY`), not a protocol parameter.
- **Equity.** Cash + spot holdings + perp margin and unrealized PnL + loan collateral − loan debt.

## Ledger types

`TRADE`, `FEE`, `PERP_*`, `BORROW_FEE`, `LOAN_BORROW`, `LOAN_REPAY`, `LOAN_INTEREST`, `COLLATERAL_LOCK`, `COLLATERAL_RELEASE`, `COLLATERAL_YIELD`, `LOAN_LIQUIDATION`.

## Verification

- `packages/paper-trading`: 21 unit tests, covering exact decimal accrual, repay/close, leveraged buy, liquidation on a tick with no look-ahead, the non-negative cash invariant, and the equity identity.
- Browser test `demo: simulated leveraged buy…`: opens a leveraged buy from a live Jupiter Lend vault snapshot, checks health and the liquidation price, then closes and checks that collateral returns (`docs/screenshots/desktop-1440-demo-leveraged.png`).

Classification: **VERIFIED_PAPER**. No demo action ever reaches FORK or MAINNET_SETTLED.
