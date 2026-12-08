import { describe, expect, it } from "vitest";
import { keyLevels, swingPoints, volumeNodes } from "./analytics/levels";
import { approachingResistance, bgProfile, BG_SECTION_ORDER, detectAlerts } from "./babygecko";
import type { SourceRef } from "./envelope";

const S: SourceRef = { provider: "coingecko", endpoint: "/coins/{id}/ohlc/range", fetchedAt: "2026-12-08T00:00:00.000Z" };
const DAY = 86400_000, T0 = Date.UTC(2026, 5, 1);
/** Deterministic range market: oscillates between ~90 and ~110 with a 20-day period, then ends at `last`. */
function rangeSeries(n = 140, last = 108): [number, number, number, number, number][] {
  const rows: [number, number, number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const c = i === n - 1 ? last : 100 + 10 * Math.sin((2 * Math.PI * i) / 20);
    rows.push([T0 + i * DAY, c, c + 0.6, c - 0.6, c]);
  }
  return rows;
}

describe("swing points", () => {
  it("finds strict-first local extremes of a ±w window", () => {
    const h = [1, 3, 2, 5, 4, 4, 6, 1, 0];
    const l = [5, 4, 6, 2, 3, 3, 1, 2, 4];
    const s = swingPoints(h, l, 1);
    expect(s.highs).toEqual([1, 3, 6]);
    expect(s.lows).toEqual([1, 3, 6]);
  });
  it("does not double-count a flat top", () => {
    expect(swingPoints([1, 5, 5, 1, 0], [0, 0, 0, 0, 0], 1).highs).toEqual([1]);
  });
});

describe("key levels engine", () => {
  it("puts resistance at the range top and support at the range bottom, with breakout above and invalidation below", () => {
    const f = keyLevels("x", rangeSeries(), S);
    expect(f.kind).toBe("technicals.levels");
    const v = f.value!;
    expect(v.resistances[0]!.low).toBeGreaterThan(108);
    expect(v.resistances[0]!.high).toBeLessThan(112);
    expect(v.resistances[0]!.touches).toBeGreaterThanOrEqual(5);
    expect(v.supports.some((z) => z.low < 90 && z.high > 88)).toBe(true);
    expect(v.breakout!.trigger).toBeGreaterThan(v.resistances[0]!.high);
    expect(v.invalidation!.trigger).toBeLessThan(v.supports[0]!.low);
    expect(v.supports.every((z) => z.distancePct <= 0)).toBe(true);
    expect(v.resistances.every((z) => z.distancePct >= 0)).toBe(true);
    expect(f.availability).toBe("PARTIAL"); // no volume supplied
    expect(f.caveats.join(" ")).toMatch(/volume was not available/);
  });
  it("is deterministic: identical inputs give an identical finding id and zones", () => {
    const a = keyLevels("x", rangeSeries(), S), b = keyLevels("x", rangeSeries(), S);
    expect(a.id).toBe(b.id);
    expect(a.value).toEqual(b.value);
  });
  it("detectZones V1: daily volume is score evidence, never a synthetic volume-at-price zone (§7.2/§7.3)", () => {
    const rows = rangeSeries(140, 100);
    const vols: [number, number][] = rows.map((r) => [r[0], Math.abs(r[4] - 95) < 2 ? 10_000_000 : 100_000]);
    const f = keyLevels("x", rows, S, { volumes: vols });
    expect(f.value!.volumeUsed).toBe(true);
    expect(f.value!.methodVersion).toBe("detectZones-v1");
    const all = [...f.value!.supports, ...f.value!.resistances];
    expect(all.every((z) => !z.basis.includes("volume"))).toBe(true);
    expect(all.some((z) => z.scoreComponents && "volume" in z.scoreComponents)).toBe(true);
    for (const z of all) { expect(["PROVISIONAL", "CONFIRMED", "BROKEN"]).toContain(z.state); expect(z.strength == null || (z.strength >= 0 && z.strength <= 100)).toBe(true); }
  });
  it("volume nodes need at least 10 days with volume", () => {
    expect(volumeNodes([{ t: 0, h: 2, l: 1, c: 1.5, v: 5 }], 10)).toBeNull();
  });
  it("reports no resistance honestly at a new high", () => {
    const rows = rangeSeries(140, 130);
    const f = keyLevels("x", rows, S);
    expect(f.value!.resistances).toHaveLength(0);
    expect(f.value!.breakout).toBeNull();
    expect(f.caveats.join(" ")).toMatch(/No swing resistance above/);
  });
  it("needs 30 bars and never invents levels from fewer", () => {
    const f = keyLevels("x", rangeSeries(20), S);
    expect(f.value).toBeNull();
    expect(f.availability).toBe("PARTIAL");
    expect(keyLevels("x", [], S).availability).toBe("EMPTY");
  });
  it("ignores malformed bars (high < low, non-finite)", () => {
    const rows = rangeSeries();
    rows.push([T0 + 999 * DAY, NaN, 1, 1, 1], [T0 + 1000 * DAY, 1, 0.5, 2, 1]);
    expect(keyLevels("x", rows, S).value!.lookbackBars).toBe(140);
  });
});

describe("BabyGecko profiles and alerts", () => {
  it("classifies stablecoins, xStocks, memecoins and majors", () => {
    expect(bgProfile({ id: "usdc", categories: ["SPL_TOKEN", "STABLECOIN"] })).toBe("stablecoin");
    expect(bgProfile({ id: "nvdax", categories: ["TOKENIZED_SECURITY"] })).toBe("tokenized_equity");
    expect(bgProfile({ id: "bonk", categories: ["SPL_TOKEN"] })).toBe("memecoin");
    expect(bgProfile({ id: "abc", categories: ["SPL_TOKEN"] }, ["Solana Ecosystem", "Meme"])).toBe("memecoin");
    expect(bgProfile({ id: "sol", categories: ["NATIVE"] })).toBe("major");
    expect(bgProfile({ id: "jup", categories: ["SPL_TOKEN"] })).toBe("crypto");
  });
  it("orders sections differently per profile; stablecoins get no momentum or levels", () => {
    expect(BG_SECTION_ORDER.stablecoin[0]).toBe("peg");
    expect(BG_SECTION_ORDER.stablecoin).not.toContain("technicals");
    expect(BG_SECTION_ORDER.stablecoin).not.toContain("levels");
    expect(BG_SECTION_ORDER.memecoin.slice(0, 4)).toEqual(["security", "overview", "liquidity", "holders"]);
    expect(BG_SECTION_ORDER.tokenized_equity[0]).toBe("rwa");
  });
  it("raises resistance-approach only within the threshold of a computed zone", () => {
    const near = keyLevels("x", rangeSeries(140, 108.6), S).value!;
    expect(approachingResistance(near)).not.toBeNull();
    const far = keyLevels("x", rangeSeries(140, 99), S).value!;
    expect(approachingResistance(far)).toBeNull();
    expect(approachingResistance(null)).toBeNull();
  });
  it("produces no alerts without data (never placeholders)", () => {
    expect(detectAlerts({ subject: "sol", symbol: "SOL", now: Date.now() })).toEqual([]);
  });
  it("detects each condition from real inputs only", () => {
    const now = Date.parse("2026-12-08T10:00:00Z");
    const a = detectAlerts({
      subject: "bonk", symbol: "BONK", now,
      latest: [{ kind: "news", title: "Old", postedAt: "2026-12-01T00:00:00Z" }, { kind: "insight", title: "Fresh insight", postedAt: "2026-12-08T08:00:00Z" }],
      trade: { notionalUsd: 50_000, poolReserveUsd: 2_000_000, poolEndpoint: "token pools", poolFetchedAt: null },
      concentration: { prevTop10Pct: 40, prevAt: "2026-12-07T00:00:00Z", currTop10Pct: 43, currAt: "2026-12-08T00:00:00Z", endpoint: "token info" },
      events: [{ id: "m", title: "Multiplier update", at: "2026-12-10T00:00:00Z", verified: true, source: { provider: "solana-rpc", endpoint: "mint" } }, { id: "late", title: "Too far", at: "2027-02-01T00:00:00Z", verified: true, source: { provider: "solana-rpc", endpoint: "mint" } }],
      financing: { fromId: "perp", toId: "lend", benefitUsd: 3.2, days: 30, fetchedAt: null },
    });
    expect(a.map((x) => x.kind)).toEqual(["new_development", "liquidity_warning", "holder_concentration", "upcoming_event", "financing_opportunity"]);
    expect(a[0]!.title).toBe("New CoinGecko insight");
    expect(a[1]!.evidence.pctOfReserves).toBe(2.5);
    // Below thresholds: nothing.
    expect(detectAlerts({ subject: "bonk", symbol: "BONK", now, trade: { notionalUsd: 100, poolReserveUsd: 2_000_000, poolEndpoint: "p", poolFetchedAt: null }, concentration: { prevTop10Pct: 40, prevAt: "2026-12-07T00:00:00Z", currTop10Pct: 41, currAt: "2026-12-08T00:00:00Z", endpoint: "i" }, financing: { fromId: "perp", toId: "lend", benefitUsd: 0.2, days: 30, fetchedAt: null } })).toEqual([]);
  });
});

describe("key levels on intraday candles (§7.1)", () => {
  it("labels the timeframe, ignores daily volume, and says why volume is missing", () => {
    const rows = rangeSeries();
    const vols: [number, number][] = rows.map((r) => [r[0], 1_000_000]);
    const f = keyLevels("x", rows, S, { timeframe: "2h", volumes: vols, candleNote: "UTC-aligned from 1h" });
    expect(f.title).toBe("Key levels (2h)");
    expect(f.value!.timeframe).toBe("2h");
    expect(f.value!.volumeUsed).toBe(false);
    expect(f.method).toMatch(/^Closed 2h bars, last 140 \(UTC-aligned from 1h\)/);
    expect(f.caveats.join(" ")).toMatch(/no per-candle volume/);
  });
  it("daily stays the default", () => expect(keyLevels("x", rangeSeries(), S).value!.timeframe).toBe("1D"));
  it("too few closed intraday bars is PARTIAL with the reason, never invented", () => {
    const f = keyLevels("x", rangeSeries(20), S, { timeframe: "4h" });
    expect(f.value).toBeNull(); expect(f.caveats[0]).toMatch(/Only 20 closed 4h bars/);
  });
});
