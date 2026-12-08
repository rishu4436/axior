import { describe, expect, it } from "vitest";
import { execRow, execSummary, execWindowDays, toCsv } from "./execution";

const base = { id: "f", at: 0, symbol: "SOL", label: "PAPER" as const };
describe("execution report (§11), hand-computed", () => {
  it("buy above reference: cost", () => {
    const r = execRow({ ...base, side: "BUY", quantity: 2, referencePrice: 100, fillPrice: 100.1, fee: 0.2 });
    expect(r.shortfallBps).toBeCloseTo(10, 9); expect(r.shortfallUsd).toBeCloseTo(0.2, 9); expect(r.totalCostUsd).toBeCloseTo(0.4, 9);
  });
  it("sell below reference: cost; favorable fill is negative", () => {
    expect(execRow({ ...base, side: "SELL", quantity: 1, referencePrice: 100, fillPrice: 99.9, fee: 0.1 }).shortfallBps).toBeCloseTo(10, 9);
    expect(execRow({ ...base, side: "BUY", quantity: 1, referencePrice: 100, fillPrice: 99.95, fee: 0 }).shortfallBps).toBeCloseTo(-5, 9);
  });
  it("fees excluded when unknown, missing benchmark omitted (never zero)", () => {
    const a = execRow({ ...base, side: "BUY", quantity: 1, referencePrice: null, fillPrice: 10, fee: 0.01 });
    expect(a.shortfallBps).toBeNull(); expect(a.missing).toEqual(["reference price"]);
    const b = execRow({ ...base, side: "BUY", quantity: 1, referencePrice: 10, fillPrice: 10.01, fee: null });
    expect(b.missing).toEqual(["fee"]); expect(b.totalCostUsd).toBeCloseTo(0.01, 9);
  });
  it("notional-weighted aggregate", () => {
    const s = execSummary([
      execRow({ ...base, id: "1", side: "BUY", quantity: 1, referencePrice: 100, fillPrice: 100.1, fee: 0.1 }), // 10 bps on $100.1
      execRow({ ...base, id: "2", side: "SELL", quantity: 3, referencePrice: 100, fillPrice: 99.8, fee: 0.3 }), // 20 bps on $299.4
      execRow({ ...base, id: "3", side: "BUY", quantity: 1, referencePrice: null, fillPrice: 5, fee: 0 }),
    ]);
    expect(s).toMatchObject({ count: 3, measured: 2, omitted: 1 });
    expect(s.weightedBps!).toBeCloseTo((10 * 100.1 + 20 * 299.4) / 399.5, 6);
    expect(s.worst!.id).toBe("2"); expect(s.feesUsd).toBeCloseTo(0.4, 9);
  });
  it("CSV escapes formulas and quotes", () => expect(toCsv(["a", "b"], [["=HYPERLINK(1)", 'x,"y"'], [-1, null]])).toBe(`a,b\n'=HYPERLINK(1),"x,""y"""\n-1,`));
  it("windows", () => { expect(execWindowDays("show my execution costs this week")).toBe(7); expect(execWindowDays("review my last swap")).toBeNull(); });
});

import { resolveIntent } from "./intent";
describe("execution report is not an execution request", () => {
  it("'review my last swap' does not trigger the read-only refusal", () => {
    const r = resolveIntent("review my last swap", {});
    expect(r.reasons).not.toContain("EXECUTION_NOT_SUPPORTED");
    expect(r.intents.map((i) => i.kind)).toContain("EXECUTION_REPORT");
    expect(resolveIntent("swap 2 SOL to USDC", {}).reasons).toContain("EXECUTION_NOT_SUPPORTED");
  });
});
