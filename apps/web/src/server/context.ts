import "server-only";
import { loadServerEnv, publicFlags, resolveCoinGecko, type ServerEnv } from "@axior/config";
import { CoinGeckoClient, createEndpoints, type CgEndpoints } from "@axior/coingecko";
import { PUBLIC_MAINNET_RPC } from "@axior/solana";

interface Ctx {
  env: ServerEnv;
  cg: CgEndpoints;
  rpcUrl: string;
  rpcIsPublic: boolean;
  flags: ReturnType<typeof publicFlags>;
}

const g = globalThis as unknown as { __axiorCtx?: Ctx };

/** Process-wide singletons: one CoinGecko cache/limiter shared by every browser session. */
export function ctx(): Ctx {
  if (!g.__axiorCtx) {
    const env = loadServerEnv();
    const cg = createEndpoints(new CoinGeckoClient(resolveCoinGecko(env)));
    g.__axiorCtx = { env, cg, rpcUrl: env.SOLANA_MAINNET_RPC_URL ?? PUBLIC_MAINNET_RPC, rpcIsPublic: !env.SOLANA_MAINNET_RPC_URL, flags: publicFlags(env) };
  }
  return g.__axiorCtx;
}
