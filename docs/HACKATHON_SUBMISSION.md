# Hackathon submission: Superteam Long Tail, Trading & Financial Markets (CoinGecko + Solana)

## Package checklist

| Item | Status |
|---|---|
| Public working application | Not yet deployed (owner instruction) |
| Public GitHub repository | https://github.com/rishu4436/axior |
| Reproducible setup | README.md, DEPLOYMENT.md |
| `.env.example` without secrets | Yes |
| Screenshots | `docs/screenshots/` (pick 2–4: trade-live-quote, trade-demo, rwa, markets-longtail) |
| CoinGecko integration explanation | COINGECKO_INTEGRATION.md |
| Solana integration explanation | SOLANA_INTEGRATION.md |
| Testing report | TESTING.md |
| Capability matrix | CAPABILITY_MATRIX.md |
| Demo video script (≤3 min) | below |

## How AXIOR uses CoinGecko meaningfully

Markets discovery (coins/markets, categories), charts (OHLC + market_chart), reference prices that drive the demo engine and the true-cost comparison (simple/price with source timestamps), long-tail Solana discovery (onchain trending/new pools with quality heuristics), derivatives and funding (derivatives), tokenized RWAs (rwas/markets), and search. All of it runs through a budget-aware server client with explicit freshness and plan labelling.

## How AXIOR uses Solana

Mint-verified registry, Jupiter Swap V2 executable quotes, server-side transaction preparation, allowlist inspection, and mainnet simulation (verified: err null, 186,962 CU), plus wallet balances over RPC. **No transaction has been signed or broadcast**, and none is claimed.

## Demo video script (≈2:45)

1. **0:00–0:15** Brand intro: "AXIOR: one terminal, every market."
2. **0:15–0:45** Markets: switch tabs (Crypto → Long-tail with risk flags → Tokenized equities). Point out the source and freshness tags.
3. **0:45–1:30** Trade SOL in Demo: market buy, show the fill marker on the chart and the ledger entries; open a 5× SOL perp with TP/SL and show the liquidation line.
4. **1:30–2:10** Switch to Live: enter 25 USDC and show the Jupiter route, minimum received and the true-cost lines vs CoinGecko. Then NVDAx: the same $25 shows ~4.7% impact. Explain why that matters.
5. **2:10–2:35** RWA page: the tokenized aggregate vs the underlying, the issuer restrictions, and premium marked as blocked (no fake numbers).
6. **2:35–2:45** Status page: capability matrix. Signing is deliberately disabled until the security gate.

## Originality

All code was written during the competition period, starting 2026-12-04 (see IMPLEMENTATION_LOG.md and the git history).
