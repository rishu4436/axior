# Strategy Lab

`/strategies`: build a strategy, backtest it on CoinGecko daily history after fees and slippage, replay it, read the report, and optionally run its latest signal once on the demo account.

## Pieces

| Piece | Where |
|---|---|
| Engine (pure, no network) | `packages/strategy` (`runBacktest`, `benchmarkFor`, `buildReport`, `planDemoOrders`, `dailyClosesFromMarketChart`) |
| History route | `GET /api/v1/strategy/history?ids=<coingecko ids, ≤4, verified registry only>&days=90\|180\|365` |
| UI | `components/strategy/StrategyLab.tsx` |

## Strategy types

- **Rules (technical / trend / mean reversion).** Long-only spot. Entry and exit are AND-lists of conditions `left cmp right`. Each side can be Price, SMA(n), EMA(n), RSI(n), Bollinger upper/lower(n, k) or a constant. Comparators are `>`, `<`, `crosses above`, `crosses below`. Presets: SMA 20/50 cross (trend), RSI(14) 30/55 and Bollinger(20, 2) touch → SMA(20) (mean reversion). Allocation is a fraction of equity on entry.
- **Periodic accumulation (DCA).** Buys a fixed USD amount every N days. It never makes partial buys after the budget runs out.
- **Portfolio rebalancing.** Up to 4 verified assets with target weights; the remainder stays in USDC. It rebalances every N days and whenever any weight drifts past a band. Sells execute first, then buys, which are capped to cash.
- **Funding strategies.** **Not available.** CoinGecko's derivatives endpoints only return the current funding rate (no history and no venue interval). Jupiter Perps charges an hourly borrow fee instead of funding, and doesn't expose rate history. AXIOR won't synthesize a history.

## Data

CoinGecko `/coins/{id}/market_chart` (days > 90) returns one sample per day near 00:00 UTC plus a trailing "now" sample. AXIOR keeps the first sample within two hours after midnight. It labels that sample as the **previous** day's close and drops the unfinished current day. Missing days are counted and shown, never interpolated. Multi-asset runs use only timestamps that every asset has.

## No look-ahead (enforced structurally and by tests)

On bar *i* the engine:
1. **fills** the orders decided on bar *i−1* at bar *i*'s close, with slippage against the trader and the fee charged;
2. records equity at bar *i*'s close;
3. **decides** using a *copy of the prefix* `closes[0..i]`. The signal evaluator never receives the full series.

The final bar's decision becomes the **pending signal**, which is what the demo account can run. It's never filled inside the backtest. Indicators return `null` during warm-up, and a condition with a `null` input is false.

Tests (`packages/strategy/src/strategy.test.ts`) check:
- Every fill's `decidedAt === bar − 1`.
- Rewriting all prices after bar *k* (×3 / ×0.2) leaves every fill and equity point up to *k* unchanged, for all three rule presets at three cut points.

## Costs and accounting

- BUY: `fillPx = close × (1 + slip)` (rounded up), `fee = spend × feeBps` (rounded up), `qty = (spend − fee) / fillPx` (rounded down, 9 dp).
- SELL: `fillPx = close × (1 − slip)` (rounded down), `fee = gross × feeBps` (rounded up).
- All of it is exact `Dec` arithmetic. Fills and equity points keep full-precision strings, so the cash ledger replays exactly (tested against a hand-computed fill and a 365-day two-asset rebalance run). Cash is never negative.
- Defaults: 10 bps fee and 10 bps slippage, the same as the demo account's spot assumptions. Both are editable.

## Report

- **Metrics:** total return; CAGR (365-day year, shown only for windows of at least 30 days); annualized volatility and Sharpe (daily simple returns × √365, risk-free rate 0); max drawdown; exposure; fees; slippage; turnover; round trips and win rate for rule strategies.
- **Windows:** metrics cover the full window, the in-sample window and the out-of-sample window. The split is chronological, with the last 30% out of sample. They're shown next to a **buy-and-hold benchmark** with the same costs.
- **Parameters:** not optimized. A past result is not a forecast.
- **Export:** "Download JSON" exports the strategy, costs, period, data source metadata, report and every fill.

## Demo execution

"Run on demo account" turns the pending signal into spot orders at current CoinGecko marks (`planDemoOrders`, which reserves fee and slippage headroom). It shows the orders first and executes them through the demo engine (`spotMarketOrder`) **only when the user clicks**. Nothing is scheduled, and nothing touches a wallet. Classification: **PAPER**.
