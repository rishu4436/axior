import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import * as S from "@axior/coingecko";
import { CoinGeckoClient, CoinGeckoError } from "@axior/coingecko";
import { availabilityFromError, finding, stableHash } from "./envelope";
import { MemoryKv, SqlKv, migrateIntel, type SqlExecutor } from "./kv";
import { CreditLedger, DEFAULT_BUDGET } from "./credits";
import { MemoryObservationStore, SqlObservationStore } from "./timeseries";
import { detectCapabilities } from "./capabilities";
import { fixture } from "./fixtures";

const SCHEMAS: Record<string, unknown> = {
  "coin-solana": S.CoinFullSchema, "coin-nvidia-xstock": S.CoinFullSchema, "coin-usd-coin": S.CoinFullSchema, "supply-solana": S.SupplyBreakdownSchema,
  "tickers-bonk": S.TickersSchema, "megafilter-coins": S.CoinsMegafilterSchema, "gainers-losers": S.GainersLosersSchema, "ohlc-range-solana-daily": S.OhlcRowsSchema,
  global: S.GlobalSchema, "fear-greed-90": S.FearGreedSchema, "news-solana": S.NewsSchema, "insights-solana": S.InsightsSchema, "insights-nvidia-xstock": S.InsightsSchema,
  "token-info-bonk": S.TokenInfoSchema, "token-info-nvdax": S.TokenInfoSchema, "token-info-usdc": S.TokenInfoSchema,
  "token-pools-bonk": S.PoolListSchema, "token-pools-nvdax": S.PoolListSchema, "token-pools-usdc": S.PoolListSchema,
  "token-trades-bonk": S.TradesSchema, "token-trades-nvdax": S.TradesSchema, "top-traders-wif": S.TopTradersSchema, "top-traders-nvdax": S.TopTradersSchema,
  "top-holders-bonk": S.TopHoldersSchema, "top-holders-nvdax": S.TopHoldersSchema, "holders-chart-bonk": S.HoldersChartSchema, "holders-chart-nvdax": S.HoldersChartSchema,
  "token-ohlcv-bonk-day": S.OhlcvSchema, "trending-search-pools": S.PoolListSchema, "onchain-categories": S.CategoriesSchema, "megafilter-pools": S.PoolListSchema,
  "underlyings-coins": S.UnderlyingsSchema, "underlyings-rwa": S.UnderlyingsSchema, "rwa-tickers-nvidia": S.RwaTickersSchema, "rwa-chart-nvidia": S.RwaChartSchema,
  "rwa-issuer-xstocks": S.RwaIssuerSchema, "wallet-balances": S.WalletBalancesSchema, "wallet-pnl": S.WalletPnlSchema, "wallet-trades": S.TradesSchema,
  "wallet-transfers": S.WalletTransfersSchema, "liquidity-events-meteora": S.LiquidityEventsSchema,
};

describe("schemas accept the sanitized live fixtures (captured 2026-12-05)", () => {
  for (const [name, schema] of Object.entries(SCHEMAS)) {
    it(name, () => {
      const f = fixture(name);
      expect(f.error).toBeUndefined();
      const r = (schema as { safeParse(v: unknown): { success: boolean; error?: unknown } }).safeParse(f.data);
      expect(r.success, JSON.stringify(r.error ?? "")).toBe(true);
    });
  }
  it("schema mismatch is reported, not coerced", () => {
    expect(() => S.validate({ data: { fear_and_greed: [["x"]] }, source: "coingecko", endpoint: "/global/fear_and_greed_chart", fetchedAt: 0, cacheStatus: "MISS", plan: "pro" }, S.FearGreedSchema, "fg")).toThrowError(/expected schema/);
  });
  it("recorded coverage failures are the documented ones", () => {
    expect(fixture("top-traders-bonk").error?.code).toBe("NOT_FOUND");
    expect(fixture("liquidity-events-unknown-pool").error?.code).toBe("NOT_FOUND");
  });
});

describe("evidence envelope", () => {
  const src = [{ provider: "coingecko" as const, endpoint: "/x", fetchedAt: "2026-12-05T00:00:00.000Z" }];
  it("is deterministic for identical inputs", () => {
    const a = finding({ kind: "k", subject: "sol", title: "t", value: { b: 1, a: 2 }, availability: "AVAILABLE", sources: src, method: "m", computedAt: "x" });
    const b = finding({ kind: "k", subject: "sol", title: "t", value: { a: 2, b: 1 }, availability: "AVAILABLE", sources: src, method: "m", computedAt: "y" });
    expect(a.id).toBe(b.id);
    expect(stableHash({ a: 1 })).not.toBe(stableHash({ a: 2 }));
  });
  it("distinguishes failure classes", () => {
    const e = (code: ConstructorParameters<typeof CoinGeckoError>[2], msg = "x") => availabilityFromError(new CoinGeckoError(msg, 400, code, "/p")).availability;
    expect(e("PLAN_RESTRICTED")).toBe("ENTITLEMENT_DENIED");
    expect(e("AUTH_FAILURE")).toBe("AUTH_FAILURE");
    expect(e("NOT_FOUND")).toBe("ASSET_UNSUPPORTED");
    expect(e("BAD_REQUEST", "Liquidity events are not tracked for this network or DEX.")).toBe("ASSET_UNSUPPORTED");
    expect(e("BAD_REQUEST", "per_page must be an integer")).toBe("INVALID_PARAM");
    expect(e("RATE_LIMITED")).toBe("TEMPORARY_UNAVAILABLE");
    expect(e("NETWORK")).toBe("TEMPORARY_UNAVAILABLE");
    expect(e("BUDGET")).toBe("BUDGET_DEFERRED");
    expect(e("SCHEMA_MISMATCH")).toBe("SCHEMA_MISMATCH");
  });
});

function fakeFetch(status: number, body: unknown, calls: { n: number }) {
  return (async () => { calls.n++; return { status, ok: status < 300, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) }; }) as never;
}
const cfg = { plan: "pro" as const, baseUrl: "https://pro-api.coingecko.com/api/v3", apiKey: "test-key", authHeader: "x-cg-pro-api-key" as const, ratePerMinute: 100 };

describe("shared CoinGecko client failure classes and shared layer", () => {
  it("10005 → PLAN_RESTRICTED; 10010 with a key → AUTH_FAILURE; 404 → NOT_FOUND", async () => {
    const c1 = new CoinGeckoClient(cfg, { fetch: fakeFetch(401, { status: { error_code: 10005 } }, { n: 0 }), sleep: async () => {}, maxRetries: 0 });
    await expect(c1.get("/a")).rejects.toMatchObject({ code: "PLAN_RESTRICTED" });
    const c2 = new CoinGeckoClient(cfg, { fetch: fakeFetch(401, { status: { error_code: 10010 } }, { n: 0 }), sleep: async () => {}, maxRetries: 0 });
    await expect(c2.get("/a")).rejects.toMatchObject({ code: "AUTH_FAILURE" });
    const c3 = new CoinGeckoClient(cfg, { fetch: fakeFetch(404, { status: { error_code: 404 } }, { n: 0 }), sleep: async () => {}, maxRetries: 0 });
    await expect(c3.get("/a")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("credit gate refusal → BUDGET without an upstream call; usage is recorded per endpoint", async () => {
    const calls = { n: 0 };
    const c = new CoinGeckoClient(cfg, { fetch: fakeFetch(200, { ok: 1 }, calls), shared: { gate: async () => ({ allow: false, reason: "test" }) } });
    await expect(c.get("/a", {}, 1000, "/a", { priority: "P2" })).rejects.toMatchObject({ code: "BUDGET" });
    expect(calls.n).toBe(0);
    const events: string[] = [];
    const c2 = new CoinGeckoClient(cfg, { fetch: fakeFetch(200, { ok: 1 }, calls), shared: { record: async (e) => { events.push(`${e.endpointKey}:${e.status}:${e.priority}`); } } });
    await c2.get("/b", {}, 1000, "/b", { priority: "P0" });
    await new Promise((r) => setTimeout(r, 0));
    expect(events).toEqual(["/b:200:P0"]);
  });
  it("a shared-cache hit avoids the upstream call (cross-instance de-duplication)", async () => {
    const calls = { n: 0 };
    const kv = new MemoryKv();
    const shared = { getCache: (k: string) => kv.get<{ data: unknown; fetchedAt: number; expiresAt: number }>(k), setCache: (k: string, e: unknown) => kv.set(k, e) };
    const a = new CoinGeckoClient(cfg, { fetch: fakeFetch(200, { v: 1 }, calls), shared });
    const b = new CoinGeckoClient(cfg, { fetch: fakeFetch(200, { v: 2 }, calls), shared });
    await a.get("/x", {}, 60_000);
    await new Promise((r) => setTimeout(r, 0));
    const env = await b.get<{ v: number }>("/x", {}, 60_000);
    expect(env.data.v).toBe(1);
    expect(calls.n).toBe(1);
  });
});

async function pglite(): Promise<SqlExecutor> {
  const db = new PGlite();
  const exec: SqlExecutor = { query: async (q, p) => (await db.query(q, p as unknown[])).rows as never };
  await migrateIntel(exec);
  return exec;
}

describe("credit ledger (owner budget 350k routine + 150k reserve)", () => {
  it("accounts per endpoint/day/priority and forecasts the month", async () => {
    let t = Date.UTC(2026, 11, 5, 12);
    const l = new CreditLedger(new MemoryKv(() => t), DEFAULT_BUDGET, () => t);
    for (let i = 0; i < 10; i++) await l.record({ endpointKey: "/news", status: 200, ok: true, at: t, priority: "P1" });
    await l.record({ endpointKey: "/key", status: 200, ok: true, at: t, priority: "P0" });
    const s = await l.snapshot();
    expect(s.used).toBe(11);
    expect(s.byEndpoint[0]).toEqual({ endpoint: "/news", credits: 10 });
    expect(s.byPriority).toEqual({ P1: 10, P0: 1 });
    expect(s.daily.at(-1)).toEqual({ day: "2026-12-05", credits: 11 });
    expect(s.forecast.daysInMonth).toBe(31);
    expect(s.forecast.projectedMonthTotal).toBe(Math.round((11 / 4.5) * 31));
    expect(s.alerts.some((a) => /per-instance/.test(a.message))).toBe(true);
    t += 1;
  });
  it("priority gate: P2 pauses first, P1 stops at the routine budget, P0 may use the reserve", async () => {
    const t = Date.UTC(2026, 11, 20);
    const kv = new MemoryKv(() => t);
    const l = new CreditLedger(kv, DEFAULT_BUDGET, () => t);
    await kv.incrBy("cg:cr:m:2026-12", 320_000);
    expect((await l.decide("P2")).allowed).toBe(false);
    expect((await l.decide("P1")).allowed).toBe(true);
    await kv.incrBy("cg:cr:m:2026-12", 40_000);
    expect((await l.decide("P1")).allowed).toBe(false);
    expect((await l.decide("P0")).allowed).toBe(true);
    await l.syncProvider({ plan: "Other", monthlyCredit: 500_000, usedThisMonth: 499_000, remaining: 1_000 });
    expect((await l.decide("P0")).allowed).toBe(false);
  });
  it("global limiter is shared through the store", async () => {
    const t = 1_000_000;
    const kv = new MemoryKv(() => t);
    const a = new CreditLedger(kv, { ...DEFAULT_BUDGET, globalPerMinute: 3 }, () => t);
    const b = new CreditLedger(kv, { ...DEFAULT_BUDGET, globalPerMinute: 3 }, () => t);
    expect([await a.acquire(500), await b.acquire(500), await a.acquire(500), await b.acquire(500)]).toEqual([true, true, true, false]);
  });
  it("Postgres KV (PGlite) behaves like memory for counters and expiry", { timeout: 60_000 }, async () => {
    const sql = await pglite();
    const kv = new SqlKv(sql);
    expect(await kv.incrBy("a", 2)).toBe(2);
    expect(await kv.incrBy("a", 3)).toBe(5);
    await kv.hincrBy("h", "/news", 1); await kv.hincrBy("h", "/news", 1); await kv.hincrBy("h", "/key", 1);
    expect(await kv.hgetall("h")).toEqual({ "/news": 2, "/key": 1 });
    await kv.set("x", { a: 1 }, 0.001);
    await new Promise((r) => setTimeout(r, 20));
    expect(await kv.get("x")).toBeNull();
    const l = new CreditLedger(kv);
    await l.record({ endpointKey: "/global", status: 200, ok: true, at: Date.now(), priority: "P1" });
    expect(await l.used()).toBe(1);
  });
});

describe("observation store (AXIOR-collected history)", () => {
  for (const make of [async () => new MemoryObservationStore(), async () => new SqlObservationStore(await pglite())]) {
    it("dedupes, keeps venues separate and reports coverage", { timeout: 60_000 }, async () => {
      const s = await make();
      const o = (venue: string, t: number, rate: number) => ({ series: "funding", venue, subject: "SOL", observedAt: t, value: { rate }, source: "test" });
      expect(await s.append([o("hyperliquid", 1000, 0.1), o("hyperliquid", 1000, 0.1), o("hyperliquid", 2000, 0.2), o("drift", 1500, 9)])).toBe(3);
      const hl = await s.range<{ rate: number }>("funding", "hyperliquid", "SOL");
      expect(hl.map((r) => r.value.rate)).toEqual([0.1, 0.2]);
      const cov = (await s.coverage("funding")).sort((a, b) => a.venue.localeCompare(b.venue));
      expect(cov).toEqual([{ series: "funding", venue: "drift", subject: "SOL", firstAt: 1500, lastAt: 1500, count: 1 }, { series: "funding", venue: "hyperliquid", subject: "SOL", firstAt: 1000, lastAt: 2000, count: 2 }]);
    });
  }
});

describe("capability detection", () => {
  it("keyless degrades Analyst endpoints; runtime restriction overrides the audit", () => {
    const keyless = detectCapabilities("keyless", () => false);
    expect(keyless.find((c) => c.key === "news")?.status).toBe("ENTITLEMENT_DENIED");
    expect(keyless.find((c) => c.key === "tokenInfo")?.status).toBe("PARTIAL");
    const pro = detectCapabilities("pro", (k) => k === "/news");
    expect(pro.find((c) => c.key === "news")?.status).toBe("ENTITLEMENT_DENIED");
    expect(pro.find((c) => c.key === "insights")?.status).toBe("AVAILABLE");
    expect(pro.find((c) => c.key === "supplyHistory")?.status).toBe("ENTITLEMENT_DENIED");
  });
});
