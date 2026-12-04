# True Cost Engine V2 (Milestone 2 §5)

Engine: `packages/financial-engine/src/costv2.ts` (bigint `Dec`, no floats in the math). Live assembly: `apps/web/src/server/cost.ts` → `GET /api/v1/cost/compare?asset=SOL|ETH|BTC&side=long|short&notionalUsd=&leverage=`.
UI: the "Holding cost & alternatives" disclosure under the terminal order panel (optional, never part of the order flow), the Funding page, and Portfolio.

## Model

For one exposure notional N, each route is: **entry + exit + Σ carry over the horizon** (1/7/30/90 days).

Every line has a kind:
- KNOWN: a published, deterministic charge (e.g. the perps 6 bps base fee from the custody account).
- ESTIMATE: depends on future prices, rates or liquidity.
- UNAVAILABLE: no source. It is never filled in; the total is then flagged as a lower bound ("+") and the route is ranked after complete ones.

Carry rates keep their published period: HOUR (perps borrow), YEAR (lending APR), or INTERVAL with explicit hours. A periodic rate whose interval is unknown yields UNAVAILABLE. AXIOR never assumes 1 h or 8 h.

Actual costs are a separate type (`ActualCost`, kind `ACTUAL`, classification FORK or MAINNET_SETTLED) built from receipts. They are never merged into projections.

## Routes

| Route | Entry | Exit | Carry |
|---|---|---|---|
| Spot (Jupiter swap) | Live `/order` USDC→asset vs the Jupiter Perps oracle mark (impact + spread + route fee); base network fee | Live reverse quote now; base network fee | none |
| Leveraged spot (Jupiter Lend vault, collateral = asset, debt = USDC) | Same swap of the full notional; 2 tx base fees | Reverse swap; 2 tx base fees | USDC borrow APR on debt (cost); vault collateral supply APR on the notional (income) |
| Jupiter Perps | 6 bps base fee + linear impact (KNOWN, on-chain params); USDC→asset collateral swap fee ~10 bps for longs (ESTIMATE); base fee | Base fee + linear impact; base fee | Hourly borrow on the full size from the custody curve (ESTIMATE) |

Infeasible routes stay listed with a reason: e.g. short via spot, leverage beyond vault max LTV, an asset missing from the verified registry, or perps leverage outside 1.1–250×.
Break-even hours between routes = Δ(entry+exit) / Δ(carry per hour), reported only when positive and when every line has a value.

The priority fee is excluded: it is decided at build time and appears in the transaction inspection. The per-leg spot split is measured against the oracle; the round-trip sum equals N minus the reverse-quote output.

## Tests

`costv2.test.ts`: exact projections, an unknown funding interval, ranking (complete before incomplete, infeasible excluded), break-even, and the actual-vs-estimate separation. Browser test "perps + true cost". Screenshot `docs/screenshots/desktop-1440-perps-true-cost.png`.
