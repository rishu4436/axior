import { describe, expect, it } from "vitest";
import { Dec } from "@axior/financial-engine";
import { createDemoAccount, spotMarketOrder, type DemoAccount } from "../../paper-trading/src/engine";
import { benchmarkFor, buildReport, dailyClosesFromMarketChart, metricsOf, missingDays, planDemoOrders, presets, runBacktest, type Bar, type BacktestInput } from "./index";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);
const bars = (closes: number[]): Bar[] => closes.map((close, i) => ({ t: T0 + i * DAY, close }));
// deterministic pseudo-random walk (no Math.random: reproducible)
function walk(n: number, seed = 7, start = 100): number[] {
  let x = seed, p = start;
  const out: number[] = [];
  for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) % 2 ** 31; p = Math.max(1, p * (1 + ((x / 2 ** 31) - 0.5) * 0.08)); out.push(Math.round(p * 100) / 100); }
  return out;
}
const always = { left: { kind: "price" as const }, cmp: "gt" as const, right: { kind: "const" as const, value: 0 } };
const never = { left: { kind: "price" as const }, cmp: "lt" as const, right: { kind: "const" as const, value: 0 } };

describe("backtest timing and look-ahead", () => {
  it("every fill executes on the bar after its decision", () => {
    const r = runBacktest({ strategy: presets("A", [])["trend"]!, series: { A: bars(walk(300)) }, initialCash: "10000", costs: { feeBps: 10, slippageBps: 10 } });
    expect(r.fills.length).toBeGreaterThan(2);
    for (const f of r.fills) expect(f.decidedAt).toBe(f.bar - 1);
  });

  it("changing future prices never changes past decisions, fills or equity", () => {
    const base = walk(300);
    for (const k of [80, 150, 240]) {
      const altered = base.map((p, i) => (i > k ? p * (i % 2 ? 3 : 0.2) : p));
      for (const name of ["trend", "meanReversion", "bollinger"]) {
        const s = presets("A", [])[name]!;
        const a = runBacktest({ strategy: s, series: { A: bars(base) }, initialCash: "10000", costs: { feeBps: 10, slippageBps: 10 } });
        const b = runBacktest({ strategy: s, series: { A: bars(altered) }, initialCash: "10000", costs: { feeBps: 10, slippageBps: 10 } });
        expect(b.fills.filter((f) => f.bar <= k)).toEqual(a.fills.filter((f) => f.bar <= k));
        expect(b.equity.slice(0, k + 1)).toEqual(a.equity.slice(0, k + 1));
      }
    }
  });

  it("the last bar's decision is reported as a pending signal and never filled", () => {
    const r = runBacktest({ strategy: { kind: "rules", name: "x", asset: "A", allocation: 1, entry: [always], exit: [never] }, series: { A: bars([10, 11]) }, initialCash: "100", costs: { feeBps: 0, slippageBps: 0 } });
    expect(r.fills.map((f) => f.bar)).toEqual([1]);
    expect(r.pendingSignal).toBeNull(); // already long, exit never true
    const r2 = runBacktest({ strategy: { kind: "dca", name: "d", asset: "A", everyBars: 1, amountUsd: "10" }, series: { A: bars([10, 11, 12]) }, initialCash: "100", costs: { feeBps: 0, slippageBps: 0 } });
    expect(r2.fills).toHaveLength(2);
    expect(r2.pendingSignal).toMatchObject({ kind: "buyUsd", usd: "10" });
  });
});

describe("exact accounting after fees and slippage", () => {
  it("reproduces a hand-computed fill to the last digit", () => {
    const r = runBacktest({ strategy: { kind: "rules", name: "x", asset: "A", allocation: 1, entry: [always], exit: [never] }, series: { A: bars([100, 110, 121]) }, initialCash: "1000", costs: { feeBps: 10, slippageBps: 50 } });
    const px = Dec.from("110").mul(Dec.from("1.005"), "CEIL"); // 110.55
    const fee = Dec.from("1000").mul(Dec.from("0.001"), "CEIL"); // 1
    const q = Dec.from("1000").sub(fee).div(px, "FLOOR").round(9, "FLOOR");
    const cash = Dec.from("1000").sub(q.mul(px)).sub(fee);
    expect(r.fills[0]).toMatchObject({ bar: 1, side: "BUY", fillPrice: px.toString(), quantity: q.toString(9), fee: fee.toString() });
    expect(r.fills[0]!.slippageCost).toBe(q.mul(Dec.from("0.55")).toString());
    expect(r.equity[2]!.equity).toBe(cash.add(q.mul(Dec.from("121"))).toString());
    expect(Dec.from(r.equity[2]!.cash).isNegative()).toBe(false);
  });

  it("cash identity holds over a long multi-asset rebalance run; cash never negative", () => {
    const input: BacktestInput = { strategy: presets("A", ["B"])["rebalance"]!, series: { A: bars(walk(365, 3)), B: bars(walk(365, 11, 50)) }, initialCash: "10000", costs: { feeBps: 20, slippageBps: 15 } };
    const r = runBacktest(input);
    let cash = Dec.from("10000");
    for (const f of r.fills) cash = f.side === "BUY" ? cash.sub(Dec.from(f.notional)).sub(Dec.from(f.fee)) : cash.add(Dec.from(f.notional)).sub(Dec.from(f.fee));
    expect(cash.toString()).toBe(r.equity[r.equity.length - 1]!.cash);
    for (const e of r.equity) expect(Dec.from(e.cash).isNegative()).toBe(false);
    const fees = r.fills.reduce((s, f) => s.add(Dec.from(f.fee)), Dec.ZERO);
    expect(fees.toString()).toBe(r.totals.fees);
  });

  it("costs strictly reduce the result versus a frictionless run", () => {
    const series = { A: bars(walk(365)) };
    const s = presets("A", [])["trend"]!;
    const free = runBacktest({ strategy: s, series, initialCash: "10000", costs: { feeBps: 0, slippageBps: 0 } });
    const paid = runBacktest({ strategy: s, series, initialCash: "10000", costs: { feeBps: 30, slippageBps: 20 } });
    expect(Dec.from(paid.equity.at(-1)!.equity).lt(Dec.from(free.equity.at(-1)!.equity))).toBe(true);
  });

  it("DCA spends a fixed amount on schedule until cash runs out", () => {
    const r = runBacktest({ strategy: { kind: "dca", name: "d", asset: "A", everyBars: 7, amountUsd: "100" }, series: { A: bars(walk(100)) }, initialCash: "500", costs: { feeBps: 10, slippageBps: 0 } });
    expect(r.fills.length).toBe(5);
    expect(r.fills.map((f) => f.bar)).toEqual([1, 8, 15, 22, 29]);
  });
});

describe("report", () => {
  it("metrics on a known curve; split is chronological; benchmark uses the same costs", () => {
    const input: BacktestInput = { strategy: { kind: "rules", name: "x", asset: "A", allocation: 1, entry: [always], exit: [never] }, series: { A: bars([100, 100, 120, 90, 135]) }, initialCash: "1000", costs: { feeBps: 0, slippageBps: 0 } };
    const r = runBacktest(input);
    const m = metricsOf(r);
    expect(m.maxDrawdown).toBeCloseTo(0.25, 12);
    expect(m.totalReturn).toBeCloseTo(0.35, 12);
    expect(m.cagr).toBeNull(); // < 30 days
    const rep = buildReport(r, benchmarkFor(input), 0.5);
    expect(rep.splitBar).toBe(2);
    expect(rep.benchmark.totalReturn).toBeCloseTo(0.35, 12);
    const flat = metricsOf(runBacktest({ ...input, series: { A: bars([5, 5, 5]) } }));
    expect(flat.sharpe).toBeNull();
  });
});

describe("data normalisation", () => {
  it("keeps one midnight sample per day as the previous day's close and drops the intraday tail", () => {
    const d = (n: number, h = 0) => T0 + n * DAY + h * 3_600_000;
    const b = dailyClosesFromMarketChart([[d(0), 1], [d(1), 2], [d(1, 0.01), 2.5], [d(2), 3], [d(2, 13), 9]], d(2, 13));
    expect(b).toEqual([{ t: d(-1), close: 1 }, { t: d(0), close: 2 }, { t: d(1), close: 3 }]);
    expect(missingDays([{ t: d(0), close: 1 }, { t: d(3), close: 1 }])).toEqual([d(1), d(2)]);
  });
});

describe("demo plan", () => {
  const fill = (account: DemoAccount, plan: ReturnType<typeof planDemoOrders>, marks: Record<string, number>) =>
    plan.reduce((a, o, i) => spotMarketOrder(a, {
      ...o, clientOrderId: `plan-${i}`, assetId: o.asset, symbol: o.asset, feeBps: 10, slippageBps: 10,
      tick: { assetId: o.asset, price: String(marks[o.asset]), observedAt: T0, source: "test" },
    }, T0), account);

  it("enter respects cash plus fee/slippage headroom; exit sells the holding; target sells before buying", () => {
    const enter = planDemoOrders({ kind: "enter", asset: "A", fraction: 1, reason: "" }, {}, "1000", { A: 100 }, 10, 10);
    expect(enter).toEqual([{ asset: "A", side: "BUY", quantity: "9.980029", estUsd: "998.00" }]);
    const result = fill(createDemoAccount("d", "1000", T0), enter, { A: 100 });
    expect(Dec.from(result.cash).gte("0")).toBe(true);
    expect(Dec.from(result.cash).lt("0.000101")).toBe(true);
    expect(planDemoOrders({ kind: "exit", asset: "A", reason: "" }, { A: "2.5" }, "0", { A: 100 }, 0, 0)).toEqual([{ asset: "A", side: "SELL", quantity: "2.500000", estUsd: "250.00" }]);
    const t = planDemoOrders({ kind: "target", weights: { A: 0.5, B: 0.5 }, reason: "" }, { A: "10" }, "0", { A: 100, B: 50 }, 0, 0);
    expect(t.map((o) => `${o.side} ${o.asset} ${o.quantity}`)).toEqual(["SELL A 5.000000", "BUY B 10.000000"]);
    expect(() => planDemoOrders({ kind: "exit", asset: "A", reason: "" }, { A: "1" }, "0", {}, 0, 0)).toThrow(/No current price/);
  });

  it("executes the full rebalance using only sale proceeds after fees and slippage", () => {
    const start = spotMarketOrder(createDemoAccount("d", "1000", T0), {
      clientOrderId: "start", assetId: "A", symbol: "A", side: "BUY", quantity: "10", feeBps: 0, slippageBps: 0,
      tick: { assetId: "A", price: "100", observedAt: T0, source: "test" },
    }, T0);
    const marks = { A: 100, B: 50, C: 25 };
    const plan = planDemoOrders({ kind: "target", weights: { A: 0, B: 0.5, C: 0.5 }, reason: "" }, { A: "10" }, start.cash, marks, 10, 10);
    expect(plan.map((o) => o.side)).toEqual(["SELL", "BUY", "BUY"]);
    const result = fill(start, plan, marks);
    expect(result.spot.A!.quantity).toBe("0");
    expect(Dec.from(result.cash).gte("0")).toBe(true);
    expect(Dec.from(result.cash).lt("0.000026")).toBe(true);
  });
});
