# Release policy

Production can accept transactions signed by users in their own wallets. The owner selects the execution policy for each release. Record the intended policy, candidate deployment, commit and rollback deployment together. Never use a wallet signature or a real trade as a release check.

## Execution policy

| Intended behavior | `MAINNET_BROADCAST_ENABLED` | `LIVE_PERPS_ENABLED` | Expected `mainnet.perps.open` / `close` |
|---|---|---|---|
| Quotes and simulations only | false | false | false / false |
| Spot, Jupiter Lend and full perps closes | true | false | false / true |
| Above plus opening or increasing Jupiter Perps positions | true | true | true / true |

Both flags default to false. Public submission also requires a private `EXECUTION_TICKET_SECRET` of at least 32 characters, successful inspection and simulation, an unexpired ticket and the user's signature. Missing prerequisites disable submission. Keep `QA_MODE` and `AUTONOMOUS_EXECUTION_ENABLED` false on public deployments. Keep public submission off on previews.

The perps switch can stop new exposure while retaining a path to close. The global switch also stops closes through AXIOR. Neither closes existing positions or cancels requests already sent to Jupiter. See [execution limits](./SECURITY.md#live-mainnet-execution).

## Required gates

1. Feature PRs normally target `next`. Release PRs go from `next` to `main` with owner authorization. Hotfixes can target `main` directly and should be merged back into `next`.
2. Check `verify` and `secrets` on the exact commit. These cover type checking, tests, build, dependency audits, gitleaks and tracked environment files. Check `e2e-preview` on that commit or the merged PR head. See [CI](../.github/workflows/ci.yml).
3. Confirm the production candidate is READY and serves the intended commit. Record the current live deployment ID before routing traffic. Verify the candidate's execution policy and limits using the [deployment checks](./DEPLOYMENT.md#verify-before-and-after-promotion). Run the browser suite against the candidate URL.
4. Promote the verified deployment with owner authorization. Repeat the checks on the public alias, including the deployment ID when available. If checks fail, follow [Rollback](./DEPLOYMENT.md#rollback).

## Automation limitation

[Promote to production](../.github/workflows/promote.yml) still asserts `broadcastEnabled == false` **after** moving traffic. An approved wallet-enabled deployment can be live when the job reports failure. The job does not revert traffic automatically or validate `livePerpsEnabled`. A dry run skips this post-check.

Until the workflow compares both flags to the intended policy before and after promotion, use the owner-authorized manual path in [Deployment](./DEPLOYMENT.md) for wallet-enabled releases. A successful [rollback workflow](../.github/workflows/rollback.yml) verifies the commit only. Always recheck execution policy separately.
