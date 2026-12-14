import { describe, expect, it } from "vitest";
import { Dec } from "@axior/financial-engine";
import {
  createDemoAccount, resetDemoAccount, spotMarketOrder, placeSpotLimit, cancelOrder, onPriceTick, openPerp, closePerp, applyFunding,
  valueAccount, perpLiquidationPrice, InsufficientBalanceError, DuplicateOrderError, DemoValidationError, type DemoAccount,
} from "./engine";

const T0 = 1_800_000_000_000;
const tick = (price: string, at = T0, assetId = "sol") => ({ assetId, price, observedAt: at, source: "test" });
const D = (s: string) => Dec.from(s);
const invariant = (a: DemoAccount) => {
  expect(D(a.cash).isNegative()).toBe(false);
  // ledger is a complete audit trail: replaying cash deltas reproduces the balance
  const replay = a.ledger.filter((e) => e.type !== "RESET").reduce((s, e) => s.add(D(e.cashDelta)), Dec.ZERO);
  if (!a.ledger.some((e) => e.type === "RESET")) expect(replay.toString()).toBe(D(a.cash).toString());
};

describe("demo account", () => {
  it("starts with 10,000 virtual USDC and an INITIAL_BALANCE ledger entry", () => {
    const a = createDemoAccount("d1", "10000", T0);
    expect(a.cash).toBe("10000");
    expect(a.ledger[0]!.type).toBe("INITIAL_BALANCE");
    expect(() => createDemoAccount("x", "0", T0)).toThrow(DemoValidationError);
  });
  it("reset records an auditable RESET event", () => {
    let a = createDemoAccount("d1", "10000", T0);
    a = spotMarketOrder(a, { clientOrderId: "c1", side: "BUY", assetId: "sol", symbol: "SOL", quantity: "1", tick: tick("100"), feeBps: 10, slippageBps: 0 }, T0);
    const r = resetDemoAccount(a, "50000", T0 + 1);
    expect(r.cash).toBe("50000");
    expect(r.spot).toEqual({});
    expect(r.ledger.some((e) => e.type === "RESET")).toBe(true);
    expect(r.ledger.length).toBe(a.ledger.length + 2);
  });
});

describe("spot", () => {
  it("market buy then sell: fees, slippage and realized PnL", () => {
    let a = createDemoAccount("d", "10000", T0);
    // buy 10 SOL @ ref 100 with 10bps slippage -> 100.1; gross 1001; fee 10bps = 1.001
    a = spotMarketOrder(a, { clientOrderId: "b1", side: "BUY", assetId: "sol", symbol: "SOL", quantity: "10", tick: tick("100"), feeBps: 10, slippageBps: 10 }, T0);
    expect(a.cash).toBe("8997.999");
    expect(a.spot.sol!.costBasis).toBe("1002.001");
    // sell 5 @ ref 110, 10bps slip -> 109.89; gross 549.45; fee 0.54945
    a = spotMarketOrder(a, { clientOrderId: "s1", side: "SELL", assetId: "sol", symbol: "SOL", quantity: "5", tick: tick("110", T0 + 1), feeBps: 10, slippageBps: 10 }, T0 + 1);
    // realized = 549.45 - 0.54945 - 501.0005 = 47.90005
    expect(a.fills[1]!.realizedPnl).toBe("47.90005");
    expect(a.cash).toBe("9546.89955");
    invariant(a);
  });
  it("rejects insufficient balance without mutating state", () => {
    const a = createDemoAccount("d", "100", T0);
    expect(() => spotMarketOrder(a, { clientOrderId: "b", side: "BUY", assetId: "sol", symbol: "SOL", quantity: "2", tick: tick("100"), feeBps: 0, slippageBps: 0 }, T0)).toThrow(InsufficientBalanceError);
    expect(a.cash).toBe("100");
    expect(() => spotMarketOrder(a, { clientOrderId: "s", side: "SELL", assetId: "sol", symbol: "SOL", quantity: "1", tick: tick("100"), feeBps: 0, slippageBps: 0 }, T0)).toThrow(InsufficientBalanceError);
  });
  it("rejects duplicate client order ids (no duplicate fills)", () => {
    let a = createDemoAccount("d", "1000", T0);
    const o = { clientOrderId: "same", side: "BUY" as const, assetId: "sol", symbol: "SOL", quantity: "1", tick: tick("100"), feeBps: 0, slippageBps: 0 };
    a = spotMarketOrder(a, o, T0);
    expect(() => spotMarketOrder(a, o, T0)).toThrow(DuplicateOrderError);
  });
  it("rejects a price tick for another asset", () => {
    const a = createDemoAccount("d", "1000", T0);
    expect(() => spotMarketOrder(a, { clientOrderId: "x", side: "BUY", assetId: "sol", symbol: "SOL", quantity: "1", tick: tick("1", T0, "bonk"), feeBps: 0, slippageBps: 0 }, T0)).toThrow(DemoValidationError);
  });
});

describe("limit orders", () => {
  it("reserves funds, does not fill on touch or on same-instant data, fills on strict cross", () => {
    let a = createDemoAccount("d", "1000", T0);
    a = placeSpotLimit(a, { clientOrderId: "l1", side: "BUY", assetId: "sol", symbol: "SOL", quantity: "2", limitPrice: "90", feeBps: 10 }, T0);
    expect(a.reservedCash).toBe("180.18");
    expect(a.cash).toBe("819.82");
    a = onPriceTick(a, tick("80", T0), 10); // same instant -> no fill (no look-ahead)
    expect(a.orders[0]!.status).toBe("OPEN");
    a = onPriceTick(a, tick("90", T0 + 1000), 10); // touch -> no fill
    expect(a.orders[0]!.status).toBe("OPEN");
    a = onPriceTick(a, tick("89.99", T0 + 2000), 10);
    expect(a.orders[0]!.status).toBe("FILLED");
    expect(a.orders[0]!.fillPrice).toBe("90");
    expect(a.reservedCash).toBe("0");
    expect(a.cash).toBe("819.82");
    expect(a.spot.sol!.quantity).toBe("2");
    invariant(a);
  });
  it("cancel releases the reservation", () => {
    let a = createDemoAccount("d", "1000", T0);
    a = placeSpotLimit(a, { clientOrderId: "l1", side: "BUY", assetId: "sol", symbol: "SOL", quantity: "1", limitPrice: "100", feeBps: 0 }, T0);
    a = cancelOrder(a, a.orders[0]!.id, T0 + 1);
    expect(a.cash).toBe("1000");
    expect(a.reservedCash).toBe("0");
    expect(() => cancelOrder(a, a.orders[0]!.id, T0 + 2)).toThrow();
  });
  it("sell limit reserves base quantity", () => {
    let a = createDemoAccount("d", "1000", T0);
    a = spotMarketOrder(a, { clientOrderId: "b", side: "BUY", assetId: "sol", symbol: "SOL", quantity: "1", tick: tick("100"), feeBps: 0, slippageBps: 0 }, T0);
    a = placeSpotLimit(a, { clientOrderId: "l", side: "SELL", assetId: "sol", symbol: "SOL", quantity: "1", limitPrice: "120", feeBps: 0 }, T0);
    expect(() => spotMarketOrder(a, { clientOrderId: "s", side: "SELL", assetId: "sol", symbol: "SOL", quantity: "1", tick: tick("100"), feeBps: 0, slippageBps: 0 }, T0)).toThrow(InsufficientBalanceError);
    a = onPriceTick(a, tick("121", T0 + 5), 0);
    expect(a.fills.at(-1)!.realizedPnl).toBe("20");
    expect(a.spot.sol!.quantity).toBe("0");
  });
});

describe("perpetuals (simulated)", () => {
  const base = { assetId: "sol", symbol: "SOL", feeBps: 6, slippageBps: 0, maintenanceMarginRate: "0.005", maxLeverage: "20" };
  it("opens a 5x long with margin lock and fee on notional", () => {
    let a = createDemoAccount("d", "1000", T0);
    a = openPerp(a, { ...base, clientOrderId: "p1", side: "LONG", collateral: "100", leverage: "5", tick: tick("100") }, T0);
    const p = a.perps[0]!;
    expect(p.size).toBe("5");
    expect(a.cash).toBe("899.7"); // 1000 - 100 margin - 0.3 fee (6bps of 500)
    // liq = (500 - 100) / (5 * 0.995) = 80.40201...
    expect(perpLiquidationPrice(p)!.toString(4)).toBe("80.4020");
  });
  it("closing realizes PnL net of both fees", () => {
    let a = createDemoAccount("d", "1000", T0);
    a = openPerp(a, { ...base, clientOrderId: "p1", side: "SHORT", collateral: "100", leverage: "2", tick: tick("100") }, T0);
    a = closePerp(a, a.perps[0]!.id, tick("90", T0 + 1), 6, 0);
    // pnl = 2 * 10 = 20; close fee = 2*90*0.0006 = 0.108; open fee = 0.12
    expect(a.perps[0]!.realizedPnl).toBe("19.772");
    expect(a.cash).toBe("1019.772");
    invariant(a);
  });
  it("records the manual close time separately from the mark timestamp", () => {
    const opened = openPerp(createDemoAccount("d", "1000", T0), { ...base, clientOrderId: "p", side: "LONG", collateral: "100", leverage: "2", tick: tick("100") }, T0 + 1);
    const closed = closePerp(opened, opened.perps[0]!.id, tick("100", T0), 6, 0, "MANUAL", T0 + 2);
    expect(closed.fills.at(-1)).toMatchObject({ at: T0 + 2, priceObservedAt: T0 });
    expect(closed.perps[0]!.closedAt).toBe(T0 + 2);
    expect(closed.ledger.at(-1)!.at).toBe(T0 + 2);
  });
  it("leverage limits and TP/SL validation", () => {
    const a = createDemoAccount("d", "1000", T0);
    expect(() => openPerp(a, { ...base, clientOrderId: "x", side: "LONG", collateral: "10", leverage: "25", tick: tick("100") }, T0)).toThrow(/Leverage/);
    expect(() => openPerp(a, { ...base, clientOrderId: "y", side: "LONG", collateral: "10", leverage: "2", tick: tick("100"), stopLoss: "105" }, T0)).toThrow(/Stop-loss/);
    expect(() => openPerp(a, { ...base, clientOrderId: "z", side: "SHORT", collateral: "10", leverage: "2", tick: tick("100"), takeProfit: "105" }, T0)).toThrow(/Take-profit/);
  });
  it("take-profit and stop-loss trigger on later ticks", () => {
    let a = createDemoAccount("d", "1000", T0);
    a = openPerp(a, { ...base, clientOrderId: "tp", side: "LONG", collateral: "100", leverage: "2", tick: tick("100"), takeProfit: "110", stopLoss: "95" }, T0);
    a = onPriceTick(a, tick("105", T0 + 1), 6);
    expect(a.perps[0]!.status).toBe("OPEN");
    a = onPriceTick(a, tick("110", T0 + 2), 6);
    expect(a.perps[0]!.status).toBe("CLOSED");
    expect(a.perps[0]!.exitPrice).toBe("110");
  });
  it("simulated liquidation forfeits collateral and is ledgered", () => {
    let a = createDemoAccount("d", "1000", T0);
    a = openPerp(a, { ...base, clientOrderId: "lq", side: "LONG", collateral: "100", leverage: "10", tick: tick("100") }, T0);
    a = onPriceTick(a, tick("91", T0 + 1), 6);
    expect(a.perps[0]!.status).toBe("OPEN");
    a = onPriceTick(a, tick("90", T0 + 2), 6); // liq ≈ 90.45
    expect(a.perps[0]!.status).toBe("LIQUIDATED");
    expect(a.ledger.at(-1)!.type).toBe("LIQUIDATION");
    expect(a.cash).toBe("899.4");
  });
  it("funding: positive rate debits longs' margin", () => {
    let a = createDemoAccount("d", "1000", T0);
    a = openPerp(a, { ...base, clientOrderId: "f", side: "LONG", collateral: "100", leverage: "10", tick: tick("100") }, T0);
    a = applyFunding(a, a.perps[0]!.id, "0.0001", "100", T0 + 1);
    expect(a.perps[0]!.fundingAccrued).toBe("-0.1");
    expect(a.ledger.at(-1)!.type).toBe("FUNDING");
  });
});

describe("valuation", () => {
  it("never values unpriced holdings at zero silently", () => {
    let a = createDemoAccount("d", "1000", T0);
    a = spotMarketOrder(a, { clientOrderId: "b", side: "BUY", assetId: "sol", symbol: "SOL", quantity: "1", tick: tick("100"), feeBps: 0, slippageBps: 0 }, T0);
    const v = valueAccount(a, {});
    expect(v.spotUnpriced).toEqual(["SOL"]);
    const v2 = valueAccount(a, { sol: "120" });
    expect(v2.equity.toString()).toBe("1020");
  });
});
