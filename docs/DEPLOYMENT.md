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

## Redeploying

```bash
# from the repo root, linked project axior
vercel deploy --prod --scope rishu4436s-projects
vercel alias set <new-deployment-host> axior-app.vercel.app --scope rishu4436s-projects
```

Do not put secrets in `NEXT_PUBLIC_*` variables. Do not enable broadcast flags.
