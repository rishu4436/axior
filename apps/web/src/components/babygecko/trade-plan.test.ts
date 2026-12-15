import { describe, expect, it } from "vitest";
import { assessPlan, type PlanInput } from "./trade-plan";
import { projection } from "../trade/chart-model";
import { addSetup, outcome, reconcile, replay, snapshot, totals } from "./setup-history";
function signalBars(end: number) {
  const candles = Array.from({ length: 60 }, (_, i) => {
    const close = 95 + i * 0.09;
    return {
      time: end - (61 - i) * 900,
      open: close - 0.03,
      close,
      high: i === 41 ? 107 : close + 0.25,
      low: i === 54 ? 99.25 : close - 0.25,
      volume: 10000,
    };
  });
  candles.push({ time: end - 900, open: 100, close: 101, high: 101.2, low: 99.3, volume: 18000 });
  return candles;
}
const end = 1711929600;
function data() {
  const now = (end + 3) * 1000;
  const bars = signalBars(end);
  const input: PlanInput = {
    data: { coinId: "solana", source: "onchain", granularity: "15m", seconds: 900, candles: bars },
    fetchedAt: now,
    now,
    stale: false,
    capital: 1000,
    riskPct: 1,
    futures: false,
  };
  return { bars, input };
}
describe("BabyGecko setup history", () => {
  const { input, bars } = data();
  const row = snapshot(input.data!, false, assessPlan(input), input.now)!;
  const follow = (low: number, high: number) => ({
    ...input.data!,
    candles: [...bars, { time: end, open: 101, close: 101, low, high, volume: 8000 }],
  });
  it("deduplicates rechecks and scores only the next closed candle in the original market", () => {
    const rows = [row];
    expect(addSetup(rows, { ...row, target: 110 })).toBe(rows);
    const hit = follow(100, 108);
    expect(reconcile(rows, hit, true, row.end)).toBe(rows);
    expect(reconcile(rows, hit, false, row.end - 1)).toBe(rows);
    const scored = reconcile(rows, hit, false, row.end);
    expect(scored[0]?.outcome).toBe("target");
    expect(reconcile(scored, follow(95, 101), false, row.end)).toBe(scored);
  });
  it("includes expirations and keeps ambiguous, pending and missing bars out of the denominator", () => {
    const rows = [follow(100, 108), follow(98, 102), follow(100, 102), follow(98, 108), input.data!]
      .map(feed => ({ ...row, outcome: outcome(row, feed, row.end) }));
    expect(totals([...rows, row])).toEqual({
      pending: 1, missing: 1, ambiguous: 1, invalidated: 1, expired: 1, target: 1, scored: 3, hitRate: 1 / 3,
    });
    expect(reconcile(rows, follow(100, 108), false, row.end).at(-1)?.outcome).toBe("target");
  });
  it("holds out the scoring candle and keeps stale snapshots out of historical replay", () => {
    const args = { ...input, fetchedAt: row.end, now: row.end, data: follow(100, 108) };
    const hit = replay(args).rows[0];
    expect(hit).toMatchObject({ entry: row.entry, stop: row.stop, target: row.target, outcome: "target" });
    expect(replay({ ...args, data: follow(98, 102) }).rows[0]).toEqual({ ...hit, outcome: "invalidated" });
    expect(replay({ ...args, stale: true }).rows).toEqual([]);
    expect(replay({ ...args, fetchedAt: row.end - 1 }).rows).toEqual([]);
    const flat = args.data.candles.map(b => ({ ...b, open: b.close }));
    const filtered = replay({ ...args, data: { ...args.data, candles: flat } });
    expect(filtered.rows).toHaveLength(0);
    expect(filtered.failures.get("Direction")).toBe(1);
  });
});
describe("BabyGecko setup rules", () => {
  it("derives each level from confirmed pivots and caps modeled loss", () => {
    const { input } = data();
    const result = assessPlan(input);
    expect(result.state, JSON.stringify(result)).toBe("ready");
    const p = result.plan!;
    expect(p.entry).toBe(101);
    expect(p.stop).toBeLessThan(99.25);
    expect(p.target).toBeLessThan(107);
    expect(p.target).toBeGreaterThan(106);
    expect(result.why.map((x) => x.label)).toEqual(["Entry", "Stop", "Target", "Size"]);
    const costs = projection(p)!;
    expect(costs.ratio).toBeGreaterThanOrEqual(1.5);
    expect(costs.loss).toBeLessThanOrEqual(10);
    expect(costs.loss).toBeGreaterThan(9.99);
    expect(assessPlan({ ...input, riskPct: 100 }).plan!.size * 1.001).toBeLessThanOrEqual(1000);
  });
  it("permits the mirrored rejection only for a futures chart", () => {
    const { input, bars } = data();
    for (const b of bars) Object.assign(b, { open: 200 - b.open, high: 200 - b.low, low: 200 - b.high, close: 200 - b.close });
    expect(assessPlan(input).state).toBe("wait");
    const p = assessPlan({ ...input, futures: true }).plan!;
    expect(p.short).toBe(true);
    expect(p.target).toBeLessThan(p.entry);
    expect(p.stop).toBeGreaterThan(p.entry);
  });
  it("does not treat an incomplete or cached candle as a new signal", () => {
    const { input, bars } = data();
    const current = { time: end, open: 101, high: 101.1, low: 100.9, close: 101.04, volume: 1 };
    bars.push(current);
    expect(assessPlan(input).plan?.entry).toBe(101);
    current.low = 97;
    expect(assessPlan(input).plan).toBeUndefined();
    input.now = (end + 901) * 1000;
    input.fetchedAt = (end + 890) * 1000;
    expect(assessPlan(input).state).toBe("unavailable");
  });
  it("rejects stale, missing, gapped and invalid history", () => {
    const { input, bars } = data();
    for (const changed of [
      { stale: true },
      { fetchedAt: undefined },
      { fetchedAt: input.now - 300001 },
      { fetchedAt: input.now + 11000 },
      { data: undefined },
    ])
      expect(assessPlan({ ...input, ...changed }).state).toBe("unavailable");
    bars[1]!.time--;
    expect(assessPlan(input).state).toBe("unavailable");
    expect(assessPlan(input).headline).toContain("1 of 61 required candles missing");
    bars[1]!.time++;
    bars[0]!.low = NaN;
    expect(assessPlan(input).state).toBe("unavailable");
    bars.shift();
    expect(assessPlan(input).state).toBe("unavailable");
  });
  it("does not invent volume from prices or generate on weak participation", () => {
    const { input, bars } = data();
    bars.at(-1)!.volume = 8000;
    expect(assessPlan(input).next).toContain("0.80×");
    expect(assessPlan(input).checks.find((x) => !x.pass)?.label).toBe("Participation");
    input.data!.candles = bars.map(({ time, open, high, low, close }) => ({ time, open, high, low, close }));
    expect(assessPlan(input).state).toBe("unavailable");
  });
  it("rejects poor net reward and an unconfirmed target", () => {
    const { input, bars } = data();
    bars[41]!.high = 102;
    expect(assessPlan(input).checks.at(-1)).toMatchObject({ pass: false, label: "After costs" });
    bars[41]!.high = bars[41]!.close + 0.25;
    expect(assessPlan(input).plan).toBeUndefined();
  });
  it("retires broken levels and requires a second test", () => {
    const { input, bars } = data();
    bars[54]!.low = 99.6;
    expect(assessPlan(input).plan).toBeUndefined();
    bars[54]!.low = 99.25;
    bars[58]!.close = 99.15;
    bars[58]!.low = 99;
    expect(assessPlan(input).plan).toBeUndefined();
  });
});
