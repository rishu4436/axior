# RWA markets

## What ships

- `/rwa` screener: CoinGecko `/rwas/markets` with stock / ETF / commodity filters, sorted by tokenized market cap. Each row shows the tokenized price, 24h/7d change, volume, a sparkline and any **verified Solana instrument** from the registry.
- Detail panel: Solana mint, issuer (`backed-finance` for xStocks), underlying (e.g. `NASDAQ:NVDA`), token program (Token-2022), issuer transfer-restriction notice, and a trade link.
- US session indicator (09:30–16:00 America/New_York, Mon–Fri; **exchange holidays not modelled**, and the UI says so).
- 8 xStocks are tradable in the terminal (demo, plus live quote and simulate via Jupiter): NVDAx, TSLAx, AAPLx, SPYx, QQQx, GOOGLx, MSFTx, COINx.

## Honesty rules

- CoinGecko's `tokenized_market_data` is an aggregate of tokenized markets, **not** the underlying stock price. Every RWA surface labels it.
- **Premium/discount is BLOCKED_EXTERNAL_DEPENDENCY**: it needs a timestamped underlying price in the same currency from a licensed equity feed. `rwaPremium()` is implemented and refuses to compute without it, and the UI shows the blocker instead of a number.
- Live evidence of the liquidity difference: on 2026-12-04, a $25 USDC → NVDAx Jupiter quote reported 4.67% price impact, versus ~0.02% for SOL. The true-cost panel makes this visible before any trade.

## Next

An underlying price source (licensed feed or the issuer's NAV/reference), issuer intelligence pages, and RWA-as-collateral analytics (spec §13.4–13.5).
