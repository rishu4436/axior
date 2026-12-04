import { describe, expect, it, vi } from "vitest";
import { CoinGeckoClient, CoinGeckoError, type FetchLike } from "./client";
import { normalizeDerivative, assessPool } from "./normalize";

const cfg = { plan: "keyless" as const, baseUrl: "https://api.coingecko.com/api/v3", ratePerMinute: 3 };

function res(status: number, body: unknown, headers: Record<string, string> = {}) {
  return { status, ok: status >= 200 && status < 300, headers: { get: (k: string) => headers[k.toLowerCase()] ?? null }, json: async () => body, text: async () => JSON.stringify(body) };
}

function make(fetchImpl: FetchLike, now = { t: 1_000_000 }) {
  return new CoinGeckoClient(cfg, { fetch: fetchImpl, now: () => now.t, sleep: async (ms) => { now.t += ms; } });
}

describe("CoinGeckoClient", () => {
  it("caches responses within TTL and reports HIT", async () => {
    const f = vi.fn(async () => res(200, { ok: 1 }));
    const c = make(f);
    const a = await c.get("/ping", {}, 1000);
    const b = await c.get("/ping", {}, 1000);
    expect(a.cacheStatus).toBe("MISS");
    expect(b.cacheStatus).toBe("HIT");
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("de-duplicates concurrent identical requests", async () => {
    const f = vi.fn(async () => res(200, [1]));
    const c = make(f);
    await Promise.all([c.get("/x", { a: 1 }), c.get("/x", { a: 1 }), c.get("/x", { a: 1 })]);
    expect(f).toHaveBeenCalledTimes(1);
    expect(c.usage().inflightDeduped).toBe(2);
  });
  it("sorts params into a stable key and never sends the key for keyless", async () => {
    const urls: string[] = [];
    const hdrs: Record<string, string>[] = [];
    const c = make(async (u, init) => { urls.push(u); hdrs.push(init?.headers ?? {}); return res(200, {}); });
    await c.get("/coins/markets", { b: 2, a: 1, empty: undefined });
    expect(urls[0]).toBe("https://api.coingecko.com/api/v3/coins/markets?a=1&b=2");
    expect(Object.keys(hdrs[0]!)).toEqual(["accept"]);
  });
  it("attaches demo header server-side when configured", async () => {
    let seen: Record<string, string> = {};
    const c = new CoinGeckoClient({ ...cfg, plan: "demo", apiKey: "CG-secret", authHeader: "x-cg-demo-api-key" }, { fetch: async (_u, i) => { seen = i?.headers ?? {}; return res(200, {}); } });
    await c.get("/ping");
    expect(seen["x-cg-demo-api-key"]).toBe("CG-secret");
  });
  it("retries 429 honoring retry-after, then succeeds", async () => {
    let n = 0;
    const c = make(async () => (n++ === 0 ? res(429, {}, { "retry-after": "1" }) : res(200, { ok: true })));
    const r = await c.get("/ping");
    expect(r.data).toEqual({ ok: true });
    expect(c.usage().rateLimited).toBe(1);
  });
  it("marks keyless-restricted endpoints and stops calling them", async () => {
    const f = vi.fn(async () => res(401, { status: { error_code: 401, error_message: "Requests without API key are not allowed" } }));
    const c = make(f);
    await expect(c.get("/onchain/pools/megafilter")).rejects.toMatchObject({ code: "PLAN_RESTRICTED" });
    await expect(c.get("/onchain/pools/megafilter")).rejects.toBeInstanceOf(CoinGeckoError);
    expect(f).toHaveBeenCalledTimes(2); // one retry, then restricted (no further upstream calls)
    expect(c.isRestricted("/onchain/pools/megafilter")).toBe(true);
  });
  it("recovers from a single transient 401 without marking the endpoint restricted", async () => {
    let n = 0;
    const c = make(async () => (n++ === 0 ? res(401, { status: { error_code: 401 } }) : res(200, { data: [] })));
    const r = await c.get("/onchain/networks/solana/trending_pools");
    expect(r.data).toEqual({ data: [] });
    expect(c.isRestricted("/onchain/networks/solana/trending_pools")).toBe(false);
  });
  it("serves STALE data on upstream outage instead of failing", async () => {
    const now = { t: 0 };
    let up = true;
    const c = make(async () => (up ? res(200, { v: 1 }) : res(503, {})), now);
    await c.get("/ping", {}, 10);
    now.t += 100;
    up = false;
    const r = await c.get("/ping", {}, 10);
    expect(r.cacheStatus).toBe("STALE");
    expect(r.data).toEqual({ v: 1 });
  });
  it("throws on outage with no cached data", async () => {
    const c = make(async () => res(503, {}));
    await expect(c.get("/ping")).rejects.toMatchObject({ code: "UPSTREAM" });
  });
  it("enforces the local per-minute budget", async () => {
    const now = { t: 0 };
    const c = make(async () => res(200, {}), now);
    for (let i = 0; i < 3; i++) await c.get(`/p${i}`);
    expect(c.usage().windowCount).toBe(3);
    // a long wait is refused rather than holding the HTTP request hostage
    await expect(c.get("/p4")).rejects.toMatchObject({ code: "LOCAL_BUDGET" });
    // a short wait is absorbed (fake sleep advances the clock)
    now.t = 50_000;
    await c.get("/p5");
    expect(now.t).toBeGreaterThanOrEqual(60_000);
  });
  it("network errors retry then surface", async () => {
    const c = make(async () => { throw new Error("ECONNRESET"); });
    await expect(c.get("/ping")).rejects.toMatchObject({ code: "NETWORK" });
  });
});

describe("normalizers", () => {
  it("converts CoinGecko percent funding to a fraction and never zero-fills", () => {
    const base = { market: "Binance (Futures)", symbol: "SOLUSDT", index_id: "SOL", coin_id: "solana", rwa_id: null, exchange_id: "binance_futures", price: "66.63", price_percentage_change_24h: 0, contract_type: "perpetual", index: 66.8, basis: 0.17, spread: 0.01, open_interest: 1, volume_24h: 1, last_traded_at: 1796370959, expired_at: null };
    const n = normalizeDerivative({ ...base, funding_rate: 0.01 });
    expect(n.periodicRate).toBeCloseTo(0.0001, 12);
    expect(n.direction).toBe("LONGS_PAY_SHORTS");
    expect(n.intervalHours).toBeNull();
    const m = normalizeDerivative({ ...base, funding_rate: null });
    expect(m.periodicRate).toBeNull();
    expect(m.direction).toBeNull();
  });
  it("assessPool flags thin, young, one-sided pools and never claims safety", () => {
    const now = Date.parse("2026-12-04T00:00:00Z");
    const p = assessPool({
      id: "solana_x", type: "pool",
      attributes: { name: "X / SOL", address: "x", base_token_price_usd: "0.1", quote_token_price_usd: "66", fdv_usd: "1000", market_cap_usd: null, reserve_in_usd: "5000", pool_created_at: "2026-12-03T20:00:00Z", price_change_percentage: { h24: "300" }, transactions: { h24: { buys: 500, sells: 3 } }, volume_usd: { h24: "900000" } },
      relationships: { base_token: { data: { id: "solana_B" } }, quote_token: { data: { id: "solana_Q" } }, dex: { data: { id: "pump" } } },
    }, now);
    expect(p.flags).toEqual(expect.arrayContaining(["Very low liquidity (<$10k)", "Pool younger than 24h", "Extreme 24h price move (>50%)", "Almost no sells (possible honeypot pattern)", "Security data not verified"]));
    expect(p.qualityScore).toBe(0);
    expect(p.baseTokenAddress).toBe("B");
  });
});
