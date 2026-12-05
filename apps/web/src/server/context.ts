import "server-only";
import { loadServerEnv, publicFlags, resolveCoinGecko, type ServerEnv } from "@axior/config";
import { CoinGeckoClient, createEndpoints, createIntelEndpoints, type CgEndpoints, type CgIntelEndpoints } from "@axior/coingecko";
import { CreditLedger } from "@axior/intelligence";
import { PUBLIC_MAINNET_RPC } from "@axior/solana/read";
import { buildStores, type IntelStores } from "./intel/infra";

interface Ctx {
  env: ServerEnv;
  cg: CgEndpoints;
  /** Schema-validated intelligence wrappers on the same shared client (one cache, one limiter, one ledger). */
  cgi: CgIntelEndpoints;
  ledger: CreditLedger;
  stores: IntelStores;
  rpcUrl: string;
  rpcIsPublic: boolean;
  flags: ReturnType<typeof publicFlags>;
}

const g = globalThis as unknown as { __axiorCtx?: Ctx };

/** Process-wide singletons: one CoinGecko cache/limiter shared by every browser session (and across instances when a distributed store is configured). */
export function ctx(): Ctx {
  if (!g.__axiorCtx) {
    const env = loadServerEnv();
    const stores = buildStores(env);
    const ledger = new CreditLedger(stores.kv);
    const distributed = stores.kv.distributed;
    const client = new CoinGeckoClient(resolveCoinGecko(env), {
      shared: {
        ...(distributed ? {
          getCache: (k: string) => stores.kv.get(`cg:c:${k}`),
          setCache: (k: string, e: { data: unknown; fetchedAt: number; expiresAt: number }, ttl: number) => stores.kv.set(`cg:c:${k}`, e, Math.ceil(ttl / 1000)),
          acquire: (limit: number) => ledger.acquire(limit),
        } : {}),
        gate: async (_endpointKey, priority) => { const d = await ledger.decide(priority); return { allow: d.allowed, reason: d.reason }; },
        record: (e) => ledger.record(e),
      },
    });
    g.__axiorCtx = { env, cg: createEndpoints(client), cgi: createIntelEndpoints(client), ledger, stores, rpcUrl: env.SOLANA_MAINNET_RPC_URL ?? PUBLIC_MAINNET_RPC, rpcIsPublic: !env.SOLANA_MAINNET_RPC_URL, flags: publicFlags(env) };
  }
  return g.__axiorCtx;
}
