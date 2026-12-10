import { describe, expect, it } from "vitest";
import { DEFAULT_THRESHOLDS, evaluate, levelTriggers, type LevelWatch, type MonitorInput } from "./index";

const T0 = Date.UTC(2026, 11, 8, 12, 0);
const res = { side: "resistance" as const, low: 100, high: 102, state: "CONFIRMED" as const, strength: 64, brokenAt: null };
const sup = { side: "support" as const, low: 90, high: 91, state: "PROVISIONAL" as const, strength: 40, brokenAt: null };
const watch = (over: Partial<LevelWatch> = {}): LevelWatch => ({ assetId: "sol", symbol: "SOL", timeframe: "1h", watchedSince: T0 - 3_600_000, computedAt: T0 - 600_000, methodVersion: "detectZones-v1", zones: [res, sup], ...over });
const at = (price: number, age = 0) => ({ sol: { price, observedAt: T0 - age } });
const run = (w: LevelWatch, price: number, age = 0) => levelTriggers([w], at(price, age), T0, DEFAULT_THRESHOLDS, () => "watched");

describe("level triggers (§16, in-app while open)", () => {
  it("approaching within the threshold, silent outside it", () => {
    const a = run(watch(), 99.2); // 0.81% below resistance low
    expect(a).toHaveLength(1);
    expect(a[0]!.kind).toBe("LEVEL_APPROACH");
    expect(a[0]!.severity).toBe("info");
    expect(a[0]!.title).toBe("SOL approaching 1h resistance $100.00–$102.00");
    expect(a[0]!.evidence.distancePct).toBeCloseTo(0.806, 2);
    expect(run(watch(), 97)).toEqual([]); // 3.1% away, mid-range
  });

  it("inside the zone is 'testing'; beyond it on a live price is explicitly unconfirmed", () => {
    expect(run(watch(), 101)[0]!.title).toContain("is testing 1h resistance");
    const b = run(watch(), 103)[0]!;
    expect(b.kind).toBe("LEVEL_APPROACH");
    expect(b.title).toContain("(unconfirmed)");
    expect(b.detail).toContain("2 closed 1h candles");
  });

  it("confirmed breakout comes only from the engine's BROKEN state after the watch started", () => {
    const broke = { ...res, side: "support" as const, state: "BROKEN" as const, brokenAt: new Date(T0 - 1_800_000).toISOString() };
    const a = run(watch({ zones: [broke] }), 104);
    expect(a).toHaveLength(1);
    expect(a[0]!.kind).toBe("LEVEL_BREAKOUT");
    expect(a[0]!.severity).toBe("warning");
    expect(a[0]!.title).toBe("SOL: confirmed breakout above 1h resistance $100.00–$102.00");
    const old = { ...broke, brokenAt: new Date(T0 - 3 * 86_400_000).toISOString() };
    expect(run(watch({ zones: [old] }), 104)).toEqual([]); // broke before the watch: history, not a trigger
  });

  it("no triggers on a stale price, stale zones, or invalidated zones", () => {
    expect(run(watch(), 99.5, 11 * 60_000)).toEqual([]);
    expect(run(watch({ computedAt: T0 - 3 * 3_600_000 }), 99.5)).toEqual([]); // > 2 × 1h
    expect(run(watch({ zones: [{ ...res, state: "INVALIDATED" }] }), 101)).toEqual([]);
  });

  it("threshold is configurable and keys are stable per zone (dedupe)", () => {
    const th = { ...DEFAULT_THRESHOLDS, levelApproachPct: 0.002 };
    expect(levelTriggers([watch()], at(99.2), T0, th, () => null)).toEqual([]);
    const k1 = run(watch(), 99.2)[0]!.key, k2 = run(watch(), 101)[0]!.key;
    expect(k1).toBe(k2);
  });

  it("is wired into evaluate() and never touches positions", () => {
    const input: MonitorInput = { now: T0, marks: at(99.5), demo: null, perpRates: {}, perpRateBaseline: {}, loanLiveApr: {}, rwa: [], scope: { held: [], watched: ["sol"], investigated: [] }, levels: [watch()] };
    const a = evaluate(input);
    expect(a.map((x) => x.kind)).toEqual(["LEVEL_APPROACH"]);
    expect(a[0]!.scope).toBe("watched");
    expect(a[0]!.link).toBe("/trade/sol");
  });
});
