# Mainnet real-funds QA (2026-12-07)

Wallet: `6wJNu2enH5M15zJQCfqk8Fv6kQ8aLmcHVGGFvnaUtAWY`. It is a dedicated QA wallet funded by the owner with 0.189960576 SOL (about $11.8). The key lives on the box only and was never committed or uploaded.

Every transaction went through AXIOR's **production** API (`https://axior-app.vercel.app`; steps 01-04 on deployment `dpl_FjfmnwPdY9EjpT8K1WnfadMSvqmB` (71d678d), steps 05-06 on `dpl_Gam6w2x6cwMrSTVZt96uEyJugL3L` (f04a7e1)):
1. quote, then build, inspect and simulate;
2. guardrails, then the HMAC ticket;
3. local signing with the QA keypair;
4. `POST /api/v1/execution/submit`.

Each signature was then re-read independently from `api.mainnet-beta.solana.com` at `finalized` commitment ([onchain-verification.json](./onchain-verification.json)): all have `err: null`, and the QA wallet is the fee payer.

Amounts are atomic units: SOL 9 decimals, USDC 6, NVDAx 8, jlUSDC (`9BEcn9…`) 6.

| Step | Signature | Slot | Block time (IST, Asia/Calcutta) | Amounts | Fee (lamports) | Notional | Result |
|---|---|---|---|---|---|---|---|
| 01-sol-to-usdc | [4mbEHg5t4LbJY8dG…](https://solscan.io/tx/4mbEHg5t4LbJY8dGzy3v5BEj5CxJPMzWaUrMPVWGcu3sA5zFN5yrcTR68BqBCYhFBa2roFseEtkF38TPnLfAwUnD) | 478578984 | 7/12/2026, 17:30:31 IST | in 65000000 / out 4042370 (quoted 4043837, min 4003399) | 24334 | $4.34 | MAINNET_SETTLED |
| 02-usdc-to-sol | [5asfFcVj7L4NTZSj…](https://solscan.io/tx/5asfFcVj7L4NTZSjUjdGCS6aJ1nzTJudSc58R12YyCsobQhjf2RH6KngAcPk9AdkksKh7jpdVGZJ4F96PjNNkE3L) | 478579031 | 7/12/2026, 17:30:41 IST | in 1000000 / out 16081305 (quoted 16083040, min 15922210) | 9237 | $1.05 | MAINNET_SETTLED |
| 03-usdc-to-nvdax | [5a7DQd4uvshheZPG…](https://solscan.io/tx/5a7DQd4uvshheZPG6vS2KCegQMhfsE2szVrJCF7cbWoc5PAgoZYvjvLkXN196JFSSKHTDJD7zp3r4yX1JdHRBG6t) | 478579148 | 7/12/2026, 17:31:07 IST | in 1500000 / out 1119239 (quoted 1119265, min 1108073) | 12647 | $1.67 | MAINNET_SETTLED |
| 04-nvdax-to-usdc | [34d2sb1Em4gvaU62…](https://solscan.io/tx/34d2sb1Em4gvaU62iAmCGDqzYV2dWZBw9HZQAS7srvWJkM5GBWrKRjvVmu8DdmJC5TiJhkFrw5x6mNjK5jhGyq1U) | 478579205 | 7/12/2026, 17:31:20 IST | in 1119239 / out 1498130 (quoted 1498245, min 1483263) | 9030 | $1.57 | MAINNET_SETTLED |
| 05-jl-earn-supply-usdc | [4whrHfD1yD69QEAh…](https://solscan.io/tx/4whrHfD1yD69QEAhiGKdDDcz5JZbMzAZmqXcGuDUGo8Sc5CAgesKkLMhEzo1MGYMAWiQVpByfoBUi8PT6g4GtjTy) | 478584275 | 7/12/2026, 17:49:20 IST | EPjFWd… -2000000; 9BEcn9… 1864985 | 5000 | $2.19 | MAINNET_SETTLED |
| 06-jl-earn-withdraw-usdc | [oMGEYz1kiY7Fap8Q…](https://solscan.io/tx/oMGEYz1kiY7Fap8QnNiireXGnGD1vKC55AkxZANSVLxSN681NBxsUuvQESYo3c7QzZv3C1QaNCXbP2rtrteyfzG) | 478584418 | 7/12/2026, 17:49:51 IST | 9BEcn9… -1864054; EPjFWd… 1999000 | 5000 | $2.09 | MAINNET_SETTLED |

Gross notional throughput: **$12.91** (the cap was $50).

Network fees: 65,248 lamports in total. Token-account rent (USDC, NVDAx, jlUSDC accounts) of about 0.0045 SOL is locked in the wallet's own accounts and can be recovered by closing them.

Refusals (no transaction sent, from [ledger.jsonl](./ledger.jsonl)):
- Supply #1 was refused: `USD value could not be determined`. The jlUSDC share token had no price. This is a real bug, fixed in PR #26 and released before the retry.
- Withdraw of exactly 2,000,000: simulation failed (`Custom 1`, rounding), so the gates refused it. It was retried with 1,999,000. 931 jlUSDC (about $0.001) remain supplied.
- Borrow (vault 1, SOL→USDC): production prepare failed with 502, because the `@jup-ag/lend/borrow` SDK fails to load on Vercel (`ERR_REQUIRE_ESM`). Nothing was signed.
  - Re-run 2026-12-07 18:16 IST on production `65f3cf5`, after #29 pinned `rpc-websockets@9.3.8`: prepare succeeded (inspection OK), but pre-sign simulation failed with `InstructionError [2, Custom 1]` (insufficient funds). The vault takes wSOL collateral and the adapter adds no SOL→wSOL wrap. The gates refused the transaction and nothing was signed. Follow-up: add wrap/unwrap instructions, fork-verify them, then retest.
- Perps: skipped, nothing attempted. Jupiter Perps transactions need 3 signers (user, keeper, Jupiter executor via `/transaction/execute`). The JLP markets need at least $10 of collateral, and with the 0.03 SOL reserve that exceeds the wallet.

Production negative tests (no funds moved), in [00-production-negative-tests.json](./00-production-negative-tests.json):
- a forged ticket gives 422 `REFUSED`;
- a valid ticket with a signed transaction that invokes a non-allowlisted program gives 422 `REFUSED` (message hash mismatch);
- a mainnet prepared id without a ticket gives 410.
