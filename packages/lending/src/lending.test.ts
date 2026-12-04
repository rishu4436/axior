import { describe, expect, it } from "vitest";
import { Dec } from "@axior/financial-engine";
import vaults from "./__fixtures__/jl-vaults.json" with { type: "json" };
import earn from "./__fixtures__/jl-earn.json" with { type: "json" };
import kx from "./__fixtures__/kamino-xstocks-reserves.json" with { type: "json" };
import kc from "./__fixtures__/kamino-collateral.json" with { type: "json" };
import { normalizeVaults, normalizeEarn, normalizeKamino, KAMINO_MARKETS, validateOperate, MIN_I128, borrowCapacity, apyToApr } from "./index";

const NVDAX = "Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

describe("Jupiter Lend normalization (captured live response)", () => {
  const b = normalizeVaults(vaults, 0);
  it("parses every vault and converts per-mille LTV and bps rates", () => {
    expect(b.length).toBe((vaults as unknown[]).length);
    const v80 = b.find((v) => v.id === "80")!;
    expect(v80.collateral.mint).toBe(NVDAX);
    expect(v80.debt.mint).toBe(USDC);
    expect(v80.maxLtv).toBeCloseTo(0.65, 10);
    expect(v80.liquidationThreshold).toBeCloseTo(0.75, 10);
    const raw = (vaults as any[]).find((v) => v.id === 80);
    expect(v80.borrowRate).toBeCloseTo(Number(raw.borrowRate) / 10_000, 12);
    expect(v80.rateKind).toBe("APR");
    expect(v80.borrowableAtomic).toBe(raw.borrowable);
  });
  it("every vault has maxLtv < liquidationThreshold <= 1", () => {
    for (const v of b) {
      expect(v.maxLtv).toBeGreaterThan(0);
      expect(v.maxLtv).toBeLessThan(v.liquidationThreshold!);
      expect(v.liquidationThreshold!).toBeLessThanOrEqual(1);
    }
  });
  it("lists xStock collateral vaults (TSLAx, SPYx, QQQx, NVDAx)", () => {
    const syms = new Set(b.filter((v) => v.debt.symbol === "USDC").map((v) => v.collateral.symbol));
    for (const s of ["TSLAx", "SPYx", "QQQx", "NVDAx"]) expect(syms.has(s)).toBe(true);
  });
  it("normalizes Earn markets with share tokens", () => {
    const e = normalizeEarn(earn, 0);
    const usdc = e.find((m) => m.asset.mint === USDC)!;
    expect(usdc.shareToken?.symbol).toBe("jlUSDC");
    expect(usdc.totalRate).toBeCloseTo(usdc.supplyRate! + usdc.rewardsRate!, 9);
  });
  it("rejects malformed responses instead of inventing values", () => {
    expect(() => normalizeVaults([{ id: 1 }], 0)).toThrow();
  });
});

describe("Kamino normalization (captured live response)", () => {
  const k = normalizeKamino(KAMINO_MARKETS.xstocks, kx, kc, 0);
  it("pairs xStock collateral with borrow reserves and keeps APY labelled", () => {
    const spy = k.borrow.find((m) => m.collateral.symbol === "SPYx" && m.debt.symbol === "USDC");
    expect(spy).toBeTruthy();
    expect(spy!.rateKind).toBe("APY");
    expect(spy!.liquidationThreshold!).toBeGreaterThan(spy!.maxLtv);
    expect(spy!.collateral.decimals).toBeNull(); // not exposed by this endpoint → unknown, never guessed
  });
  it("only includes terms for the requested market", () => {
    for (const m of k.borrow) expect(m.market).toBe(KAMINO_MARKETS.xstocks);
  });
});

describe("operate validation", () => {
  const signer = "3n3tJ2v7nmrN7pXfDsT3A2z7kQvMdnVYKS1vBWtA9xUe";
  it("accepts the documented repay-all/withdraw-all sentinel", () => {
    expect(() => validateOperate({ vaultId: 80, positionId: 12, signer, colAmount: MIN_I128, debtAmount: MIN_I128 })).not.toThrow();
  });
  it("rejects no-op, fractional and bad signer", () => {
    expect(() => validateOperate({ vaultId: 80, positionId: 0, signer, colAmount: "0", debtAmount: "0" })).toThrow();
    expect(() => validateOperate({ vaultId: 80, positionId: 0, signer, colAmount: "1.5", debtAmount: "0" })).toThrow();
    expect(() => validateOperate({ vaultId: 80, positionId: 0, signer: "0xabc", colAmount: "1", debtAmount: "0" })).toThrow();
  });
});

describe("borrow capacity math (fixed point)", () => {
  it("computes capacity, LTV, health and liquidation price exactly", () => {
    const r = borrowCapacity({ collateralQty: Dec.from("2"), collateralPrice: Dec.from("150"), debtQty: Dec.from("100"), debtPrice: Dec.from("1"), maxLtv: Dec.from("0.65"), liquidationThreshold: Dec.from("0.75") });
    expect(r.collateralUsd.toString()).toBe("300");
    expect(r.maxDebtUsd.toString()).toBe("195");
    expect(r.remainingCapacityUsd.toString()).toBe("95");
    expect(r.ltv!.toString(6)).toBe("0.333333");
    expect(r.health!.toString()).toBe("2.25");
    expect(r.liquidationPrice!.toString(6)).toBe("66.666667");
    expect(r.distanceToLiquidation!.toString(6)).toBe("0.555556");
  });
  it("never reports negative capacity", () => {
    const r = borrowCapacity({ collateralQty: Dec.from("1"), collateralPrice: Dec.from("100"), debtQty: Dec.from("90"), debtPrice: Dec.from("1"), maxLtv: Dec.from("0.65"), liquidationThreshold: Dec.from("0.75") });
    expect(r.remainingCapacityUsd.isZero()).toBe(true);
    expect(r.health!.toString(4)).toBe("0.8333");
  });
  it("APY→APR is below APY for positive rates", () => {
    expect(apyToApr(0.05)).toBeLessThan(0.05);
    expect(apyToApr(0.05)).toBeCloseTo(Math.log(1.05), 4);
  });
});
