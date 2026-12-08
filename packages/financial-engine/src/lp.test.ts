import { describe, expect, it } from "vitest";
import { clmmAmounts, clmmScenario, cpScenario, feeScenario, orient } from "./lp";

describe("constant product (hand-computed)", () => {
  it("r = 1 → IL 0; r = 2 → IL ≈ −5.72%; r = 0.5 symmetric", () => {
    expect(cpScenario(1000, 1).il).toBe(0);
    const s = cpScenario(1000, 2);
    expect(s.il).toBeCloseTo(-0.057191, 5);
    expect(s.hodl).toBe(1500);
    expect(s.lp).toBeCloseTo(1414.2136, 3);
    expect(cpScenario(1000, 0.5).il).toBeCloseTo(-0.057191, 5);
  });
  it("huge shocks and stable-pair deviations", () => {
    expect(cpScenario(1000, 100).il).toBeCloseTo(2 * 10 / 101 - 1, 10); // ≈ −80.2%
    expect(cpScenario(1000, 0.01).il).toBeCloseTo(-0.80198, 4);
    expect(Math.abs(cpScenario(1000, 0.995).il)).toBeLessThan(0.00001); // 0.5% depeg ≈ −0.0003%
  });
  it("rejects non-positive inputs", () => {
    expect(() => cpScenario(1000, 0)).toThrow();
    expect(() => cpScenario(0, 1)).toThrow();
  });
});

describe("concentrated liquidity", () => {
  it("range boundaries: all base at/below lower, all quote at/above upper", () => {
    expect(clmmAmounts(80, 90, 110)).toMatchObject({ y: 0, inRange: false, side: "below" });
    expect(clmmAmounts(90, 90, 110).y).toBe(0);
    expect(clmmAmounts(120, 90, 110)).toMatchObject({ x: 0, inRange: false, side: "above" });
    const m = clmmAmounts(100, 90, 110);
    expect(m.inRange).toBe(true);
    expect(m.x).toBeCloseTo(1 / 10 - 1 / Math.sqrt(110), 12);
    expect(m.y).toBeCloseTo(10 - Math.sqrt(90), 12);
  });
  it("no move → no IL; value conserved at entry; narrow range amplifies IL versus constant product", () => {
    const s0 = clmmScenario(1000, 100, 100, 90, 110);
    expect(s0.lp).toBeCloseTo(1000, 8);
    expect(s0.il).toBeCloseTo(0, 12);
    const narrow = clmmScenario(1000, 100, 105, 90, 110), cp = cpScenario(1000, 1.05);
    expect(narrow.il).toBeLessThan(cp.il);
    // Above the range: the position is all quote and stops gaining.
    const out = clmmScenario(1000, 100, 150, 90, 110);
    expect(out.endSide).toBe("above");
    expect(out.end.base).toBe(0);
    expect(clmmScenario(1000, 100, 200, 90, 110).lp).toBeCloseTo(out.lp, 8);
  });
  it("wide range converges to constant product", () => {
    expect(clmmScenario(1000, 100, 200, 1e-6, 1e10).il).toBeCloseTo(cpScenario(1000, 2).il, 3);
  });
});

describe("fees and orientation", () => {
  it("fee scenario: volume × fee × LP share × capital share × days; missing inputs named, never defaulted", () => {
    const f = feeScenario({ volumeUsdPerDay: 1_000_000, feeRate: 0.0004, lpShare: 0.87, capital: 10_000, liquidityUsd: 9_990_000, days: 30 });
    expect(f.fees).toBeCloseTo(1_000_000 * 0.0004 * 0.87 * 0.001 * 30, 6);
    expect(feeScenario({ volumeUsdPerDay: null, feeRate: null, lpShare: 1, capital: 1, liquidityUsd: 1, days: 1 })).toEqual({ fees: null, missing: ["24h volume", "fee rate"] });
    expect(feeScenario({ volumeUsdPerDay: 1, feeRate: 0.003, lpShare: 1, capital: 1, liquidityUsd: 0, days: 1 })).toEqual({ fees: null, missing: ["pool liquidity"] });
  });
  it("inverted mint orientation", () => {
    expect(orient(0.01, true)).toBe(100);
    expect(orient(100, false)).toBe(100);
  });
});
