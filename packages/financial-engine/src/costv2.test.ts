import { describe, expect, it } from "vitest";
import { Dec, actualCostFromReceipt, estimateRefinancing, breakEvenHours, carryOver, projectStrategy, rankAlternatives, type StrategySpec } from "./index";

const D = (s: string) => Dec.from(s);
const base = (over: Partial<StrategySpec>): StrategySpec => ({
  id: "x",
  label: "x",
  venue: "v",
  notionalUsd: D("1000"),
  capitalUsd: D("1000"),
  entry: [],
  exit: [],
  carry: [],
  liquidationPrice: null,
  feasible: true,
  notes: [],
  ...over,
});

describe("True Cost Engine V2", () => {
  const spot = base({
    id: "spot",
    entry: [{ key: "impact", label: "Impact", phase: "ENTRY", usd: D("1.20"), kind: "ESTIMATE", source: "quote" }],
    exit: [{ key: "impact", label: "Exit impact", phase: "EXIT", usd: D("1.30"), kind: "ESTIMATE", source: "reverse quote" }],
  });
  const perp = base({
    id: "perp",
    capitalUsd: D("333.33"),
    entry: [{ key: "open", label: "Open fee", phase: "ENTRY", usd: D("0.60"), kind: "KNOWN", source: "custody" }],
    exit: [{ key: "close", label: "Close fee", phase: "EXIT", usd: D("0.60"), kind: "KNOWN", source: "custody" }],
    carry: [{ key: "borrow", label: "Borrow", direction: "COST", principalUsd: D("1000"), rate: D("0.000015"), period: { per: "HOUR" }, kind: "ESTIMATE", source: "custody" }],
  });
  const lend = base({
    id: "lend",
    entry: [{ key: "impact", label: "Impact", phase: "ENTRY", usd: D("1.20"), kind: "ESTIMATE", source: "quote" }],
    exit: [{ key: "impact", label: "Exit impact", phase: "EXIT", usd: D("1.30"), kind: "ESTIMATE", source: "q" }],
    carry: [
      { key: "borrow", label: "Borrow interest", direction: "COST", principalUsd: D("500"), rate: D("0.0876"), period: { per: "YEAR" }, kind: "ESTIMATE", source: "vault" },
      { key: "yield", label: "Collateral yield", direction: "INCOME", principalUsd: D("1000"), rate: D("0.0438"), period: { per: "YEAR" }, kind: "ESTIMATE", source: "vault" },
    ],
  });

  it("projects entry + exit + carry per horizon with exact decimal math", () => {
    const p = projectStrategy(perp);
    // 1d: 1.20 fees + 1000 × 0.000015 × 24 = 0.36
    expect(p.horizons.map((h) => h.totalUsd.toString(2))).toEqual(["1.56", "3.72", "12.00", "33.60"]);
    expect(p.horizons[0]!.totalBps!.toString(1)).toBe("15.6");
    const l = projectStrategy(lend);
    // borrow 500×0.0876/8760×24 = 0.12/day; yield 1000×0.0438/8760×24 = 0.12/day → carry nets to 0
    expect(l.horizons.map((h) => h.totalUsd.toString(2))).toEqual(["2.50", "2.50", "2.50", "2.50"]);
    expect(l.horizons[3]!.carryCostUsd.toString(2)).toBe("10.80");
  });

  it("never assumes a funding interval: unknown interval → UNAVAILABLE line, flagged as missing", () => {
    const f = { key: "funding", label: "Funding", direction: "COST" as const, principalUsd: D("1000"), rate: D("0.0001"), period: { per: "INTERVAL" as const, intervalHours: null }, kind: "ESTIMATE" as const, source: "venue" };
    expect(carryOver(f, D("24"))).toBeNull();
    expect(carryOver({ ...f, period: { per: "INTERVAL", intervalHours: D("8") } }, D("24"))!.toString(2)).toBe("0.30");
    const p = projectStrategy(base({ carry: [f] }));
    expect(p.horizons[0]!.missing).toEqual(["Funding"]);
  });

  it("ranks complete strategies first, cheapest first, and computes deltas", () => {
    const ps = [spot, perp, lend].map((s) => projectStrategy(s));
    expect(rankAlternatives(ps, 1).map((r) => r.id)).toEqual(["perp", "spot", "lend"]);
    const r90 = rankAlternatives(ps, 90);
    expect(r90.map((r) => r.id)).toEqual(["spot", "lend", "perp"]);
    expect(r90[2]!.deltaVsBestUsd.toString(2)).toBe("31.10");
    const missing = base({ id: "m", entry: [{ key: "a", label: "A", phase: "ENTRY", usd: null, kind: "UNAVAILABLE", source: "-" }] });
    expect(rankAlternatives([projectStrategy(missing), ...ps], 1).at(-1)!.id).toBe("m");
    expect(rankAlternatives([projectStrategy(missing), projectStrategy({ ...missing, id: "m2" })], 1)).toEqual([]);
    expect(rankAlternatives([projectStrategy(base({ id: "no", feasible: false })), ...ps], 1).some((r) => r.id === "no")).toBe(false);
  });

  it("break-even: perp is cheaper until its borrow outweighs spot's higher round-trip impact", () => {
    // fixed: spot 2.50, perp 1.20 → Δ 1.30; carry Δ 0.015/h → 86.67 h
    expect(breakEvenHours(perp, spot)!.toString(2)).toBe("86.67");
  });

  it("actual costs from receipts are a separate type and never mix into estimates", () => {
    const a = actualCostFromReceipt({ classification: "FORK", signature: "sig", feeLamports: 5000n, solUsd: D("150"), quotedOutAtomic: 1_000_000n, realizedOutAtomic: 999_000n, outDecimals: 6, outPriceUsd: D("1") });
    expect(a.kind).toBe("ACTUAL");
    expect(a.networkFeeUsd!.toString(5)).toBe("0.00075");
    expect(a.executionShortfallUsd!.toString(3)).toBe("0.001");
    expect(Object.keys(a)).not.toContain("horizons");
  });

  it("refinancing: lend → spot over 90 days uses carry, close, open and buffer exactly (refinancingBenefit identity)", () => {
    const r = estimateRefinancing(perp, lend, 90, D("1.00"));
    // perp carry 90d = 32.40; lend net carry 0; close perp 0.60; open lend 1.20; buffer 1 → 29.60
    expect(r.benefitUsd!.toString(2)).toBe("29.60");
    const r1 = estimateRefinancing(perp, lend, 1, D("1.00"));
    expect(r1.benefitUsd!.toString(2)).toBe("-2.44");
    const bad = estimateRefinancing(base({ id: "f", carry: [{ key: "f", label: "F", direction: "COST", principalUsd: D("1"), rate: null, period: { per: "HOUR" }, kind: "ESTIMATE", source: "-" }] }), lend, 7, D("0"));
    expect(bad.benefitUsd).toBeNull();
  });
});
