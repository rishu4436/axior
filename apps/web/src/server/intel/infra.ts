import "server-only";
import { MemoryKv, MemoryObservationStore, SqlKv, SqlObservationStore, UpstashKv, migrateIntel, type KvStore, type ObservationStore, type SqlExecutor } from "@axior/intelligence";
import type { ServerEnv } from "@axior/config";

export interface IntelStores {
  kv: KvStore;
  obs: ObservationStore;
  /** What is configured, for /status and the capability endpoint (names only, never values). */
  info: { kv: KvStore["kind"]; kvDistributed: boolean; observations: ObservationStore["kind"]; persistent: boolean; configuredBy: string[]; missing: string[] };
}

let sqlPromise: Promise<SqlExecutor> | null = null;
async function postgresExecutor(url: string): Promise<SqlExecutor> {
  if (!sqlPromise) {
    sqlPromise = (async () => {
      const { default: postgres } = await import("postgres");
      const sql = postgres(url, { max: 3, idle_timeout: 20, prepare: false });
      const exec: SqlExecutor = { query: async (q, params = []) => (await sql.unsafe(q, params as never[])) as never };
      await migrateIntel(exec);
      return exec;
    })();
  }
  return sqlPromise;
}

/** Lazy SQL executor wrapper so construction stays synchronous. */
function lazySql(url: string): SqlExecutor {
  return { query: async (q, p) => (await postgresExecutor(url)).query(q, p) };
}

/**
 * Store selection (first match wins). Nothing is provisioned by AXIOR itself:
 *  - KV: Upstash REST (KV_REST_API_URL/TOKEN or UPSTASH_REDIS_REST_URL/TOKEN) → Postgres (DATABASE_URL/POSTGRES_URL) → per-instance memory.
 *  - Observations (collected history): Postgres → memory (not persistent; UI says so).
 */
export function buildStores(env: ServerEnv): IntelStores {
  const configuredBy: string[] = [];
  const pgUrl = env.DATABASE_URL ?? env.POSTGRES_URL;
  const kvUrl = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL;
  const kvToken = env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN;
  let kv: KvStore;
  if (kvUrl && kvToken) { kv = new UpstashKv(kvUrl, kvToken); configuredBy.push(env.KV_REST_API_URL ? "KV_REST_API_URL" : "UPSTASH_REDIS_REST_URL"); }
  else if (pgUrl) { kv = new SqlKv(lazySql(pgUrl)); configuredBy.push(env.DATABASE_URL ? "DATABASE_URL" : "POSTGRES_URL"); }
  else kv = new MemoryKv();
  const obs: ObservationStore = pgUrl ? new SqlObservationStore(lazySql(pgUrl)) : new MemoryObservationStore();
  const missing: string[] = [];
  if (!kv.distributed) missing.push("Distributed KV (Upstash Redis via Vercel Marketplace, or Postgres) for shared cache, global rate limit and credit accounting");
  if (!obs.persistent) missing.push("Postgres (DATABASE_URL) for persistent collection of funding, borrow-rate, OI, supply and liquidity history");
  return { kv, obs, info: { kv: kv.kind, kvDistributed: kv.distributed, observations: obs.kind, persistent: obs.persistent, configuredBy, missing } };
}
