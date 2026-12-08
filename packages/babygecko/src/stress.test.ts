import { describe, expect, it } from "vitest";
import { computeStress, parseShocks } from "./stress";
import { defaultCatalog } from "./catalog";

const cat = defaultCatalog();
const id = (sym: string) => cat.find((e) => e.symbol === sym)!.canonicalId;

describe("parseShocks", () => {
  it("parses multiple independent shocks", () => {
    const { shocks } = parseShocks("what if SOL drops 30% and BTC drops 20%");
    expect(shocks).toEqual([{ target: id("SOL"), symbol: "SOL", pct: -30 }, { target: "cg:bitcoin", symbol: "BTC", pct: -20 }]);
  });
  it("up moves, 'by', percent word, stablecoin depeg, market-wide", () => {
    expect(parseShocks("if bonk pumps by 50 percent").shocks[0]).toMatchObject({ symbol: "BONK", pct: 50 });
    expect(parseShocks("stablecoins depeg 3%").shocks[0]).toMatchObject({ target: "*stable", pct: -3 });
    expect(parseShocks("what if the market crashes 40%").shocks[0]).toMatchObject({ target: "*", pct: -40 });
  });
  it("rejects impossible shocks instead of clamping silently", () => {
    const r = parseShocks("what if SOL drops 150%");
    expect(r.shocks).toEqual([]); expect(r.invalid[0]).toMatch(/cannot fall more than 100%/);
  });
  it("does not match SOL inside other words", () => expect(parseShocks("what if solid drops 10%").shocks).toEqual([]));
});

describe("computeStress", () => {
  const sol = { canonicalId: id("SOL"), symbol: "SOL", units: 2, mark: 150 };
  const usdc = { canonicalId: id("USDC"), symbol: "USDC", units: 100, mark: 1 };
  it("shocks only targeted assets and lists the rest as unchanged", () => {
    const r = computeStress([sol, usdc], [{ target: id("SOL"), symbol: "SOL", pct: -30 }]);
    expect(r.rows[0]!.shockedValue).toBeCloseTo(210); expect(r.unchanged.map((x) => x.symbol)).toEqual(["USDC"]);
    expect(r.total).toBe(400); expect(r.shockedTotal).toBeCloseTo(310); expect(r.delta).toBeCloseTo(-90);
  });
  it("stablecoin shock hits stables only", () => {
    const r = computeStress([sol, usdc], [{ target: "*stable", symbol: "Stablecoins", pct: -5 }]);
    expect(r.rows.map((x) => x.symbol)).toEqual(["USDC"]); expect(r.delta).toBeCloseTo(-5);
  });
  it("unpriced tokens are reported, not valued at zero", () => {
    const r = computeStress([{ ...sol, mark: null }], [{ target: id("SOL"), symbol: "SOL", pct: -30 }]);
    expect(r.unpriced).toEqual(["SOL"]); expect(r.total).toBe(0); expect(r.rows).toEqual([]);
  });
  it("zero balances are ignored; -100% floors at 0", () => {
    const r = computeStress([{ ...sol, units: 0 }, { ...sol, canonicalId: "x", symbol: "X" }], [{ target: "*", symbol: "all", pct: -100 }]);
    expect(r.rows).toHaveLength(1); expect(r.shockedTotal).toBe(0);
  });
  it("loan health matches the spec example: 300 collateral, 100 debt, 0.75 → 2.25; -30% → 1.575", () => {
    const r = computeStress([sol], [{ target: id("SOL"), symbol: "SOL", pct: -30 }], [{ id: "l1", collateralCanonicalId: id("SOL"), collateralSymbol: "SOL", collateralUnits: 2, debtUsd: 100, liquidationLtv: 0.75 }]);
    expect(r.loans[0]!.health).toBeCloseTo(2.25); expect(r.loans[0]!.shockedHealth).toBeCloseTo(1.575); expect(r.loans[0]!.liquidatable).toBe(false);
  });
  it("reports shocks for assets that are not held", () => {
    expect(computeStress([sol], [{ target: "cg:bitcoin", symbol: "BTC", pct: -20 }]).unmatchedShocks).toEqual(["BTC"]);
  });
});
