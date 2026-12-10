import { describe, expect, it } from "vitest";
import { benchmarkFor, buildReport, explainBacktest, presets, runBacktest, type Bar } from "./index";

const DAY = 86_400_000, T0 = Date.UTC(2026, 0, 1);
const bars = (c: number[]): Bar[] => c.map((close, i) => ({ t: T0 + i * DAY, close }));
const ramp = (n: number) => Array.from({ length: n }, (_, i) => 100 + i);

describe("explainBacktest", () => {
  const input = { strategy: presets("sol", [])["trend"]!, series: { sol: bars(ramp(400)) }, initialCash: "10000", costs: { feeBps: 10, slippageBps: 10 } };
  const r = runBacktest(input), bench = benchmarkFor(input), rep = buildReport(r, bench);
  const ex = explainBacktest({ strategy: input.strategy, report: rep, costs: input.costs, initialCash: "10000", days: 365, missingDays: 0, symbol: (a) => a.toUpperCase() });
  it("states the rules, timing and costs from the strategy itself", () => {
    expect(ex.rules[0]).toContain("SOL daily closes");
    expect(ex.rules[1]).toContain("next bar's close plus 10 bps slippage and a 10 bps fee");
  });
  it("reports numbers that match the report exactly", () => {
    expect(ex.results[0]).toContain(`(${rep.full.totalReturn > 0 ? "+" : ""}${(rep.full.totalReturn * 100).toFixed(2)}%)`);
    expect(ex.results[0]).toContain(`buy-and-hold ${rep.benchmark.totalReturn > 0 ? "+" : ""}${(rep.benchmark.totalReturn * 100).toFixed(2)}%`);
  });
  it("flags small samples and data limits instead of praising a result", () => {
    expect(ex.cautions.some((c) => /too few to tell skill from chance/.test(c))).toBe(true); // a monotonic ramp → one long trade
    expect(ex.cautions.at(-1)).toContain("Past results do not predict future returns");
    expect([...ex.rules, ...ex.results, ...ex.cautions].join(" ")).not.toMatch(/\b(you should|recommend|guaranteed|will (make|earn))\b/i);
  });
  it("mentions gaps and short windows when present", () => {
    const e2 = explainBacktest({ strategy: input.strategy, report: rep, costs: input.costs, initialCash: "10000", days: 180, missingDays: 3, symbol: (a) => a });
    expect(e2.cautions.join(" ")).toMatch(/3 missing day\(s\).*|Only 180 days/);
  });
});
