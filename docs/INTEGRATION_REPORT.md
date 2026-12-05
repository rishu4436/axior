# Technical integration report (Phase A)

Sources were read on 2026-12-04 from official docs only: docs.coingecko.com (llms.txt index, authentication, rate limits, RWA, onchain, derivatives) and developers.jup.ag (llms.txt, Swap V2 order/build/execute, Tokens v2, Perps). Each claim below was then checked with live requests from the AXIOR box.

| Provider | Capability | Doc claim | Live observation | AXIOR decision |
|---|---|---|---|---|
| CoinGecko | Auth | demo header `x-cg-demo-api-key`, pro `x-cg-pro-api-key` on pro base | matches | `resolveCoinGecko()` |
| CoinGecko | Keyless | public endpoints rate-limited | most market endpoints 200; megafilter and token info 401; onchain pools 401 **only with `include`** | omit `include` keyless; blocked features labelled |
| CoinGecko | Funding | `funding_rate` per period | interval absent | no annualization |
| CoinGecko | RWA | `/rwas/markets` tokenized market data and `simple/price` of each xStock | aggregate screener plus the token leg of the premium | labelled; token price used for premium only when ≤ 15 min old |
| Pyth Hermes | RWA reference | `GET /v2/updates/price/latest` with `Authorization: Bearer` (server-side) | `Equity.US.<T>/USD` × mint multiplier | Live for TSLA and QQQ (key entitled). Other registry equities return `403 Not entitled`. Premium withheld when stale or when the US session is closed |
| Jupiter | Swap V2 `/order` | quote, plus a tx when `taker` is given | unfunded taker gives "Insufficient funds" and no tx | reason shown verbatim |
| Jupiter | `/execute` | lands signed tx | not called | broadcast absent |
| Jupiter | Rate limit | keyless 0.5 RPS | 429 if faster | server queue 2.1s spacing |
| Jupiter | Perps | Anchor IDL, keeper PositionRequest, docs WIP | n/a | demo simulation only |
| Solana | simulateTransaction | `sigVerify:false`, `replaceRecentBlockhash` | works for unsigned v0 tx | preview-only simulate |
| Solana | tx versions | legacy/v0 | v1 txs also present on mainnet | decoder handles v1 |

See COINGECKO_INTEGRATION.md and SOLANA_INTEGRATION.md for detail and evidence.
