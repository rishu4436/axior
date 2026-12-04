import type { CoinGeckoConfig } from "@axior/config";

/**
 * Server-side CoinGecko client.
 *  - Never import from browser code: the API key is attached here.
 *  - Shared TTL cache + in-flight de-duplication so N browsers => 1 upstream call.
 *  - Sliding-window per-minute limiter + 429 backoff with jitter.
 *  - Plan-restriction detection (401 keyless / 10005) -> feature marked unavailable.
 *  - Stale-while-error: serves the last good value flagged STALE when upstream fails.
 */

export type CacheStatus = "HIT" | "MISS" | "STALE";

export interface CgEnvelope<T> {
  data: T;
  source: "coingecko";
  endpoint: string;
  /** Unix ms when CoinGecko returned this payload. */
  fetchedAt: number;
  cacheStatus: CacheStatus;
  plan: CoinGeckoConfig["plan"];
}

export class CoinGeckoError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: "PLAN_RESTRICTED" | "RATE_LIMITED" | "UPSTREAM" | "BAD_REQUEST" | "NETWORK" | "LOCAL_BUDGET",
    readonly endpoint: string,
  ) {
    super(message);
  }
}

interface CacheEntry {
  data: unknown;
  fetchedAt: number;
  expiresAt: number;
}

export interface UsageStats {
  upstreamRequests: number;
  upstreamSuccess: number;
  upstreamErrors: number;
  rateLimited: number;
  cacheHits: number;
  staleServed: number;
  inflightDeduped: number;
  restrictedEndpoints: string[];
  windowCount: number;
  ratePerMinute: number;
  monthlyCreditBudget?: number;
  startedAt: number;
}

export type FetchLike = (input: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

export interface ClientOptions {
  fetch?: FetchLike;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
  timeoutMs?: number;
  /** Max cache entries before oldest-first eviction. */
  maxEntries?: number;
}

/**
 * How long an endpoint stays marked unavailable after repeated 401/403.
 * Observed 2026-12-04: keyless onchain endpoints occasionally return a transient
 * 401 under load, so AXIOR retries once and only restricts for a short window.
 */
const RESTRICTION_TTL_MS = 5 * 60_000;

export class CoinGeckoClient {
  private cache = new Map<string, CacheEntry>();
  private inflight = new Map<string, Promise<CgEnvelope<unknown>>>();
  private window: number[] = [];
  private restricted = new Map<string, number>();
  private stats: UsageStats;
  private fetchImpl: FetchLike;
  private now: () => number;
  private sleep: (ms: number) => Promise<void>;
  private maxRetries: number;
  private timeoutMs: number;
  private maxEntries: number;

  constructor(readonly config: CoinGeckoConfig, opts: ClientOptions = {}) {
    this.fetchImpl = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxRetries = opts.maxRetries ?? 2;
    this.timeoutMs = opts.timeoutMs ?? 12_000;
    this.maxEntries = opts.maxEntries ?? 2_000;
    this.stats = {
      upstreamRequests: 0, upstreamSuccess: 0, upstreamErrors: 0, rateLimited: 0, cacheHits: 0, staleServed: 0, inflightDeduped: 0,
      restrictedEndpoints: [], windowCount: 0, ratePerMinute: config.ratePerMinute, monthlyCreditBudget: config.monthlyCreditBudget, startedAt: this.now(),
    };
  }

  usage(): UsageStats {
    this.pruneWindow();
    const t = this.now();
    return {
      ...this.stats,
      windowCount: this.window.length,
      restrictedEndpoints: [...this.restricted.entries()].filter(([, until]) => until > t).map(([k]) => k),
    };
  }

  /** Whether an endpoint family is known to be unavailable on the current plan. */
  isRestricted(endpointKey: string): boolean {
    const until = this.restricted.get(endpointKey);
    return until !== undefined && until > this.now();
  }

  /**
   * GET an endpoint. `path` like "/coins/markets"; params are sorted into the cache key.
   * `endpointKey` groups paths for restriction tracking (defaults to path).
   */
  async get<T = unknown>(path: string, params: Record<string, string | number | boolean | undefined> = {}, ttlMs = 60_000, endpointKey = path): Promise<CgEnvelope<T>> {
    const qs = Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== "")
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join("&");
    const key = qs ? `${path}?${qs}` : path;
    const t = this.now();
    const hit = this.cache.get(key);
    if (hit && hit.expiresAt > t) {
      this.stats.cacheHits++;
      return { data: hit.data as T, source: "coingecko", endpoint: path, fetchedAt: hit.fetchedAt, cacheStatus: "HIT", plan: this.config.plan };
    }
    if (this.isRestricted(endpointKey)) {
      throw new CoinGeckoError(`CoinGecko endpoint ${endpointKey} is not available on the ${this.config.plan} plan`, 401, "PLAN_RESTRICTED", path);
    }
    const existing = this.inflight.get(key);
    if (existing) {
      this.stats.inflightDeduped++;
      return existing as Promise<CgEnvelope<T>>;
    }
    const p = this.fetchWithPolicy<T>(key, path, ttlMs, endpointKey).finally(() => this.inflight.delete(key));
    this.inflight.set(key, p as Promise<CgEnvelope<unknown>>);
    return p;
  }

  private pruneWindow() {
    const cutoff = this.now() - 60_000;
    while (this.window.length && this.window[0]! <= cutoff) this.window.shift();
  }

  private async acquireSlot() {
    for (let i = 0; i < 50; i++) {
      this.pruneWindow();
      if (this.window.length < this.config.ratePerMinute) {
        this.window.push(this.now());
        return;
      }
      const wait = this.window[0]! + 60_000 - this.now() + 5;
      if (wait > 15_000) break; // don't hold HTTP requests hostage; caller gets stale/err
      await this.sleep(Math.max(wait, 5));
    }
    throw new CoinGeckoError("Local CoinGecko per-minute budget exhausted", 429, "LOCAL_BUDGET", "");
  }

  private serveStale<T>(key: string, path: string, err: unknown): CgEnvelope<T> {
    const stale = this.cache.get(key);
    if (stale) {
      this.stats.staleServed++;
      return { data: stale.data as T, source: "coingecko", endpoint: path, fetchedAt: stale.fetchedAt, cacheStatus: "STALE", plan: this.config.plan };
    }
    throw err;
  }

  private async fetchWithPolicy<T>(key: string, path: string, ttlMs: number, endpointKey: string): Promise<CgEnvelope<T>> {
    const url = `${this.config.baseUrl}${key}`;
    const headers: Record<string, string> = { accept: "application/json" };
    if (this.config.authHeader && this.config.apiKey) headers[this.config.authHeader] = this.config.apiKey;

    let attempt = 0;
    let authRetried = false;
    for (;;) {
      try {
        await this.acquireSlot();
      } catch (e) {
        return this.serveStale<T>(key, path, e);
      }
      this.stats.upstreamRequests++;
      let res: Awaited<ReturnType<FetchLike>>;
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
        try {
          res = await this.fetchImpl(url, { headers, signal: ctrl.signal });
        } finally {
          clearTimeout(timer);
        }
      } catch (e) {
        this.stats.upstreamErrors++;
        if (attempt < this.maxRetries) {
          await this.sleep(backoff(attempt++));
          continue;
        }
        return this.serveStale<T>(key, path, new CoinGeckoError(`Network error calling CoinGecko: ${(e as Error).message}`, 0, "NETWORK", path));
      }

      if (res.ok) {
        const data = (await res.json()) as T;
        const fetchedAt = this.now();
        this.stats.upstreamSuccess++;
        this.cache.set(key, { data, fetchedAt, expiresAt: fetchedAt + ttlMs });
        if (this.cache.size > this.maxEntries) {
          const oldest = this.cache.keys().next().value;
          if (oldest !== undefined) this.cache.delete(oldest);
        }
        return { data, source: "coingecko", endpoint: path, fetchedAt, cacheStatus: "MISS", plan: this.config.plan };
      }

      this.stats.upstreamErrors++;
      const bodyText = await res.text().catch(() => "");
      if (res.status === 429) {
        this.stats.rateLimited++;
        if (attempt < this.maxRetries) {
          const ra = Number(res.headers.get("retry-after"));
          await this.sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 10_000) : backoff(attempt));
          attempt++;
          continue;
        }
        return this.serveStale<T>(key, path, new CoinGeckoError("CoinGecko rate limit exceeded", 429, "RATE_LIMITED", path));
      }
      if (res.status === 401 || res.status === 403 || /"error_code":\s*10005|10005/.test(bodyText)) {
        // Keyless 401 ("Requests without API key are not allowed") or plan restriction.
        // Retry once first: some keyless 401s are transient.
        if (!authRetried && attempt < this.maxRetries) {
          authRetried = true;
          attempt++;
          await this.sleep(1500);
          continue;
        }
        this.restricted.set(endpointKey, this.now() + RESTRICTION_TTL_MS);
        return this.serveStale<T>(key, path, new CoinGeckoError(`CoinGecko endpoint ${endpointKey} is not available on the ${this.config.plan} plan`, res.status, "PLAN_RESTRICTED", path));
      }
      if (res.status >= 500 && attempt < this.maxRetries) {
        await this.sleep(backoff(attempt++));
        continue;
      }
      const err = new CoinGeckoError(`CoinGecko ${res.status}: ${bodyText.slice(0, 200)}`, res.status, res.status >= 500 ? "UPSTREAM" : "BAD_REQUEST", path);
      return res.status >= 500 ? this.serveStale<T>(key, path, err) : Promise.reject(err);
    }
  }
}

/** Exponential backoff with full jitter: random in [0, 500·2^attempt] ms, min 250ms. */
export function backoff(attempt: number): number {
  const cap = 500 * 2 ** attempt;
  return Math.max(250, Math.floor(Math.random() * cap));
}
