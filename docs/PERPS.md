# Jupiter Perps adapter (Milestone 2 §6)

Package `@axior/perps` + `apps/web/src/server/perps.ts`. Classification: **LIVE_DATA / READ_ONLY**.
Execution is **IMPLEMENTED_UNVERIFIED (beta)** since 2026-12-10: the user signs, AXIOR sends the signed request to Jupiter's execute endpoint (ticket-gated, `apps/web/src/server/live/perps-send.ts`), Jupiter's executor co-signs and its keeper executes. No AXIOR-observed mainnet fill yet.

## Sources

| Data | Source | Unit |
|---|---|---|
| Custody parameters (base fee bps, impact scalar, jump-rate curve, utilization, permissions, max leverage) | Custody accounts owned by `PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu`, decoded by hand from the published Anchor IDL layout | raw program units |
| Pool info (borrow %/h, utilization, open fee, keeper deadline, liquidity) | `perps-api.jup.ag/v1/pool-info?mint=` | percent; borrow is **% per hour** (docs: "Borrow Rate … (% / hr)") |
| Mark price, 24h stats | `/v1/market-stats?mint=` | USD |
| Quote + transaction | `POST /v2/positions/increase` | USD × 1e6, token atomic |
| Executed fills | `/v1/trades?walletAddress=[&txid=]` | USD, 2 dp |
| Open positions | `/v1/positions?walletAddress=` | — |

Custodies: SOL `7xS2gz2b…`, ETH `AQCGyheW…`, BTC `5Pv3gM9J…`, USDC `G18jKKXQ…`.

## Math (all from docs.jup.ag, verified against live data)

- Base fee: `increasePositionBps` = `decreasePositionBps` = 6 (0.06%) on size, at open and close.
- Linear price impact fee bps = `ceil(size_usd×1e6 × 10_000 / tradeImpactFeeScalar)`. The additive impact fee is only charged when a trade pushes the recent long/short imbalance above a threshold. It is not modelled; Jupiter's v2 quote shows the real figure.
- Borrow: utilization = `(locked + debt) / (owned + debt)`. Then a jump-rate curve gives the yearly bps rate, and `hourly = yearly / 8760`. Longs use the asset custody; shorts use the USDC custody. The USDC custody's `debt` (JLP Loans) is stored with 1e9 extra precision. With that, the derived rate reproduces the API's short utilization (54.94%).
- Liquidation price (long) = `price − (collateral − closeFee − borrowFee − size/500) × price / size`. 500 is the protocol maximum used for the maintenance margin; opening is capped at 250×.
- There is **no funding** on JLP markets, so no funding interval is ever assumed.

## Verification (unit tests, captured mainnet data in `packages/perps/src/__fixtures__`)

- All three custodies decode (mint, decimals, 6 bps fees, 500× protocol limit, permissions).
- The derived long/short hourly borrow rates match `pool-info` within its display precision.
- Real keeper fill `3BkTSiKe…` (SOL long, $770,048.68): base fee $462.03 and linear impact fee $231.01 (3 bps) reproduced to the cent. The tx is confirmed on-chain with err null, signed by the owner, Jupiter's executor and the keeper `perpSnt3…`.
- The same position's liquidation `4nvqsrPG…` (2.0 h later): the implied borrow rate matches the live hourly rate within 0.0001%/h. The docs formula gives a liquidation trigger at or above the actual $64.32 fill, within $0.15.
- A v2 quote's liquidation price is reproduced by the formula within $0.01.

## Request preparation and keeper limitations

`POST /api/v1/perps/prepare` calls Jupiter's v2 builder. Jupiter only builds for a wallet that holds the input on mainnet. The server then:
1. inspects the transaction (program allowlist, signers);
2. simulates it on mainnet with sigVerify off. A real build for a public trader wallet simulated with err null at 233,323 CU (read-only preview).

The transaction has **three required signers**: the user, Jupiter's executor (`Ag28fGtw…`) and the keeper (`perpSnt3…`). The keeper's signature is already present. The executor's signature is added only inside Jupiter's own `/transaction/execute`. So:

- A prepared request is **never** a completed trade. AXIOR reports it as `PREPARED_NOT_SUBMITTED`.
- Since 2026-12-10 AXIOR calls `/v2/transaction/execute` from exactly one file (`server/live/perps-send.ts`), only with a user-signed transaction whose message hash matches an HMAC ticket issued after inspection, simulation and the live gates (kill switch, $10 minimum and per-tx cap on USDC collateral, 20× beta limit, keeper pre-signature). A security test pins this. The UI status is "Position request submitted — waiting for keeper" until the keeper-signed transaction is confirmed on-chain.
- On a local Surfpool fork the transaction cannot be completed (the executor signature is missing), and no keeper watches a fork. Fork execution of perps is therefore **not reproducible locally**. This is documented as `BLOCKED_EXTERNAL_DEPENDENCY` rather than simulated with fake fills.
- The keeper deadline (`maxRequestExecutionSec`, currently 45 s) is shown to the user.

Settlement reconciliation (`GET /api/v1/perps/reconcile?wallet=&tx=`) compares an executed fill with the on-chain transaction status/signers and with AXIOR's fee model, line by line.
