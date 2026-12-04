# Financial models

All accounting uses `Dec` (`packages/financial-engine/src/decimal.ts`): bigint fixed-point, 18 decimal places, explicit rounding (FLOOR, CEIL, TRUNC, HALF_UP, HALF_EVEN). Floats appear only in display formatting and chart indicators (marked illustrative). Atomic token amounts convert with `fromAtomic` / `toAtomic(decimals, FLOOR)`.

| Model | Function | Rounding / guard |
|---|---|---|
| Minimum received | `minimumReceived(out, bps)` | FLOOR (protects the user) |
| Fees | `feeAtomic` | CEIL (never under-charges in accounting) |
| Spot fills | `applyBuy` / `applySell` | average-cost basis; realized PnL on sells |
| Perp PnL | `perpPnl(side, size, entry, mark)` | linear USD-margined |
| Initial margin | `initialMargin(notional, lev)` | CEIL |
| Liquidation (isolated) | `estimateLiquidationPrice` | price where equity = MMR × notional; null if not reachable |
| Funding payment | `fundingPayment` | positive rate means longs pay; `fundingDirection` returns null when unknown |
| Annualization | `annualizeSimple(rate, intervalHours)` | requires a known interval, so it is **not used for CoinGecko data** |
| Financing | `netFinancingAnnual`, `accrueSimple`, `healthFactor`, `refinancingBenefit` | supply APR null means "no yield", never 0 |
| RWA premium | `rwaPremium` | refuses on missing price, underlying, currency mismatch or timestamp gap |
| True cost (spot) | `spotTrueCost` | lines are KNOWN / ESTIMATE / UNAVAILABLE; slippage tolerance is not added (it is a bound, not a cost); the Jupiter fee is inside the quoted price, so it is not added again |
| Performance | `maxDrawdown`, `tradeStats`, `totalReturn` | win rate null until closing trades exist |

## Demo assumptions (explicit, shown in the UI)

Spot: 10 bps fee, 10 bps simulated slippage vs the CoinGecko reference. Perps (SOL only): 6 bps fee, 5 bps slippage, 0.5% maintenance margin, max 20× leverage. Funding is **not** auto-accrued in demo (the interval is unknown). These are AXIOR assumptions, **not** Jupiter Perps parameters.

## Tests

`decimal.test.ts` (13), `financial.test.ts` (23), `indicators.test.ts` (8) and `engine.test.ts` (16) cover rounding, the edge cases above, ledger invariants (non-negative cash, duplicate client-order rejection), limit-fill timing (no fill on touch or on pre-placement prices), TP/SL and liquidation.
