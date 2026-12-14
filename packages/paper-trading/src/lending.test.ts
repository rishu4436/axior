import { describe, expect, it } from "vitest";
import { Dec } from "@axior/financial-engine";
import { accruePerpBorrow, createDemoAccount, openPerp, spotMarketOrder, valueAccount, type DemoAccount } from "./engine";
import { accrueLoan, closeLoan, leveragedBuy, loanLiquidationPrice, onLoanPriceTick, openLoan, repayLoan, type LoanMarketSnapshot } from "./lending";

const T0 = 1_800_000_000_000;
const H = 3_600_000;
const D = (s: string) => Dec.from(s);
const tick = (price: string, at = T0, assetId = "sol") => ({ assetId, price, observedAt: at, source: "test" });
// Snapshot shaped like Jupiter Lend vault #1 (SOL/USDC) on 2026-12-04: max LTV 80%, LT 85%, borrow 4.68%, supply 3.46%.
const mkt: LoanMarketSnapshot = { source: "jupiter-lend vault #1 (test snapshot)", maxLtv: "0.8", liquidationThreshold: "0.85", borrowApr: "0.0468", supplyApr: "0.0346", snapshotAt: T0 };
const ledgerReplays = (a: DemoAccount) => {
  const replay = a.ledger.reduce((s, e) => s.add(D(e.cashDelta)), Dec.ZERO);
  expect(replay.toString()).toBe(D(a.cash).toString());
  expect(D(a.cash).isNegative()).toBe(false);
};

describe("demo perps: Jupiter-style hourly borrow accrual", () => {
  it("charges notional × hourly rate × hours to margin with a ledger entry; no cash moves", () => {
    let a = createDemoAccount("d", "10000", T0);
    a = openPerp(a, { clientOrderId: "p", assetId: "sol", symbol: "SOL", side: "LONG", collateral: "100", leverage: "10", tick: tick("100"), feeBps: 6, slippageBps: 0, maintenanceMarginRate: "0.005", maxLeverage: "20" }, T0);
    const cash = a.cash;
    a = accruePerpBorrow(a, "pos_1", "0.000015", T0 + 2 * H, "jupiter-perps SOL custody");
    const p = a.perps[0]!;
    // 1000 notional × 0.000015 × 2h = 0.03
    expect(p.borrowFeesAccrued).toBe("0.03");
    expect(p.fundingAccrued).toBe("-0.03");
    expect(a.cash).toBe(cash);
    expect(a.ledger.at(-1)!.type).toBe("BORROW_FEE");
    // accruing again for the same instant is a no-op; next window is from the last accrual
    expect(accruePerpBorrow(a, "pos_1", "0.000015", T0 + 2 * H, "x")).toBe(a);
    a = accruePerpBorrow(a, "pos_1", "0.00003", T0 + 3 * H, "x");
    expect(a.perps[0]!.borrowFeesAccrued).toBe("0.06");
    ledgerReplays(a);
  });
});

describe("demo lending, borrowing and leveraged spot", () => {
  const funded = () => spotMarketOrder(createDemoAccount("d", "10000", T0), { clientOrderId: "b", side: "BUY", assetId: "sol", symbol: "SOL", quantity: "10", tick: tick("100"), feeBps: 0, slippageBps: 0 }, T0);

  it("open → accrue → repay → close with exact interest, in-kind yield and a replayable ledger", () => {
    let a = openLoan(funded(), { clientOrderId: "l", collateralAssetId: "sol", collateralSymbol: "SOL", collateralQty: "10", borrowUsd: "500", tick: tick("100"), market: mkt }, T0);
    expect(a.spot.sol!.quantity).toBe("0");
    expect(a.cash).toBe("9500"); // 10000 − 1000 spent + 500 borrowed
    expect(() => openLoan(a, { clientOrderId: "l2", collateralAssetId: "sol", collateralSymbol: "SOL", collateralQty: "1", borrowUsd: "1", tick: tick("100"), market: mkt }, T0)).toThrow(/Insufficient/);
    const Y = 31_536_000_000;
    a = accrueLoan(a, "loan_2", T0 + Y / 2);
    const l = a.loans![0]!;
    expect(D(l.interestAccrued).toString(2)).toBe("11.70"); // 500 × 4.68% × 0.5y
    expect(D(l.yieldAccruedQty).toString(3)).toBe("0.173"); // 10 × 3.46% × 0.5y
    a = repayLoan(a, "loan_2", "100", T0 + Y / 2);
    expect(D(a.loans![0]!.debtUsd).toString(2)).toBe("411.70");
    a = closeLoan(a, "loan_2", T0 + Y / 2);
    expect(a.loans![0]!.status).toBe("CLOSED");
    expect(D(a.spot.sol!.quantity).toString(3)).toBe("10.173");
    expect(D(a.cash).toString(2)).toBe("8988.30"); // 9500 − 511.70 repaid
    ledgerReplays(a);
  });

  it("rejects borrowing above max LTV", () => {
    expect(() => openLoan(funded(), { clientOrderId: "l", collateralAssetId: "sol", collateralSymbol: "SOL", collateralQty: "10", borrowUsd: "801", tick: tick("100"), market: mkt }, T0)).toThrow(/exceeds max/);
  });

  it("charges simple interest and in-kind yield independently of polling frequency", () => {
    const start = openLoan(funded(), { clientOrderId: "loan", collateralAssetId: "sol", collateralSymbol: "SOL", collateralQty: "10", borrowUsd: "500", tick: tick("100"), market: mkt }, T0);
    const year = 365 * 24 * H;
    for (const count of [1, 2, 365]) {
      let a = start;
      for (let i = 1; i <= count; i++) a = accrueLoan(a, "loan_2", T0 + i * year / count);
      expect(a.loans![0]).toMatchObject({ debtUsd: "523.4", interestAccrued: "23.4", collateralQty: "10.346", yieldAccruedQty: "0.346" });
    }
    const mid = T0 + year / 2;
    const paid = repayLoan(start, "loan_2", "100", mid); // $11.70 interest + $88.30 principal
    expect(paid.loans![0]!.principalUsd).toBe("411.7");
    const end = accrueLoan(paid, "loan_2", T0 + year);
    expect(end.loans![0]).toMatchObject({ debtUsd: "421.33378", collateralQty: "10.346" });
    expect(accrueLoan(accrueLoan(paid, "loan_2", mid + 12345), "loan_2", T0 + year).loans).toEqual(end.loans);
    const partial = repayLoan(start, "loan_2", "1", mid);
    expect(accrueLoan(partial, "loan_2", T0 + year).loans![0]!.debtUsd).toBe("522.4");
  });

  it("uses the actual filled collateral at the mark when checking max LTV", () => {
    const order = { clientOrderId: "lev", assetId: "sol", symbol: "SOL", equityUsd: "1000", leverage: "5", tick: tick("100"), feeBps: 10, slippageBps: 10, market: mkt };
    const a = createDemoAccount("d", "10000", T0);
    expect(() => leveragedBuy(a, order, T0)).toThrow(/max LTV/);
    expect(leveragedBuy(a, { ...order, slippageBps: 0 }, T0).loans![0]!.collateralQty).toBe("50");
  });

  it("leveraged buy: 3× on 1,000 borrows 2,000, locks all bought SOL; equity marks correctly", () => {
    let a = leveragedBuy(createDemoAccount("d", "10000", T0), { clientOrderId: "x", assetId: "sol", symbol: "SOL", equityUsd: "1000", leverage: "3", tick: tick("100"), feeBps: 10, slippageBps: 0, market: mkt }, T0);
    const l = a.loans![0]!;
    expect(l.debtUsd).toBe("2000");
    expect(l.collateralQty).toBe("30");
    expect(a.spot.sol!.quantity).toBe("0");
    expect(D(a.cash).toString(2)).toBe("8997.00"); // 10000 + 2000 − 3000 − 3 fee
    const v = valueAccount(a, { sol: "110" });
    expect(v.loanCollateral.toString(2)).toBe("3300.00");
    expect(v.equity.toString(2)).toBe("10297.00"); // 8997 + 3300 − 2000
    expect(() => leveragedBuy(a, { clientOrderId: "y", assetId: "sol", symbol: "SOL", equityUsd: "100", leverage: "6", tick: tick("100"), feeBps: 0, slippageBps: 0, market: mkt }, T0)).toThrow(/max/);
    ledgerReplays(a);
  });

  it("liquidates only on a later tick at/over the threshold; penalty and remainder are exact", () => {
    let a = leveragedBuy(createDemoAccount("d", "10000", T0), { clientOrderId: "x", assetId: "sol", symbol: "SOL", equityUsd: "1000", leverage: "4", tick: tick("100"), feeBps: 0, slippageBps: 0, market: mkt }, T0);
    const liq = loanLiquidationPrice(a.loans![0]!)!; // 3000 / (40 × 0.85) = 88.235…
    expect(liq.toString(3)).toBe("88.235");
    expect(onLoanPriceTick(a, tick("80", T0)).loans![0]!.status).toBe("OPEN"); // same-instant tick ignored
    a = onLoanPriceTick(a, tick("88.5", T0 + 1000));
    expect(a.loans![0]!.status).toBe("OPEN");
    a = onLoanPriceTick(a, tick("88", T0 + 2000));
    const l = a.loans![0]!;
    expect(l.status).toBe("LIQUIDATED");
    // value 40 × 88 = 3520; owed ≈ 3000.00…(interest over 2 s) × 1.01 → remainder ≈ 489.99
    expect(D(a.cash).sub("9000").toString(1)).toBe("490.0");
    ledgerReplays(a);
  });
});
