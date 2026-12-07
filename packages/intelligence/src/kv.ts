/**
 * Pluggable shared key-value store for cache, global rate limit and usage accounting.
 * Serverless instances do not share memory, so production needs Redis (Upstash REST) or Postgres.
 * MemoryKv is the explicit, labelled fallback (per-instance only).
 */
export interface KvStore {
  readonly kind: "memory" | "upstash" | "postgres";
  /** True only when state is shared across instances. */
  readonly distributed: boolean;
  get<T = unknown>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlSec?: number): Promise<void>;
  incrBy(key: string, by: number, ttlSec?: number): Promise<number>;
  /** Hash-like counters: increments field under key. */
  hincrBy(key: string, field: string, by: number, ttlSec?: number): Promise<number>;
  hgetall(key: string): Promise<Record<string, number>>;
}

export class MemoryKv implements KvStore {
  readonly kind = "memory" as const;
  readonly distributed = false;
  private m = new Map<string, { v: unknown; exp: number | null }>();
  constructor(private now: () => number = Date.now) {}
  private live(key: string) {
    const e = this.m.get(key);
    if (!e) return undefined;
    if (e.exp !== null && e.exp <= this.now()) { this.m.delete(key); return undefined; }
    return e;
  }
  async get<T>(key: string) { return (this.live(key)?.v as T) ?? null; }
  async set(key: string, value: unknown, ttlSec?: number) { this.m.set(key, { v: value, exp: ttlSec ? this.now() + ttlSec * 1000 : null }); if (this.m.size > 20_000) this.m.delete(this.m.keys().next().value!); }
  async incrBy(key: string, by: number, ttlSec?: number) {
    const e = this.live(key);
    const v = (typeof e?.v === "number" ? e.v : 0) + by;
    this.m.set(key, { v, exp: e?.exp ?? (ttlSec ? this.now() + ttlSec * 1000 : null) });
    return v;
  }
  async hincrBy(key: string, field: string, by: number, ttlSec?: number) {
    const e = this.live(key);
    const h = { ...((e?.v as Record<string, number>) ?? {}) };
    h[field] = (h[field] ?? 0) + by;
    this.m.set(key, { v: h, exp: e?.exp ?? (ttlSec ? this.now() + ttlSec * 1000 : null) });
    return h[field]!;
  }
  async hgetall(key: string) { return { ...((this.live(key)?.v as Record<string, number>) ?? {}) }; }
}

/** Upstash Redis over its REST API (no SDK). Configured via KV_REST_API_URL/KV_REST_API_TOKEN or UPSTASH_REDIS_REST_URL/_TOKEN. */
export class UpstashKv implements KvStore {
  readonly kind = "upstash" as const;
  readonly distributed = true;
  constructor(private url: string, private token: string, private fetchImpl: typeof fetch = fetch) {}
  private async cmd<T>(...args: (string | number)[]): Promise<T> {
    const r = await this.fetchImpl(this.url, { method: "POST", headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" }, body: JSON.stringify(args) });
    if (!r.ok) throw new Error(`KV ${args[0]} failed: HTTP ${r.status}`);
    return ((await r.json()) as { result: T }).result;
  }
  async get<T>(key: string) { const v = await this.cmd<string | null>("GET", key); return v == null ? null : (JSON.parse(v) as T); }
  async set(key: string, value: unknown, ttlSec?: number) { await (ttlSec ? this.cmd("SET", key, JSON.stringify(value), "EX", Math.max(1, Math.ceil(ttlSec))) : this.cmd("SET", key, JSON.stringify(value))); }
  async incrBy(key: string, by: number, ttlSec?: number) { const v = await this.cmd<number>("INCRBYFLOAT", key, by); if (ttlSec) await this.cmd("EXPIRE", key, Math.ceil(ttlSec), "NX"); return Number(v); }
  async hincrBy(key: string, field: string, by: number, ttlSec?: number) { const v = await this.cmd<string>("HINCRBYFLOAT", key, field, by); if (ttlSec) await this.cmd("EXPIRE", key, Math.ceil(ttlSec), "NX"); return Number(v); }
  async hgetall(key: string) {
    const arr = await this.cmd<string[]>("HGETALL", key);
    const out: Record<string, number> = {};
    for (let i = 0; i + 1 < (arr ?? []).length; i += 2) out[arr[i]!] = Number(arr[i + 1]);
    return out;
  }
}

/** Minimal SQL executor so the same code runs on postgres.js in production and PGlite in tests. */
export interface SqlExecutor { query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<R[]> }

export const INTEL_DDL = [
  `CREATE TABLE IF NOT EXISTS intel_kv (k TEXT PRIMARY KEY, v JSONB NOT NULL, expires_at TIMESTAMPTZ)`,
  `CREATE TABLE IF NOT EXISTS intel_observations (
     id BIGSERIAL PRIMARY KEY,
     series TEXT NOT NULL,
     venue TEXT NOT NULL,
     subject TEXT NOT NULL,
     observed_at TIMESTAMPTZ NOT NULL,
     value JSONB NOT NULL,
     source TEXT NOT NULL,
     collected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     UNIQUE (series, venue, subject, observed_at)
   )`,
  `CREATE INDEX IF NOT EXISTS intel_obs_lookup ON intel_observations (series, venue, subject, observed_at)`,
];

export async function migrateIntel(sql: SqlExecutor) { for (const s of INTEL_DDL) await sql.query(s); }

export class SqlKv implements KvStore {
  readonly kind = "postgres" as const;
  readonly distributed = true;
  constructor(private sql: SqlExecutor) {}
  async get<T>(key: string) {
    const r = await this.sql.query<{ v: T }>(`SELECT v FROM intel_kv WHERE k = $1 AND (expires_at IS NULL OR expires_at > now())`, [key]);
    return r[0]?.v ?? null;
  }
  async set(key: string, value: unknown, ttlSec?: number) {
    await this.sql.query(`INSERT INTO intel_kv (k, v, expires_at) VALUES ($1, $2::jsonb, CASE WHEN $3::float8 IS NULL THEN NULL ELSE now() + make_interval(secs => $3::float8) END)
      ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v, expires_at = EXCLUDED.expires_at`, [key, JSON.stringify(value), ttlSec ?? null]);
  }
  async incrBy(key: string, by: number, ttlSec?: number) {
    const r = await this.sql.query<{ v: number }>(`INSERT INTO intel_kv (k, v, expires_at) VALUES ($1, to_jsonb($2::float8), CASE WHEN $3::float8 IS NULL THEN NULL ELSE now() + make_interval(secs => $3::float8) END)
      ON CONFLICT (k) DO UPDATE SET v = CASE WHEN intel_kv.expires_at IS NOT NULL AND intel_kv.expires_at <= now() THEN to_jsonb($2::float8) ELSE to_jsonb((intel_kv.v #>> '{}')::float8 + $2::float8) END,
        expires_at = CASE WHEN intel_kv.expires_at IS NOT NULL AND intel_kv.expires_at <= now() THEN EXCLUDED.expires_at ELSE intel_kv.expires_at END
      RETURNING (v #>> '{}')::float8 AS v`, [key, by, ttlSec ?? null]);
    return Number(r[0]?.v ?? by);
  }
  async hincrBy(key: string, field: string, by: number, ttlSec?: number) { return this.incrBy(`${key}::${field}`, by, ttlSec); }
  async hgetall(key: string) {
    const r = await this.sql.query<{ k: string; v: number }>(`SELECT k, (v #>> '{}')::float8 AS v FROM intel_kv WHERE k LIKE $1 AND (expires_at IS NULL OR expires_at > now())`, [`${key.replace(/[%_]/g, "\\$&")}::%`]);
    return Object.fromEntries(r.map((x) => [x.k.slice(key.length + 2), Number(x.v)]));
  }
}
