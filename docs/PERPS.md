# Futures · Jupiter Perps

Open `/futures` for SOL, ETH and BTC perpetual contracts. These contracts have no expiry date. **Demo** supports paper longs and shorts with optional take profit and stop loss. **Live** supports wallet-signed market increases and full closes into USDC, subject to server and venue checks.

**Live execution is an unverified beta.** The adapter supports preparation, inspection, simulation, signing, submission and status tracking. The repository contains no confirmed AXIOR-originated mainnet perpetual open and close. The [historical QA record](evidence/mainnet/SUMMARY.md) covers spot and Earn. A local fork cannot reproduce Jupiter’s executor and keeper.

## Which price matters?

| Data | Source and use |
|---|---|
| Spot chart, 24-hour spot change and paper marks | CoinGecko candles and timestamped prices for `solana`, `ethereum` and `bitcoin`. [Demo](DEMO.md) requires a fresh reference to enter or close. |
| Venue mark and 24-hour volume | Jupiter Perps market stats. The venue mark can diverge from CoinGecko spot. |
| Long and short borrow | Jupiter custody accounts on Solana. Longs use the asset custody and shorts use USDC. AXIOR checks the derived hourly rates against Jupiter pool info when available. |
| Live costs and liquidation | Jupiter’s v2 position quote supplies the transaction estimates. Costs can change before execution. The ticket shows gross exposure before fees separately from posted collateral. |

## Live prerequisites and blockers

Check `GET /api/v1/execution/targets`. The `data.mainnet.perps` object reports whether the server permits opens and closes, its limits and the reason for a pause. Wallet and venue eligibility still apply.

- **For preparation**, connect a compatible Solana wallet in Live mode. Jupiter needs the wallet to hold the requested USDC for an increase. Keep SOL available for fees and any account rent. Closing requires an open position belonging to that wallet. Preparation depends on working mainnet RPC, Jupiter services and venue permissions.
- **For submission**, the server needs `MAINNET_BROADCAST_ENABLED=true` and a private, random `EXECUTION_TICKET_SECRET` of at least 32 characters. The global flag enables other eligible mainnet flows too. A user must explicitly approve the transaction in their wallet.
- **For new exposure**, the server also needs `LIVE_PERPS_ENABLED=true`. Both switches default to off in the [environment template](../.env.example). Pausing only the perpetuals switch leaves eligible closes available. Disabling global broadcast blocks closes through AXIOR as well.
- **Limits** apply to each increase. USDC collateral starts at $10 and tops out at `LIVE_MAX_TX_USD` ($100 by default). The Live ticket starts at 2× and offers presets from 1.5× to 20×. A $100 increase at 20× adds about $2,000 of gross exposure before fees. The collateral cap does not limit cumulative exposure. The default server slippage ceiling is 300 basis points.

Leverage can consume all posted margin. Borrow charges accrue on the full position. Live brackets, partial closes and dated futures are outside the current ticket. Demo stops have no effect on a live position.

## From preparation to confirmation

1. `POST /api/v1/perps/prepare` or `/api/v1/perps/close` asks Jupiter to build the transaction. AXIOR inspects the programs and signers and simulates on mainnet. The result is `PREPARED_NOT_SUBMITTED`. Only eligible requests receive a short-lived HMAC ticket bound to the wallet and transaction message.
2. The wallet signs the reviewed message. `POST /api/v1/perps/submit` checks the current switches, ticket, exact message, fee payer, wallet signature and keeper pre-signature. [The submission handler](../apps/web/src/server/live/perps-send.ts) forwards the request to Jupiter’s executor for co-signing and broadcast.
3. The browser retains the public request identifiers locally so the same wallet can resume tracking after a reload. `GET /api/v1/perps/status` checks Solana and Jupiter. A transaction ID alone cannot establish a fill.

| Status | Interpretation |
|---|---|
| `SUBMITTED_WAITING_FOR_KEEPER` | No confirmed result yet. Wait for the original request. |
| `AWAITING_INDEX` | Solana confirmed the transaction with the expected signers. A matching Jupiter market trade is still missing. |
| `FILLED` | Successful on-chain confirmation with the wallet and keeper signatures, plus a positive-size Jupiter trade matching transaction, owner, position and action. |
| `FAILED` | Solana reported an error on the confirmed transaction. |
| `EXPIRED_UNSEEN` or `UNKNOWN` | The observation window elapsed without a recorded transaction, or evidence is incomplete. Check the original signature and position before retrying. |

Use **Recheck** after an outage. **Dismiss** removes local tracking only. `GET /api/v1/perps/reconcile?wallet=…&tx=…` compares an indexed trade with on-chain evidence and modeled fees.

## Model and evidence

The [fee model](../packages/perps/src/math.ts) applies the custody base rate to size. The captured examples use 6 basis points on opening and closing. Linear impact in basis points is `ceil(sizeUsd × 10⁶ × 10,000 / tradeImpactFeeScalar)`. The model omits any additional imbalance fee. Hourly borrow is approximated as position value × hourly rate × elapsed hours. JLP markets have no periodic funding payment.

For the venue liquidation estimate, the model subtracts close fees, accrued borrow and maintenance margin from collateral. It divides the remainder by position value and multiplies by entry price. Subtract that move for a long or add it for a short. The model uses size ÷ 500 for venue maintenance margin. The separate Demo model uses 0.5%.

[Adapter tests](../packages/perps/src/perps.test.ts) replay [captured Jupiter data](../packages/perps/src/__fixtures__/) to check custody decoding, borrow, fees and liquidation math. The captured keeper trade came from another trader. [Submission tests](../apps/web/src/server/live/perps-live.test.ts) and [status tests](../apps/web/src/server/live/perps-status.test.ts) cover the controls and evidence checks. Live verification still requires an authorized real-funds open and close with independently checked Solana transactions and matching Jupiter trades.
