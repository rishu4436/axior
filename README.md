<p align="center"><img src="apps/web/public/brand/axior-logo-light.svg" alt="AXIOR" height="56"></p>

<p align="center"><b>One Terminal. Every Market.</b><br>Non-custodial multi-asset trading terminal on Solana: crypto, long-tail tokens and tokenized stocks, with CoinGecko market intelligence and Jupiter routing.</p>

> Built for the Superteam **Long Tail** hackathon (Trading & Financial Markets, CoinGecko + Solana).
> **Live app:** [https://axior-app.vercel.app](https://axior-app.vercel.app)
>
> **Safety:** this build never signs or broadcasts transactions. Live mode = real quotes + mainnet simulation only.

![Trade terminal, live quote](docs/screenshots/desktop-1440-trade-live-quote.png)

## What works (milestone 1)

- **Markets**: crypto, Solana ecosystem, perpetuals, tokenized equities/ETFs/commodities, long-tail Solana pools with risk flags, watchlist (CoinGecko).
- **Trading terminal** for 17 tradable verified Solana assets, including 8 xStocks (the registry holds 19 verified entries; USDC and USDT are the quote assets, so they have no terminal of their own): candles/line, SMA/EMA/Bollinger/RSI, fill markers, TP/SL/entry lines.
- **Demo account**: virtual USDC, spot market and limit orders, SOL perp simulation with TP/SL and liquidation, positions, fills, an append-only ledger, reset.
- **Live mode**: Jupiter Swap V2 executable quote → minimum received, route, price impact, **true-cost breakdown** vs CoinGecko → server-side prepare, allowlist inspection and **mainnet simulation**. Signing is disabled.
- **RWA screener**, **funding monitor**, **portfolio**, and a **system status** page with a capability matrix.

See [docs/CAPABILITY_MATRIX.md](docs/CAPABILITY_MATRIX.md) for the honest status of every feature.

## Quick start

```bash
corepack enable && pnpm install
pnpm build && pnpm start        # http://localhost:3100 — works without any API key
pnpm test                       # 107 unit/security/integration tests
pnpm exec playwright install chromium && pnpm test:browser   # 25 browser tests (live data)
```

Optional server env (see `.env.example`): `COINGECKO_API_KEY` + `COINGECKO_API_PLAN`, `JUPITER_API_KEY`, `SOLANA_MAINNET_RPC_URL`.

## Repository

```
apps/web                 Next.js 16 app + /api/v1 route handlers (server-only keys)
packages/financial-engine  bigint fixed-point money math, true cost, perps, funding, indicators
packages/coingecko         budget-aware CoinGecko client
packages/solana            Jupiter V2 client, tx inspection, simulate-only RPC, lifecycle
packages/asset-registry    mint-verified instruments (CoinGecko × Jupiter)
packages/paper-trading     demo engine + ledger
packages/database          Drizzle schema + migration
docs/                      product, architecture, integrations, security, testing, screenshots
```

## Docs

[Product](docs/PRODUCT.md) · [Architecture](docs/ARCHITECTURE.md) · [Design system](docs/DESIGN_SYSTEM.md) · [CoinGecko](docs/COINGECKO_INTEGRATION.md) · [Solana](docs/SOLANA_INTEGRATION.md) · [Financial models](docs/FINANCIAL_MODELS.md) · [RWA](docs/RWA_MARKETS.md) · [Security](docs/SECURITY.md) · [Testing](docs/TESTING.md) · [Deployment](docs/DEPLOYMENT.md) · [Hackathon](docs/HACKATHON_SUBMISSION.md) · [Log](docs/IMPLEMENTATION_LOG.md)

Market data by [CoinGecko](https://www.coingecko.com/en/api). Routing by [Jupiter](https://jup.ag).
