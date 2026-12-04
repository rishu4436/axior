# Solana integration

## Network

- Mainnet-beta only. `assertMainnet()` checks the genesis hash `5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d` before any simulation, and `/api/v1/health` reports the result.
- RPC: `SOLANA_MAINNET_RPC_URL` if set, otherwise the public endpoint (rate-limited; labelled "Public" on `/status`).

## Asset registry (`packages/asset-registry`)

Settlement identity is the **mint address, never the symbol**. `scripts/verify-registry.ts` cross-checks each candidate's mint between CoinGecko `/coins/{id}` `detail_platforms.solana` and the Jupiter Tokens API v2, and records decimals, token program (SPL vs Token-2022) and mint/freeze authorities. Result: 19/19 VERIFIED (17 tradable base assets plus the quote assets USDC and USDT: SOL, USDC, USDT, JUP, BONK, JTO, PYTH, RAY, WIF, JitoSOL, mSOL, and the xStocks NVDAx, TSLAx, AAPLx, SPYx, QQQx, GOOGLx, MSFTx, COINx). Quotes and simulations refuse any mint not VERIFIED in the registry.

## Jupiter Swap API V2 (verified from developers.jup.ag, 2026-12-04)

- `GET https://api.jup.ag/swap/v2/order` returns an executable quote. With `taker`, it also returns an assembled, unsigned base64 transaction.
- `POST /swap/v2/execute` is **never called** (it would land a signed tx).
- Keyless: 0.5 RPS. AXIOR serializes calls server-side (2.1s spacing keyless, 1.05s with `JUPITER_API_KEY`) and caches quote-only responses for 4s.
- Response checks: input/output mint and `inAmount` must echo the request. AXIOR computes its own floor-rounded minimum received and also shows Jupiter's threshold. Quotes expire after 30s in the UI (countdown, then a disabled simulate button).
- `priceImpactPct` is a fraction (0.00018 = 0.018%). `feeBps` is already reflected in `outAmount`, so the true-cost view shows it as "included in quote" rather than double counting.

## Prepare → inspect → simulate (never sign)

`POST /api/v1/transactions/simulate {inputMint, outputMint, amount, slippageBps, taker}`

1. The server requests `/order` with the connected wallet as `taker`. The client cannot inject transaction bytes.
2. If Jupiter returns no transaction (for example "Insufficient funds"), the reason is shown verbatim.
3. `inspectTransaction()` decodes the tx (legacy, v0 and v1 messages), checks that the fee payer equals the taker, flags extra signers, enforces a program allowlist (System, ComputeBudget, SPL Token, Token-2022, ATA, Memo, Jupiter v6 `JUP6Lkb…`), and reads the compute-unit limit and price to compute the max priority fee.
4. `assertMainnet()`, then `simulateTransaction` with `sigVerify:false, replaceRecentBlockhash:true`.
5. The response says signing is disabled. The UI's "Sign & send" control is visibly disabled with that reason.

### Evidence (real, mainnet)

| Date (IST) | Path | Route | Result |
|---|---|---|---|
| 2026-12-04 13:44 | direct (`scripts/capture-jupiter-fixture.ts`) | 0.01 SOL → USDC, router metis | err null, 212,822 CU |
| 2026-12-04 14:04 | through the app API `POST /api/v1/transactions/simulate` | 0.01 SOL → USDC, router metis, out 671,873 µUSDC | inspection ok (ComputeBudget, System, SPL Token, Jupiter v6; CU limit 255,770; max priority 6,919 lamports; 932 bytes, v0), **simulation err null, 186,962 CU, slot 477308443** |

The taker was a public mainnet fee payer taken from a recent successful Jupiter transaction (read-only use of a public address; no keys). Raw API response: `docs/evidence/simulate-route-evidence.json`; registry verification log: `docs/evidence/registry-verify.log`. **No transaction signature exists, because nothing was signed or sent.**

## Wallets

`@solana/wallet-adapter-react` with Wallet Standard auto-detection (`wallets=[]`), so any installed standard wallet appears. AXIOR only reads `publicKey` and never calls `signTransaction`; a security test greps the source for any signing or sending call. Balances come from `/api/v1/wallet/{address}/balances` (SOL plus SPL and Token-2022 accounts), and unknown mints are flagged "Unverified mint". EVM addresses are rejected.

## Execution lifecycle

`packages/solana/src/lifecycle.ts` implements the spec §23 state machine. `UNKNOWN → SUBMITTED` is forbidden, so an execution whose outcome is unknown can never be retried blindly.
