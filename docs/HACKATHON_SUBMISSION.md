# AXIOR · Superteam Long Tail

**Trading & Financial Markets** · [Track brief](https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data) · [Source](https://github.com/rishu4436/axior) · [Run locally](../README.md#quick-start)

**How much would this order cost at my size?** A token can have a familiar ticker and a thin market on Solana. AXIOR lets traders test an order against pool reserves, compare a Jupiter route with an independent CoinGecko price and check the result after execution. Anyone can try the workflow with virtual USDC.

## 2:35 demo script

Use a disconnected wallet. Start in **Demo** at `/trade/nvdax`. Keep the data sources and timestamps visible. Read the figures on screen as they change. NVDAx is a tokenized security with issuer restrictions. Its token price can differ from the underlying share.

| Time | Show | Say |
|---|---|---|
| 0:00–0:15 | Point to NVIDIA xStock and its CoinGecko price. | “What happens if I buy $25 of NVDAx on Solana? What if I change that to $250,000? The ticker stays the same. The cost of getting in can change dramatically.” |
| 0:15–0:40 | Open **Pre-trade check**. Select **Buy**, enter `25` in **Size (USD)** and choose **Run check**. | “AXIOR checks the token’s price and looks up the pools that trade its Solana mint. I can see how much of the observed liquidity my order represents, how active those pools are and when the price was observed.” |
| 0:40–1:10 | Change only the what-if size to `250000` and run again. Compare reserves, 24-hour volume and estimated impact. | “This is a hypothetical size. Watch the estimate change while my order stays untouched. AXIOR models a simple swap in the largest observed pool. Concentrated liquidity and a route that splits across pools can produce a different result. So what can I actually get?” |
| 1:10–1:45 | Switch to **Live**, select **Buy**, enter `25` under **You pay (USDC)**. Show the route, minimum received and automatic **Jupiter vs CoinGecko** comparison. Stop at the quote. | “Jupiter finds a route for this amount. The ticket checks that quote against the CoinGecko token price. Here’s the expected output and here’s the minimum I’d accept. My slippage setting protects that minimum. It doesn’t tell me whether the starting quote was expensive. I can see all of this before connecting a wallet.” |
| 1:45–2:12 | Return to **Demo**. Buy `0.1` NVDAx with a market order. Open **Fills**, then **Ledger**. | “Let’s try the trade with virtual funds. This quantity is in tokens. The report keeps the original CoinGecko price and its timestamp. Here’s the difference between the simulated fill and that reference. The fee is separate, so I can trace the total back to my balance.” |
| 2:12–2:35 | Show the [archived December 7 QA record](evidence/mainnet/SUMMARY.md), row 03, then its Solscan link. | “Here’s an earlier mainnet test with the same token. The wallet received slightly less than Jupiter quoted, but more than the protected minimum. That distinction matters. AXIOR lets me check liquidity before a trade and verify what reached my wallet afterwards.” |

If a quote or reference is missing, show the unavailable state and retry when the feed recovers. Keep historical evidence labeled separately from the recording.

## How the CoinGecko API is used

- **Discover by mint.** In `/markets?tab=longtail`, open a Solana pool to carry its address and base mint into research. [CoinGecko Onchain](https://www.coingecko.com/en/api/) and [GeckoTerminal](https://www.geckoterminal.com/) supply pool liquidity, activity, candles and recent trades where available.
- **Check the order.** The ticket follows side, size and current quote. The independent what-if form uses the largest observed pool for its constant-product estimate. [BabyGecko](BABYGECKO.md) provides contextual explanations and sources without signing orders.
- **Measure the outcome.** CoinGecko prices drive [paper trades](DEMO.md). New eligible USDC spot receipts retain the reference observed at preparation. Older receipts, unreviewed assets and missing or stale observations can lack a benchmark. The report keeps the quote difference separate from reference cost to avoid counting it twice.

## How Solana is used

Solana mint addresses identify the assets. Jupiter supplies routes and transactions. The server checks programs and signers, simulates transactions and issues short-lived execution tickets for eligible requests. Mainnet submission requires server enablement and an explicit signature from the user’s wallet. Spot receipts compare wallet balance changes with the quote, minimum and network fee.

[Earlier mainnet QA](evidence/mainnet/SUMMARY.md) documents four swaps and two Jupiter Lend Earn operations on previous builds. **Live perpetuals remain an unverified beta.** For a second demo, open `/futures?market=BTC` in Demo, choose Short and compare collateral, exposure and estimated liquidation at 2× and 5×. [Futures](PERPS.md) also covers SOL and ETH, with separate CoinGecko spot and Jupiter mark prices.

## Before submitting

- Check the [app URL](https://axior-app.vercel.app) against the intended Git commit using `/api/v1/version`. Verify public access, current data and source links on that build.
- Include the public repository, [quick start](../README.md#quick-start), [environment template](../.env.example), team X handles and two to four current screenshots or GIFs. Keep secrets out of the recording and repository.
- Attach a public video under three minutes. Document the competition-period work using the [implementation log](IMPLEMENTATION_LOG.md) and Git history, which starts on December 4, 2026.
