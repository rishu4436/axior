# Release policy

Status of this document: **policy and implementation are in the repository; settings 1-4 in
[DEPLOYMENT.md](./DEPLOYMENT.md#settings-applied-2026-12-07) were applied on 2026-12-07.** Auto-assign of production
domains is off, so a merge into `main` builds a production candidate but does not go live until promoted. The promote and
rollback workflows are on `next` and are not yet on `main`, so they cannot be dispatched until a release PR lands them
(see the gap section below).

## Principles

1. **Previews are automatic, production is a decision.** Every branch and pull request gets a Vercel preview with no human
   step. Production changes only when the owner approves a promotion.
2. **Nothing is promoted that has not passed every gate on that exact commit.** The promote workflow verifies this itself
   instead of trusting that someone looked.
3. **Rollback is one command and is always documented.** Every promotion records the deployment it replaced.
4. **Public production never broadcasts.** `MAINNET_BROADCAST_ENABLED` and `AUTONOMOUS_EXECUTION_ENABLED` are `false`
   (the app refuses to boot otherwise), `QA_MODE` is off, and the QA broadcast route answers 404. The promote workflow
   re-checks all three on the live site after every promotion. Turning any of them on is not a release; it is a separate
   owner decision (see [MAINNET_QA_PLAN.md](./MAINNET_QA_PLAN.md)).

## Branches

| Branch | Purpose | Deploys to | Who merges |
|---|---|---|---|
| `feature branches` (`ws/*`, `m2/*`, ...) | one piece of work | preview (automatic) | PR into `next` |
| `next` | integration branch; always shippable-in-principle | preview (automatic) | PR from a feature branch, CI green |
| `main` | what production runs | production build (**not live until promoted**, once gating is enabled) | **release PR `next` -> `main`, only with owner authorization** |

## Required gates

| Gate | Where it runs | Blocks |
|---|---|---|
| Typecheck (`pnpm typecheck`, strict TS across all packages) | CI job `verify` | merge to `next` and `main`, promotion |
| Unit, security and integration tests (`pnpm test`, includes the PGlite DB tests, `tests/security/*`, the QA gate tests and the Intelligence-isolation tests) | CI job `verify` | same |
| Production build (`pnpm build`) | CI job `verify` | same |
| Dependency audit: `pnpm audit --prod --audit-level high` and `pnpm audit --dev --audit-level critical`. Ignored advisories live only in `package.json` `pnpm.auditConfig` with a written rationale in [SECURITY.md](./SECURITY.md) | CI job `verify` | same |
| Secret scan: gitleaks over full history, plus "no tracked `.env`" | CI job `secrets` | same |
| Browser suite (Playwright) against the PR's own Vercel preview of that exact commit | CI job `e2e-preview` (pull requests) | merge to `main` (branch protection) and promotion |
| Browser suite against the exact production candidate deployment | `promote` workflow, before promoting | promotion |
| Post-promotion verification: production serves the commit; `broadcastEnabled=false`, `qaMode=false`, `appEnv=production`; `/api/v1/qa/submit` is 404 | `promote` workflow, after promoting | marks the run failed and prints the rollback command |

`main` branch protection requires `verify`, `secrets` and `e2e-preview` (configured earlier; unchanged by this work).
CI runs on every pull request regardless of its base branch and on pushes to `main` and `next`, so a PR into `next` and
the release PR into `main` are checked identically.

## How a release happens

1. Work lands on `next` through reviewed PRs with green CI.
2. When the owner wants a release, open a PR `next` -> `main` (title: `release: <date> <summary>`). Required checks run,
   including `e2e-preview` against that PR's preview.
3. **Owner authorization is required to merge it.** Authorization means an explicit owner message naming the release (or
   the owner merging it). An assistant never merges into `main` on its own.
4. After merge, Vercel builds the production candidate. With gating enabled it is built but not live.
5. Run the **Promote to production** workflow (Actions tab -> "Run workflow", branch `main`). Start with `dry_run=true`: it
   runs the gate and the candidate smoke test and promotes nothing. Then run again with `dry_run=false`; the
   `production-promotion` environment asks the owner to approve before the job starts.
6. The run summary prints the **rollback point** (the deployment that was live before) and the verification result.

## Hotfix

A hotfix is the same path, shorter: branch from `main`, PR into `main` (all required checks still apply), merge, promote.
Then merge `main` back into `next`. Rolling back is always faster than fixing forward when in doubt.

## Rollback

Use the **Rollback production** workflow (needs the same approval), or from a linked checkout:

```bash
vercel rollback <deployment-id-or-url> --scope rishu4436s-projects     # instant, no rebuild
vercel promote  <deployment-id-or-url> --scope rishu4436s-projects     # same effect; also re-promotes a newer one
```

Hobby-plan note: Vercel documents instant rollback on Hobby as limited to the previous production deployment, whereas `vercel
promote` is the general mechanism for making an existing READY production deployment current, so the workflow uses `promote`.
Confirm on first real use (the dry run does not exercise it) and prefer the immediately previous deployment as the rollback
point. The current rollback point is recorded in [DEPLOYMENT.md](./DEPLOYMENT.md#rollback).

## Current gap: promote workflow is not on `main` yet

Settings 1-4 were applied on 2026-12-07 (read-only verification in [DEPLOYMENT.md](./DEPLOYMENT.md#settings-applied-2026-12-07)):
the `production-promotion` environment, its `VERCEL_TOKEN` secret, `autoAssignCustomDomains: false`, and branch protection
on `next`. A `dry_run=true` dispatch against production SHA `00e3236` could not start, because `promote.yml` is only on
`next`. Until a release PR puts it on `main`:

- feature work still merges only into `next`;
- `next` -> `main` still needs explicit owner authorization;
- a merge to `main` builds a production candidate but does not change `axior-app.vercel.app`;
- the promote and rollback workflows cannot be dispatched.

## What is deliberately not part of release

- Real-funds mainnet testing. It runs in a separate, local, restricted QA environment and never on a Vercel deployment.
- CoinGecko webhooks, Pyth plans, paid services: owner decisions, tracked outside release.
- Changes to account-level or project-level Vercel settings, GitHub environments, repository secrets or branch protection:
  made only with explicit owner authorization, listed with exact commands in DEPLOYMENT.md.
