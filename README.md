<p align="center"><img src="apps/web/public/brand/axior-logo-light.svg" alt="AXIOR" height="56"></p>

# AXIOR · Solana trading powered by CoinGecko

**How much would this trade cost at my size?** Check pool liquidity, compare a Jupiter route with a CoinGecko reference and review the fill in your journal. Built for Superteam Long Tail · Trading & Financial Markets.

[Open the terminal](https://axior-app.vercel.app/trade/sol) · [Explore long-tail markets](https://axior-app.vercel.app/markets?tab=longtail) · [Perpetual futures](https://axior-app.vercel.app/futures) · [Hackathon walkthrough](docs/HACKATHON_SUBMISSION.md)

![Spot chart, order ticket and paper positions](docs/screenshots/axior-terminal.jpg)

## Try it without a wallet

1. Open [NVDAx](https://axior-app.vercel.app/trade/nvdax) in **Demo**. Expand **Pre-trade check** and compare $25 with $250,000. The latter is a hypothetical stress test. Look at the share of pool reserves and daily volume, estimated impact and age of the reference. NVDAx tracks a tokenized equity and can trade away from the underlying share.
2. Keep the wallet disconnected. Switch to **Live** and enter **25 USDC** to preview a Jupiter route. Compare the implied price to CoinGecko, then look at the minimum output. Quotes can change before execution.
3. Return to **Demo** and buy **0.1 NVDAx** using virtual funds. Check **Fills**, **Ledger** and **Portfolio → Journal** for the reference, execution cost and simulated account entries.

## How the CoinGecko API is used

| Step | Evidence and decision |
| --- | --- |
| Discover | Compare trending Solana pools, liquidity, turnover and transactions. Follow the mint to inspect the pool, available holder data, on-chain controls and recent activity. A symbol alone cannot identify a token. |
| Size | The order ticket checks the draft against pool reserves and 24-hour volume. A simple constant-product estimate for the largest pool can diverge from concentrated liquidity and a routed swap. The separate what-if form never edits the ticket. |
| Quote | Compare Jupiter's expected output and minimum received against the timestamped CoinGecko price. The reference and price impact describe different costs. |
| Review | Inspect the reference captured for a fill. Demo adds modelled fees and slippage. Live swaps use confirmed balance changes when available. Missing evidence stays unavailable. |

[CoinGecko endpoints](docs/COINGECKO_INTEGRATION.md) · [Pool research](apps/web/src/server/pool-research.ts) · [Calculation](packages/intelligence/src/analytics/portfolio.ts) · [Spot benchmarks](apps/web/src/lib/spot-quality.ts)

## How Solana is used

You can explore [Solana DEX pools](https://axior-app.vercel.app/markets?tab=longtail) and practice with virtual USDC without connecting a wallet. Demo orders never send a transaction to Solana.

| Step | What AXIOR does |
| --- | --- |
| Identify the token | [Pool research](apps/web/src/server/pool-research.ts) checks the Solana mint address and selected pool so tokens that share a ticker stay distinct. |
| Evaluate a setup | [BabyGecko](apps/web/src/components/babygecko/trade-plan.ts) uses closed Solana pool candles and per-candle volume from CoinGecko to check support, resistance, momentum and risk. Global price candles alone cannot qualify a setup. |
| Preview a swap | For supported pairs, AXIOR requests a Jupiter route for the order size and compares the quoted output with an independent CoinGecko reference. A quote requires no wallet signature. |
| Authorize a live transaction | AXIOR [checks the transaction](apps/web/src/server/live/policy.ts) and simulates it before asking the connected wallet to sign. Only the user can authorize a mainnet trade. |
| Verify a fill | When confirmed wallet balance changes are available, AXIOR compares the amount received with the Jupiter quote and minimum output. See the [archived mainnet receipts](docs/evidence/mainnet/SUMMARY.md). |

### Perpetual futures

[Try SOL, BTC or ETH](https://axior-app.vercel.app/futures). Compare the Jupiter mark, CoinGecko spot price and hourly borrow. Demo simulates long and short positions with leverage, take profit, stop loss and liquidation estimates. Paper triggers run while the app is open and receiving fresh prices. CoinGecko spot candles are for reference.

![Perpetual futures with the spot reference and Jupiter borrow rates](docs/screenshots/axior-futures.jpg)

**Live is real money.** A supported Solana wallet, USDC and SOL for fees and account rent are required. AXIOR inspects and simulates a request before asking the wallet to sign. The Jupiter Perps beta supports opening, increasing and fully closing positions. The default range is $10–$100 of collateral per increase, with a 20× ceiling. These limits apply to collateral per request. Exposure can be much larger. A confirmed request still needs keeper execution. A funded open and close through AXIOR remain unverified. [Perps guide](docs/PERPS.md) · [Historical swap and Earn receipts](docs/evidence/mainnet/SUMMARY.md)

### <img src="apps/web/public/brand/babygecko.svg" alt="" height="34" align="center"> BabyGecko

Open the headset icon to inspect the current asset, ask about support and resistance, draw levels or check alerts. The assistant uses deterministic commands with sourced evidence. It has no signing authority. Chat history stays in this browser.

![BabyGecko alongside the market](docs/screenshots/axior-babygecko.jpg)

## Quick start

Use Node.js 22 or 24 and pnpm 9.15.4 from the repository root.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
pnpm start
```

Open [localhost:3100](http://localhost:3100/trade/sol). In a second terminal, run `pnpm exec playwright install chromium` and `pnpm test:browser`. Some browser checks depend on current market data. Shared keyless feeds can be throttled and some datasets require paid access.

Copy [.env.example](.env.example) to `apps/web/.env.local` for optional provider configuration. Keep keys server-side and leave execution off for local development. Production requires a ticket secret and the mainnet gate. The separate `LIVE_PERPS_ENABLED` switch controls new exposure. See [deployment and rollback](docs/DEPLOYMENT.md), [security](docs/SECURITY.md) and the [capability matrix](docs/CAPABILITY_MATRIX.md).

Market data by [CoinGecko](https://www.coingecko.com/en/api/) and [GeckoTerminal](https://www.geckoterminal.com/). Routing by [Jupiter](https://jup.ag/).
