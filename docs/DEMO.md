# Trading with virtual USDC

Choose **Demo** in the top bar. A new account starts with 10,000 virtual USDC. No wallet is required. The browser requests market data while the [paper engine](../packages/paper-trading/src/engine.ts) calculates fills and cash movements locally. Demo orders never build, sign or submit Solana transactions.

For a local session follow the [quick start](../README.md#quick-start) and open [localhost:3100](http://localhost:3100). CoinGecko and Solana public endpoints are rate-limited. Optional keys and an RPC URL belong in `apps/web/.env.local` using the [environment template](../.env.example). Leave both mainnet switches off for a demo.

## Three things to try

1. **Check a spot order.** At `/trade/nvdax`, enter `0.1` as the token quantity for a market buy. The automatic check follows the ticket. Expand **Pre-trade check** to compare hypothetical USD sizes independently. Buy in Demo, then open **Fills** for the CoinGecko observation time, paper fill price, simulated shortfall and fee. **Ledger** shows the cash impact. The [2:35 walkthrough](HACKATHON_SUBMISSION.md#235-demo-script) also shows how to request a Jupiter quote with a disconnected wallet.
2. **Compare leverage.** At `/futures?market=BTC`, choose **Short**, enter `250` USDC and select **5×**. Check the $1,250 exposure and estimated liquidation. Optional take profit goes below entry for a short, with the stop above entry and below estimated liquidation. Open the Demo position. Reload the page, close it and check **History** for fees and net P&L. SOL and ETH are also available. The embedded perpetual ticket at `/trade/sol` covers SOL only.
3. **Test a loan.** Open a supported vault in **Earn & Borrow**. The vault supplies the starting loan-to-value limits, liquidation threshold and annual rates. Try a simulated leveraged purchase, review health and liquidation, then close the loan to see collateral released.

## What the model assumes

| Instrument | Assumptions |
|---|---|
| Spot | Market orders use a CoinGecko mark with 10 basis points of adverse slippage. Market and limit fills pay a 10 basis point fee. A limit reserves cash or tokens. It fills at the limit only when a later price falls strictly below a buy limit or rises strictly above a sell limit. |
| Perpetuals | Isolated margin, 1×–20× leverage on the Futures ticket, 0.5% maintenance margin, 6 basis points per ordinary fill and 5 basis points of slippage on entry and manual close. The chart and paper fills use CoinGecko spot. The Jupiter mark is shown separately. |
| Borrow charges | Jupiter Perps provides side-specific hourly rates from custody data. The model charges entry notional × hourly rate × elapsed hours against margin. A missing rate pauses calculation. The next available rate can cover the elapsed gap. Costs may be incomplete. JLP markets use borrow fees without periodic funding. |
| Loans | The opening vault snapshot fixes the rates. Debt accrues simple interest on a 365-day year. Supply yield increases collateral in kind. At the liquidation threshold, the model seizes collateral worth up to debt plus a 1% simulated penalty and returns any remainder. |

The [price engine](../apps/web/src/components/DemoPriceEngine.tsx) checks resting orders and positions on fresh observations while the app is running. Futures entry and manual close require a CoinGecko reference less than two minutes old. Liquidation is evaluated before take profit or stop loss. Triggers use the observed price, which can jump past a target. Closing or suspending the browser can miss crossings. Demo stops never protect a mainnet position.

## Persistence and verification

The account, positions and append-only ledger live in local storage under `axior:v1`. Each ledger entry records cash after the movement. Resetting the account in Settings replaces the paper history. Clearing site data also removes locally stored receipts. Switching to Live leaves paper positions separate.

The [Futures workflow test](../tests/browser/futures.spec.ts) covers BTC short entry, reload, close, stale ETH prices and separation from Live using synthetic inputs. The [spot advisory test](../tests/browser/order-advisory.spec.ts) checks that changing a what-if size leaves the ticket intact. These tests exercise paper behavior. See [Jupiter Perps](PERPS.md) for the separate mainnet requirements.
