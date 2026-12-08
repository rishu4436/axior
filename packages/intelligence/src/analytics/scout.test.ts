import { describe, expect, it } from "vitest";
import { megafilterParams, scout, type ScoutRow } from "./scout";

const row = (o: Partial<ScoutRow>): ScoutRow => ({ poolAddress: "p", name: "X / SOL", dex: "raydium", baseMint: "m", baseSymbol: "X", quoteSymbol: "SOL", liquidity: 200_000, volume24h: 1e6, volumeH1: 60_000, prevHourlyAvg: 40_000, change24h: 5, fdv: 5e6, marketCap: null, ageHours: 100, ...o });

describe("Market Scout post-filter", () => {
  it("increasing volume: last 1h above the prior 5h hourly average", () => {
    const r = scout([row({ baseMint: "a" }), row({ baseMint: "b", volumeH1: 30_000 })], { filters: [], volumeTrend: "up" });
    expect(r.rows.map((x) => x.baseMint)).toEqual(["a"]);
  });
  it("unknown values never pass and are counted", () => {
    const r = scout([row({ baseMint: "a", volumeH1: null, marketCap: 5 }), row({ baseMint: "b", marketCap: null })], { filters: [{ metric: "marketCap", op: "gt", value: 1 }], volumeTrend: "up" });
    expect(r.rows).toHaveLength(0);
    expect(r.unknownExcluded).toEqual({ volumeTrend: 1, marketCap: 1 });
  });
  it("liquidity threshold is strict and one row per token (deepest pool)", () => {
    const r = scout([row({ baseMint: "a", liquidity: 100_000 }), row({ baseMint: "a", liquidity: 300_000, poolAddress: "deep" }), row({ baseMint: "a", liquidity: 150_000 })], { filters: [{ metric: "liquidity", op: "gt", value: 100_000 }] });
    expect(r.rows.map((x) => x.poolAddress)).toEqual(["deep"]); expect(r.duplicatesMerged).toBe(1); expect(r.evaluated).toBe(3);
  });
  it("maps supported filters to Megafilter params only", () => {
    expect(megafilterParams({ filters: [{ metric: "liquidity", op: "gt", value: 1e5 }, { metric: "fdv", op: "lt", value: 5e6 }, { metric: "change24h", op: "gt", value: 3 }, { metric: "marketCap", op: "gt", value: 1 }] }))
      .toEqual({ reserve_in_usd_min: 1e5, fdv_usd_max: 5e6, price_change_percentage_min: 3, price_change_percentage_duration: "24h" });
  });
});
