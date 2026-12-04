import { describe, expect, it } from "vitest";
import {
  Dec, minimumReceived, feeAtomic, shortfallBps, applyBuy, applySell, averageEntry, unrealizedSpotPnl,
  perpPnl, initialMargin, estimateLiquidationPrice, isLiquidatable, positionEquity,
  fundingPayment, fundingDirection, annualizeSimple, normalizeRate, annualizeCompoundedApprox, projectedFunding,
  netFinancingAnnual, accrueSimple, healthFactor, refinancingBenefit, rwaPremium, spotTrueCost,
  maxDrawdown, tradeStats, totalReturn,
} from "./index";

const D = (s: string) => Dec.from(s);

describe("spot", () => {
  it("minimum received floors (6688060 @ 50bps -> 6654619)", () => {
    // 6688060 * 9950 / 10000 = 6654619.7 -> 6654619
    expect(minimumReceived(6_688_060n, 50)).toBe(6_654_619n);
    expect(minimumReceived(100n, 0)).toBe(100n);
    expect(minimumReceived(100n, 10_000)).toBe(0n);
    expect(() => minimumReceived(100n, 10_001)).toThrow();
    expect(() => minimumReceived(100n, 0.5)).toThrow();
  });
  it("fees round up", () => {
    expect(feeAtomic(1_000_001n, 10)).toBe(1001n); // 1000.001 -> 1001
    expect(feeAtomic(0n, 10)).toBe(0n);
  });
  it("shortfall sign convention", () => {
    expect(shortfallBps("BUY", D("101"), D("100")).toString()).toBe("100");
    expect(shortfallBps("SELL", D("99"), D("100")).toString()).toBe("100");
    expect(shortfallBps("BUY", D("99"), D("100")).toString()).toBe("-100");
  });
  it("average cost accounting with realized PnL", () => {
    let lot = { quantity: Dec.ZERO, costBasis: Dec.ZERO };
    lot = applyBuy(lot, D("2"), D("200")); // 2 @ 100
    lot = applyBuy(lot, D("2"), D("240")); // 2 @ 120
    expect(averageEntry(lot)!.toString()).toBe("110");
    const r = applySell(lot, D("1"), D("130")); // sell 1 @ 130
    expect(r.realizedPnl.toString()).toBe("20");
    expect(r.lot.quantity.toString()).toBe("3");
    expect(r.lot.costBasis.toString()).toBe("330");
    expect(unrealizedSpotPnl(r.lot, D("100")).toString()).toBe("-30");
    const all = applySell(r.lot, D("3"), D("300"));
    expect(all.lot.costBasis.isZero()).toBe(true);
    expect(averageEntry(all.lot)).toBeNull();
    expect(() => applySell(all.lot, D("1"), D("1"))).toThrow();
  });
});

describe("perpetuals", () => {
  it("PnL direction", () => {
    expect(perpPnl("LONG", D("2"), D("100"), D("110")).toString()).toBe("20");
    expect(perpPnl("SHORT", D("2"), D("100"), D("110")).toString()).toBe("-20");
  });
  it("initial margin rounds up", () => {
    expect(initialMargin(D("1000"), D("3")).toString()).toBe("333.333333333333333334");
    expect(() => initialMargin(D("1"), D("0"))).toThrow();
  });
  it("liquidation price: 10x long, 1 SOL @100, collateral 10, mmr 0.5% -> 90.4522613...", () => {
    // (100 - 10) / (1 * 0.995) = 90.452261306532663316...
    expect(estimateLiquidationPrice("LONG", D("1"), D("100"), D("10"), D("0.005"))!.toString(6)).toBe("90.452261");
    // short: (100 + 10) / 1.005 = 109.452736318...
    expect(estimateLiquidationPrice("SHORT", D("1"), D("100"), D("10"), D("0.005"))!.toString(6)).toBe("109.452736");
    // fully collateralised long cannot be liquidated by price
    expect(estimateLiquidationPrice("LONG", D("1"), D("100"), D("100"), D("0.005"))).toBeNull();
  });
  it("liquidation check is consistent with the estimated price", () => {
    const liq = estimateLiquidationPrice("LONG", D("1"), D("100"), D("10"), D("0.005"))!;
    const eqAt = (p: Dec) => positionEquity(D("10"), perpPnl("LONG", D("1"), D("100"), p));
    expect(isLiquidatable(eqAt(liq.add("0.01")), D("1"), liq.add("0.01"), D("0.005"))).toBe(false);
    expect(isLiquidatable(eqAt(liq.sub("0.01")), D("1"), liq.sub("0.01"), D("0.005"))).toBe(true);
  });
});

describe("funding", () => {
  it("positive rate: longs pay shorts", () => {
    expect(fundingPayment("LONG", D("10000"), D("0.0001")).toString()).toBe("-1");
    expect(fundingPayment("SHORT", D("10000"), D("0.0001")).toString()).toBe("1");
    expect(fundingPayment("LONG", D("10000"), D("-0.0001")).toString()).toBe("1");
  });
  it("missing funding is null, not zero", () => {
    expect(fundingDirection(null)).toBeNull();
    expect(fundingDirection(D("0"))).toBe("NEUTRAL");
    expect(fundingDirection(D("-0.01"))).toBe("SHORTS_PAY_LONGS");
  });
  it("annualization respects interval (8h: 0.01% -> 10.95%, 1h: 0.01% -> 87.6%)", () => {
    expect(annualizeSimple(D("0.0001"), D("8")).toString()).toBe("0.1095");
    expect(annualizeSimple(D("0.0001"), D("1")).toString()).toBe("0.876");
    expect(normalizeRate(D("0.0008"), D("8"), D("1")).toString()).toBe("0.0001");
    expect(() => annualizeSimple(D("0.0001"), D("0"))).toThrow();
  });
  it("compounded approximation exceeds simple for positive rates", () => {
    expect(annualizeCompoundedApprox(0.0001, 8)).toBeCloseTo(0.11570, 4);
  });
  it("projected funding over 24h at 8h interval = 3 periods", () => {
    expect(projectedFunding("LONG", D("1000"), D("0.0001"), D("8"), D("24")).toString()).toBe("-0.3");
  });
});

describe("financing", () => {
  it("net financing never assumes yield", () => {
    expect(netFinancingAnnual(D("1000"), D("0.08"), D("2000"), D("0.03")).toString()).toBe("20");
    expect(netFinancingAnnual(D("1000"), D("0.08"), D("2000"), null).toString()).toBe("80");
  });
  it("simple accrual and health factor", () => {
    expect(accrueSimple(D("8760"), D("0.1"), D("24")).toString()).toBe("2.4");
    expect(healthFactor(D("2000"), D("0.8"), D("1000"))!.toString()).toBe("1.6");
    expect(healthFactor(D("2000"), D("0.8"), D("0"))).toBeNull();
  });
  it("refinancing benefit", () => {
    expect(
      refinancingBenefit({ remainingCurrentFinancing: D("50"), alternativeFinancing: D("20"), closeCosts: D("3"), openCosts: D("3"), migrationCosts: D("1"), uncertaintyBuffer: D("5") }).toString(),
    ).toBe("18");
  });
});

describe("RWA premium", () => {
  const t0 = 1_700_000_000_000;
  const obs = (p: string, ts = t0, u = "NASDAQ:NVDA", c = "USD") => ({ price: D(p), timestamp: ts, underlyingId: u, currency: c });
  it("computes premium when all conditions hold", () => {
    const r = rwaPremium(obs("101"), obs("100"), 60_000);
    expect(r.ok && r.premiumPct.toString()).toBe("1");
    const r2 = rwaPremium(obs("99.5"), obs("100"), 60_000);
    expect(r2.ok && r2.premiumPct.toString()).toBe("-0.5");
  });
  it("refuses when conditions fail", () => {
    expect(rwaPremium(null, obs("100"), 1)).toEqual({ ok: false, reason: "MISSING_PRICE" });
    expect(rwaPremium(obs("1"), obs("1", t0, "NASDAQ:TSLA"), 1)).toEqual({ ok: false, reason: "UNDERLYING_MISMATCH" });
    expect(rwaPremium(obs("1"), obs("1", t0, "NASDAQ:NVDA", "EUR"), 1)).toEqual({ ok: false, reason: "CURRENCY_MISMATCH" });
    expect(rwaPremium(obs("1"), obs("1", t0 + 120_000), 60_000)).toEqual({ ok: false, reason: "STALE_TIMESTAMPS" });
    expect(rwaPremium(obs("1"), obs("0"), 60_000)).toEqual({ ok: false, reason: "INVALID_REFERENCE" });
  });
});

describe("true cost", () => {
  it("does not double count and flags unavailable components", () => {
    const r = spotTrueCost({ side: "BUY", referencePrice: D("100"), quotedPrice: D("100.5"), baseQty: D("10"), tradingFeeUsd: null, integratorFeeUsd: D("0"), networkFeeUsd: D("0.001"), priorityFeeUsd: null });
    expect(r.totalKnownAndEstimatedUsd.toString()).toBe("5.001");
    expect(r.lines.filter((l) => l.kind === "UNAVAILABLE").length).toBe(2);
    // 5.001 / (100.5 * 10) * 10000 = 49.7612 bps
    expect(r.totalBps!.toString(4)).toBe("49.7612");
  });
  it("no reference price -> impact unavailable", () => {
    const r = spotTrueCost({ side: "SELL", referencePrice: null, quotedPrice: D("1"), baseQty: D("1"), tradingFeeUsd: D("0.01"), integratorFeeUsd: D("0"), networkFeeUsd: null, priorityFeeUsd: null });
    expect(r.lines[0]!.kind).toBe("UNAVAILABLE");
    expect(r.totalKnownAndEstimatedUsd.toString()).toBe("0.01");
  });
});

describe("performance", () => {
  it("max drawdown", () => {
    expect(maxDrawdown([D("100"), D("120"), D("90"), D("130"), D("117")]).toString()).toBe("0.25");
    expect(maxDrawdown([]).toString()).toBe("0");
  });
  it("trade stats", () => {
    const s = tradeStats([D("10"), D("-5"), D("20"), D("-5")]);
    expect(s.winRate!.toString()).toBe("0.5");
    expect(s.profitFactor!.toString()).toBe("3");
    expect(s.averageWin!.toString()).toBe("15");
    expect(s.averageLoss!.toString()).toBe("-5");
    expect(s.netPnl.toString()).toBe("20");
    expect(tradeStats([]).winRate).toBeNull();
    expect(tradeStats([D("1")]).profitFactor).toBeNull();
  });
  it("total return", () => {
    expect(totalReturn(D("10000"), D("10500"))!.toString()).toBe("0.05");
    expect(totalReturn(D("0"), D("1"))).toBeNull();
  });
});
