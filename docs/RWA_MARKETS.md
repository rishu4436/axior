# RWA markets

## What ships

- `/rwa` screener: CoinGecko `/rwas/markets` with stock / ETF / commodity filters, sorted by tokenized market cap. Each row shows the tokenized price, 24h/7d change, volume, a sparkline and any **verified Solana instrument** from the registry.
- Detail panel: Solana mint, issuer (`backed-finance` for xStocks), underlying (e.g. `NASDAQ:NVDA`), token program (Token-2022), issuer transfer-restriction notice, and a trade link.
- US session indicator (09:30–16:00 America/New_York, Mon–Fri; **exchange holidays not modelled**, and the UI says so).
- 8 xStocks are tradable in the terminal (demo, plus live quote and simulate via Jupiter): NVDAx, TSLAx, AAPLx, SPYx, QQQx, GOOGLx, MSFTx, COINx.

## Honesty rules

- CoinGecko's `tokenized_market_data` is an aggregate of tokenized markets, **not** the underlying stock price. Every RWA surface labels it.
- **Premium/discount (TSLAx, QQQx): READ_ONLY.** Reference per token = Pyth Hermes `Equity.US.<T>/USD` × the mint's Token-2022 ScaledUiAmount multiplier. Token price = CoinGecko `simple/price` of the Solana xStock (Hermes `Crypto.<T>X/USD` and the on-chain push account are fallbacks). `assessTrackerPremium` still refuses unless every leg is ≤ 15 min old and the token/reference are ≤ 5 min apart; confidence wider than 2% is dropped. Outside the US regular session (Mon–Fri 09:30–16:00 America/New_York; holidays not modeled) a stale equity quote is labelled `MARKET_CLOSED` and the last close is never used as a reference.
- **Premium/discount (NVDAx, AAPLx, SPYx, GOOGLx, MSFTx, COINx): BLOCKED_EXTERNAL_DEPENDENCY.** The configured Hermes API key is valid but is not entitled to those equity feeds (`403 Not entitled`). A `/v1/symbols?asset_type=equity&entitled_only=true` call on 2026-12-05 returned only `Equity.US.TSLA/USD`, `Equity.US.QQQ/USD` and `Equity.US.VOO/USD`. The UI shows `NOT_ENTITLED` rather than a number.
- The Hermes key is a server-only secret (`PYTH_HERMES_API_KEY`), sent as `Authorization: Bearer` (never a query parameter, never `NEXT_PUBLIC_`). If the key is missing, the existing blocked/stale on-chain path is used.
- Live evidence of the liquidity difference: on 2026-12-04, a $25 USDC → NVDAx Jupiter quote reported 4.67% price impact, versus ~0.02% for SOL. The true-cost panel makes this visible before any trade.

## Next

An underlying price source (licensed feed or the issuer's NAV/reference), issuer intelligence pages, and RWA-as-collateral analytics (spec §13.4–13.5).
