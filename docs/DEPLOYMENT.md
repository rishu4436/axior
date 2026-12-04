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

## Rollback point (recorded at the start of Milestone 2)

| Field | Value |
|---|---|
| Deployment | `axior-cczmiawb9-rishu4436s-projects.vercel.app` (`dpl_49FJ7Z3aqtPURpesUyR3quNiz9zf`) |
| Commit | `57be7b35bfdcd7fdd5cfa6532845cdd5479c99f1` (`chore: verify GitHub to Vercel auto-deploy`) |
| Created | 2026-12-04 15:17 IST (Asia/Calcutta) |
| State | Ready, Production, served at https://axior-app.vercel.app when recorded |

Restore it instantly (no rebuild) with either command, from the linked repo root:

```bash
# Roll production back to the recorded deployment
vercel rollback axior-cczmiawb9-rishu4436s-projects.vercel.app --scope rishu4436s-projects

# Or promote it explicitly (same effect; also used to re-promote a newer deployment after a rollback)
vercel promote axior-cczmiawb9-rishu4436s-projects.vercel.app --scope rishu4436s-projects

# Check what production serves now
vercel inspect https://axior-app.vercel.app --scope rishu4436s-projects
curl -s https://axior-app.vercel.app/api/v1/version
```

Note: after a `vercel rollback`, Vercel stops auto-assigning new production deployments to the domain until one is promoted again (`vercel promote <url>`).

## Build-version indicator

Every build inlines its commit from Vercel's system env (`VERCEL_GIT_COMMIT_SHA`, falling back to local `git rev-parse HEAD`). It is shown publicly:

- in the navigation rail footer (`build <sha7> · <env>`, linked to the GitHub commit; also in the mobile "More" sheet)
- on `/status` ("Deployed commit")
- at `GET /api/v1/version` (`commit`, `shortCommit`, `ref`, `environment`, `builtAt`, `deploymentId`)

The SHA is public information (the repository is public); no secret is involved.

## Development workflow

- GitHub `rishu4436/axior` is linked to the Vercel project. A push to `main` deploys **production**; any other branch gets a **preview** deployment.
- Work happens on feature branches (`m2/*`) and reaches `main` through pull requests.
- See "Merge gating" below for the checks required before code reaches `main`.

## Manual deploy (fallback only)

```bash
# from the repo root, linked project axior
vercel deploy --prod --scope rishu4436s-projects
```

Do not put secrets in `NEXT_PUBLIC_*` variables. Do not enable broadcast flags. Do not create another production project.
