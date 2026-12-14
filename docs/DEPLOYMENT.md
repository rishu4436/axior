# Deployment

## Production

The public alias is [axior-app.vercel.app](https://axior-app.vercel.app). Vercel project `axior` uses root `apps/web`, Next.js 16 and Node 22. The workspace install runs `cd ../.. && pnpm install --frozen-lockfile`, followed by `next build` in the app.

Read the deployed commit and configuration from the running deployment. A merge, a READY build and a change of production traffic are separate events. The settings recorded on 2026-12-07 had automatic domain assignment off, branch checks on `main` and `next`, and the `production-promotion` GitHub environment restricted to `main` with owner review. Verify current settings before relying on them.

## Local

Use Node 22 and pnpm 9.15.4. From the repository root, run `corepack pnpm install --frozen-lockfile` and `corepack pnpm dev`. The default app URL is `http://localhost:3100`. Optional configuration goes in `apps/web/.env.local` using [the example](../.env.example). Leave public execution off for local development and previews. Some data feeds require provider credentials.

## Live mainnet execution

| Server setting | Effect |
|---|---|
| `MAINNET_BROADCAST_ENABLED` | Defaults to false. Requires `true` and a valid ticket secret for public spot, Jupiter Lend or perps submission, including closes. |
| `EXECUTION_TICKET_SECRET` | Private random HMAC key, at least 32 characters. A deployment with a new key rejects tickets from the old key. |
| `LIVE_PERPS_ENABLED` | Defaults to false. Requires `true` in addition to the global gate for new positions and increases. Full closes use the global gate. |
| `LIVE_MAX_TX_USD` | Default $100. A numeric setting of zero or above $10,000 falls back to $100. For perps it caps USDC collateral per increase. At 20×, $100 collateral represents $2,000 of gross exposure before fees. |
| `LIVE_MAX_SLIPPAGE_BPS` | Default 300, maximum 500 for swaps and perpetuals. |
| `LIVE_SUBMIT_PER_MIN` | Default 6, maximum 60. Per IP and wallet, per instance and submission route. |
| `DEFAULT_TRADING_MODE` | Build-time UI default, normally `demo`. Reloading clears the prior mode selection and transaction approvals. Live still requires wallet approval. |
| `APP_ENV`, `QA_MODE`, `AUTONOMOUS_EXECUTION_ENABLED` | Use `production`, `false`, `false` on production. Restricted QA is local only and automation is unsupported. |

Scope trading secrets to Production. Keep signing-related secrets and provider credentials out of `NEXT_PUBLIC_*`, source control, logs and untrusted preview builds. Environment changes take effect on a new deployment. Existing deployment URLs can retain earlier settings.

## Verify before and after promotion

Use the [release gates](./RELEASE_POLICY.md#required-gates). Before changing traffic, record the deployment ID and commit currently served by the alias. Check the exact candidate URL, then repeat on the alias after promotion. These are read-only checks. Set `BASE` to the URL under review.

```bash
BASE=https://axior-app.vercel.app
curl -fsS "$BASE/api/v1/version" | jq '.data | {commit, deploymentId, environment}'
curl -fsS "$BASE/api/v1/health" | jq '.data.flags | {appEnv, qaMode, broadcastEnabled, livePerpsEnabled, defaultTradingMode}'
curl -fsS "$BASE/api/v1/execution/targets" | jq '.data.mainnet | {sign, broadcast, flows, maxTxUsd, maxSlippageBps, perps}'
curl -fsS "$BASE/api/v1/qa/status" | jq -e '.data.enabled == false'
```

- Verify the expected commit and deployment, `appEnv=production`, `qaMode=false`, and the approved limits. A redeploy can have the same commit and different settings.
- Compare `broadcastEnabled` to `mainnet.sign`, `mainnet.broadcast` and `perps.close`. Compare `livePerpsEnabled` to `perps.open`. Confirm all match the [intended policy](./RELEASE_POLICY.md#execution-policy). Treat missing fields as unverified.
- Check `/status`, `/trade`, `/earn` and `/futures` without a wallet. Verify Demo cannot request signatures and Live identifies real funds, limits and any paused flow. A configured flag alone cannot prove that a trade will settle.

## Promotion

The older [promotion workflow](../.github/workflows/promote.yml) enforces `broadcastEnabled=false` after changing traffic. A failure at that step can leave the candidate live. Its dry run skips the post-check. For an authorized wallet-enabled release, complete the gates manually, including `AXIOR_BASE_URL="$CANDIDATE_URL" corepack pnpm test:browser` against the candidate, then promote the verified production deployment from a linked checkout.

```bash
vercel promote "$CANDIDATE_ID" --scope rishu4436s-projects
```

## Rollback

- **Pause new perps exposure.** Set `LIVE_PERPS_ENABLED=false` in Production, redeploy and promote the verified build. Expect `open=false` and `close=true` if the global gate remains enabled.
- **Stop all public submissions.** Set `MAINNET_BROADCAST_ENABLED=false`, redeploy and promote. Expect both effective flags and both perps actions to be false. Existing positions and already-submitted transactions remain active on-chain. Affected users may need the venue directly to manage positions.
- **Restore an earlier build.** Inspect the recorded previous READY production deployment and its effective settings before restoring. An older deployment can re-enable execution or predate the independent perps switch. Use an approved restore target with the desired policy.

```bash
vercel promote "$ROLLBACK_ID" --scope rishu4436s-projects
```

The [rollback workflow](../.github/workflows/rollback.yml) checks the restored commit. Repeat the verification above, including flags, limits and deployment ID. If the goal is to stop execution across all URLs, review access to previous wallet-enabled deployments as well.
