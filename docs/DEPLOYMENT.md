# Deployment

Not deployed yet, by owner instruction.

## Local

```bash
pnpm install
cp .env.example .env.local   # optional: everything works keyless
pnpm build && pnpm start      # http://localhost:3100
pnpm test && pnpm test:browser
```

## Target (planned): Vercel

- Root `apps/web`, framework Next.js, install `pnpm install`, build `pnpm build`.
- Server env (never `NEXT_PUBLIC_`): `COINGECKO_API_KEY`, `COINGECKO_API_PLAN`, `JUPITER_API_KEY`, `SOLANA_MAINNET_RPC_URL`, `DATABASE_URL` (later). Keep `MAINNET_BROADCAST_ENABLED=false`.
- Set `NEXT_PUBLIC_APP_URL` for OG metadata.
- The CoinGecko cache is per server instance; add a shared cache (for example Vercel Runtime Cache or Redis) before high traffic.
