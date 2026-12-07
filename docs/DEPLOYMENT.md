# Deployment

## Production

Public app: **https://axior-app.vercel.app**

(`axior.vercel.app` was already taken on Vercel, so the production alias is `axior-app.vercel.app`.)

- Project: `axior` on the `rishu4436s-projects` personal Hobby team (account `rishu4436`)
- Root Directory: `apps/web`
- Framework: Next.js 16, Node 22.x
- Install: `cd ../.. && pnpm install --frozen-lockfile` (pnpm workspace)
- Build: `next build`
- Deployment Protection (Vercel Authentication / SSO) is **off** for this project so the production URL is publicly reachable
- `MAINNET_BROADCAST_ENABLED` and `AUTONOMOUS_EXECUTION_ENABLED` are `false`
- `COINGECKO_API_KEY` is a Production **Secret** (never `NEXT_PUBLIC_`). `COINGECKO_API_PLAN=pro` is a Production Config var
- `NEXT_PUBLIC_APP_URL=https://axior-app.vercel.app` is public site metadata only, not a secret

Verified 2026-12-04 (~15:15 IST, Asia/Calcutta): pages load without an auth wall; `/api/v1/health` reports `coingeckoPlan: "pro"` and CoinGecko ping ok; markets return 100 rows; long-tail Megafilter returns 20 pools; a live Jupiter Swap V2 quote returns an `outAmount` with the transaction field stripped; client bundles contain neither the API key nor secret env names; Playwright **25/25** against the production URL.

## Local

```bash
pnpm install
cp .env.example apps/web/.env.local   # optional: everything works keyless; add a Pro/Demo key for Megafilter
pnpm build && pnpm start              # http://localhost:3100
pnpm test && pnpm test:browser
```

To run the browser suite against production:

```bash
AXIOR_BASE_URL=https://axior-app.vercel.app pnpm test:browser
```

## Rollback

Current state (re-verified 2026-12-07 ~14:36 IST, Asia/Calcutta; production was not changed today):

| | Deployment | Commit | Created (IST, Asia/Calcutta) |
|---|---|---|---|
| **Live production** | `dpl_GsTQizpY1qiFmpK76AWXLNjCvj6k` (`axior-pjgnypfn8-rishu4436s-projects.vercel.app`) | `00e3236` PR #16 merge (hotfix/logo-swoosh) | 2026-12-05 15:11 |
| **Rollback point (previous production)** | `dpl_9w58BwemUTNSkCgJm6wqdYR1ksV9` (`axior-8kxf6jm36-rishu4436s-projects.vercel.app`) | `4695b36` PR #10 merge (docs only on top of `9dc95fd`) | 2026-12-05 13:38 |
| Earlier known-good | `dpl_Fn4fHZEawbuP7gosifthHVBTGnHy` (`axior-6w4rl7s4d-rishu4436s-projects.vercel.app`) | `9dc95fd` Pyth Hermes RWA premium | 2026-12-05 12:52 |

(The earlier rollback point recorded at the start of Milestone 2, `dpl_49FJ7Z3a…` at `57be7b3`, is superseded.) Every promotion
run records the then-current production deployment in its run summary; that is always the rollback point for that release.

Restore without rebuilding, from a linked repo root:

```bash
# Check what production serves now
curl -s https://axior-app.vercel.app/api/v1/version
vercel inspect https://axior-app.vercel.app --scope rishu4436s-projects

# Roll back (previous production deployment) or promote any earlier READY production deployment
vercel rollback axior-6w4rl7s4d-rishu4436s-projects.vercel.app --scope rishu4436s-projects
vercel promote  axior-6w4rl7s4d-rishu4436s-projects.vercel.app --scope rishu4436s-projects
```

or run the **Rollback production** GitHub workflow with the deployment id. After a rollback Vercel stops auto-assigning new
production deployments until one is promoted again.

## Live mainnet execution (kill switch and rollback)

Public, user-signed mainnet execution was enabled on 2026-12-07 (owner decision). Production env vars (Vercel, Production scope):

| Variable | Value | Notes |
|---|---|---|
| `MAINNET_BROADCAST_ENABLED` | `true` | **Kill switch.** Anything other than `true` refuses every mainnet submit and issues no tickets |
| `EXECUTION_TICKET_SECRET` | random 48 bytes (Secret) | HMAC key for execution tickets. Without it (or shorter than 32 chars) broadcast stays off. Rotating it invalidates in-flight tickets only |
| `LIVE_MAX_TX_USD` | unset, so the default `100` applies | per-transaction USD ceiling (hard max 10000) |
| `LIVE_MAX_SLIPPAGE_BPS` | unset, so the default `300` applies | hard max 500 |
| `LIVE_SUBMIT_PER_MIN` | unset, so the default `6` applies | per IP and per wallet, per instance |

**Turn it off (fastest, about 1 minute):**

```bash
vercel env rm MAINNET_BROADCAST_ENABLED production --scope rishu4436s-projects -y
printf 'false' | vercel env add MAINNET_BROADCAST_ENABLED production --scope rishu4436s-projects
vercel redeploy https://axior-app.vercel.app --scope rishu4436s-projects   # then: vercel promote <new deployment> (auto-assign is off)
```

Or promote the previous deployment (`vercel promote <deployment> --scope rishu4436s-projects`). Either way, verify
`curl -s https://axior-app.vercel.app/api/v1/health | jq .data.flags.broadcastEnabled` prints `false`.

## Build-version indicator

Every build inlines its commit from Vercel's system env (`VERCEL_GIT_COMMIT_SHA`, falling back to local `git rev-parse HEAD`). It is shown publicly:

- in the navigation rail footer (`build <sha7> · <env>`, linked to the GitHub commit; also in the mobile "More" sheet)
- on `/status` ("Deployed commit")
- at `GET /api/v1/version` (`commit`, `shortCommit`, `ref`, `environment`, `builtAt`, `deploymentId`)

The SHA is public information (the repository is public); no secret is involved.

## Development workflow and release gating

Policy: [RELEASE_POLICY.md](./RELEASE_POLICY.md). Summary: previews are automatic; production changes only through the
**Promote to production** workflow after owner approval.

- Feature branches open PRs into **`next`**. Every branch and PR gets an automatic Vercel preview.
- `next` -> `main` release PRs need explicit owner authorization.
- Required checks on every PR (any base) and on pushes to `main`/`next`: `verify` (typecheck, unit/security/integration tests,
  build, `pnpm audit --prod --audit-level high`, `pnpm audit --dev --audit-level critical`), `secrets` (gitleaks over full
  history, no tracked `.env`), `e2e-preview` (Playwright against that PR's own preview). `main` is branch-protected on those three
  (force-pushes and deletions blocked; admin enforcement, required reviews and "up to date" strictness are off because this is a
  single-owner repository). The same protection was applied to `next` on 2026-12-07 (see below).
- Preview deployments serve every branch and PR. The CoinGecko key (and every other variable) is set on Production only, so
  previews run on the keyless CoinGecko tier; a cold preview can be slower on the long-tail and RWA pages. The key was **not**
  added to Preview or to GitHub secrets without owner approval.

### Workflows

| File | Trigger | Purpose |
|---|---|---|
| `.github/workflows/ci.yml` | PRs (any base), pushes to `main` and `next` | `verify`, `e2e-preview`, `secrets` |
| `.github/workflows/promote.yml` | manual (`workflow_dispatch`, branch `main` only) | gate + candidate smoke test + `vercel promote` + post-checks |
| `.github/workflows/rollback.yml` | manual | `vercel promote <previous deployment>` + verification |
| `.github/workflows/e2e-production.yml` | Vercel `vercel.deployment.ready` repository dispatch | informational; has **never run** (Vercel repository-dispatch events are not enabled) and is superseded by `promote.yml` |

`promote.yml` in detail:

1. **`gate` job** (no secrets, read-only token): the SHA must be on `main`; `verify` and `secrets` must be `success` on that
   exact SHA; `e2e-preview` must be `success` on that SHA or on the head of the merged PR that produced it (because
   `e2e-preview` runs on PRs); Vercel's commit status for the SHA must be `success`, from which the candidate deployment id is read.
2. **`promote` job** (environment `production-promotion`: owner approval + `VERCEL_TOKEN`): confirms the candidate is
   READY, `target=production` and serves exactly the SHA; records the current production deployment as the rollback point;
   runs the full Playwright suite against the candidate's own URL; then (unless `dry_run`) `vercel promote`; then verifies
   production serves the SHA, `broadcastEnabled=false`, `qaMode=false`, `appEnv=production`, and that `/api/v1/qa/submit` is 404.
3. Always run with `dry_run=true` first.

Verified read-only on 2026-12-05 against commit `4695b36`: `verify`=success, `secrets`=success, `e2e-preview`=skipped on the
push and `success` on merged PR #10's head `b5746ee`, Vercel status `success` -> `dpl_9w58BwemUTNSkCgJm6wqdYR1ksV9`. The
gate's `gh api` queries were run by hand against that commit and returned those values, and both workflows pass `actionlint`.
The workflows themselves have **not** been run. Settings 1-4 below were applied on 2026-12-07; a `dry_run=true` dispatch
was attempted the same day and could not start because `promote.yml` is not on `main` yet (details in that section).

## Settings (applied 2026-12-07)

Owner authorized items 1-4. They were applied and then re-verified read-only on 2026-12-07, ~14:34-14:36 IST (Asia/Calcutta).
Item 5 (preview environment variables) was not requested and was not applied. No secret values were printed or committed.

### Before and after

| Setting | Before (2026-12-05, still true at 2026-12-07 ~14:33 IST) | After (verified 2026-12-07 ~14:35 IST, Asia/Calcutta) |
|---|---|---|
| GitHub environment `production-promotion` | none (`total_count: 0`) | exists; required reviewer `rishu4436`; `prevent_self_review: false`; custom branch policy allows `main` only |
| `VERCEL_TOKEN` | not set (no environments; no repository secrets) | environment secret on `production-promotion` only (name confirmed; value never printed). Not a repository secret. |
| Vercel `autoAssignCustomDomains` | `true` | `false` |
| Branch protection on `next` | unprotected | required checks `verify`, `secrets`, `e2e-preview` (`strict: false`); force-pushes and deletions blocked; admin enforcement and required reviews off |
| Branch protection on `main` | required checks `verify`, `secrets`, `e2e-preview` | unchanged |
| Preview env vars (item 5) | not set | not set |

Until `promote.yml` lands on `main`, the promote and rollback workflows cannot be dispatched. With auto-assign off, a merge to `main` still creates a production *build*, but `axior-app.vercel.app` keeps serving the current deployment until someone promotes.

Commands that were run (record only; already executed):

**1. GitHub environment `production-promotion`** with the owner as required reviewer, limited to `main` (the approval click
is the release authorization):

```bash
OWNER_ID=$(gh api user --jq .id)   # run as rishu4436
gh api -X PUT repos/rishu4436/axior/environments/production-promotion --input - <<JSON
{"prevent_self_review": false,
 "reviewers": [{"type": "User", "id": $OWNER_ID}],
 "deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}
JSON
gh api -X POST repos/rishu4436/axior/environments/production-promotion/deployment-branch-policies -f name=main -f type=branch
```

Create it before the first run: otherwise GitHub silently creates an *unprotected* environment of that name.
`prevent_self_review: false` is required because the owner is the only collaborator. Dashboard: Settings -> Environments -> New environment.

**2. `VERCEL_TOKEN` as an environment secret** (not a repository secret, so only the approved job can read it). Create a token
at https://vercel.com/account/tokens (scope `rishu4436s-projects`, expiry 90 days), then:

```bash
gh secret set VERCEL_TOKEN --env production-promotion --repo rishu4436/axior   # paste the token at the prompt; never in chat or on a command line
```

**3. Stop Vercel from auto-assigning the production domain** so a `main` build is not live until promoted:

```bash
vercel api /v9/projects/prj_40JKHgKq79jRjNI4MubATaICAnlF -X PATCH -F autoAssignCustomDomains=false --scope rishu4436s-projects
# verify
vercel api /v9/projects/prj_40JKHgKq79jRjNI4MubATaICAnlF --scope rishu4436s-projects | jq .autoAssignCustomDomains   # expect false
```

Dashboard: Project `axior` -> Settings -> Environments -> Production -> "Auto-assign Custom Production Domains" off.
Revert with the same command and `true`. Effect: merges to `main` still build, but `axior-app.vercel.app` keeps serving the
previous deployment until `promote.yml` (or `vercel promote`) runs. ### Promote dry-run attempt (2026-12-07 ~14:35 IST, Asia/Calcutta)

Attempted:

```bash
gh workflow run "Promote to production" --repo rishu4436/axior --ref main \
  -f sha=00e323658387d2d6bf43988d2ebb379b13d7633b \
  -f dry_run=true \
  -f reason="Dry-run verification of promote gate after applying production-promotion settings (no real promotion)"
```

GitHub returned `could not find any workflows named Promote to production`. `.github/workflows/promote.yml` and
`rollback.yml` are on `next` (merged in PR #12) and are **not** on `main` (`main` still has only `ci.yml` and
`e2e-production.yml`). The workflow is written to run only from `refs/heads/main`, so it cannot start until a release PR
puts those files on `main`. No job ran. Production was re-checked afterwards and is unchanged: deployment
`dpl_GsTQizpY1qiFmpK76AWXLNjCvj6k` at commit `00e323658387d2d6bf43988d2ebb379b13d7633b`, `appEnv=production`,
`broadcastEnabled=false`, `/api/v1/qa/submit` returns 404. No real promotion was attempted.

**4. (Recommended) Branch protection on `next`**, same checks as `main`, no force-push:

```bash
gh api -X PUT repos/rishu4436/axior/branches/next/protection --input - <<'JSON'
{"required_status_checks": {"strict": false, "checks": [{"context": "verify"}, {"context": "secrets"}, {"context": "e2e-preview"}]},
 "enforce_admins": false, "required_pull_request_reviews": null, "restrictions": null,
 "allow_force_pushes": false, "allow_deletions": false}
JSON
```

**5. (Optional, owner decision) Preview environment variables.** Adding `COINGECKO_API_KEY` / `PYTH_HERMES_API_KEY` to the Preview
scope would speed previews and `e2e-preview` but exposes those secrets to every preview build of every branch. Not recommended
before the owner decides.

Not changed and not needed: Deployment Checks (the promote workflow replaces them), branch protection on `main`, any env var.

## Manual deploy (fallback only)

```bash
# from the repo root, linked project axior
vercel deploy --prod --scope rishu4436s-projects
```

Do not put secrets in `NEXT_PUBLIC_*` variables. Do not enable broadcast flags. Do not create another production project.
