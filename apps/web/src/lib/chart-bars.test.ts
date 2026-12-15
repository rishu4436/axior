import { describe, expect, it } from "vitest";
import { chartBars, volumeStudies, isBar } from "./chart-bars";
import { projection, profile, keyLevels } from "../components/trade/chart-model";
import { benchmark, flowForMint } from "./market-flow";
import { createDemoAccount, spotMarketOrder } from "@axior/paper-trading";
const t = 1711929600; // Monday UTC
const row = (i: number, step = 60) => [t + i * step, 10 + i, 13 + i, 9 + i, 11 + i, 100 + i];
const now = (t + 86400 * 10) * 1000;
describe("terminal candles", () => {
  it("sorts, deduplicates, validates and rolls complete three-minute bars", () => {
    const data = chartBars([row(2), row(1), row(0), row(1), [t + 180, 10, 8, 9, 11, -1], row(4)], "3m", now);
    expect(data).toEqual([{ time: t, open: 10, high: 15, low: 9, close: 13, volume: 303 }]);
    expect(isBar("toString")).toBe(false);
  });
  it("rejects missing constituent bars and distinguishes forming candles", () => {
    expect(chartBars([row(0), row(2)], "3m", now)).toEqual([]);
    expect(chartBars([row(0), row(2)], "3m", (t + 18) * 1000)).toHaveLength(1);
    expect(chartBars([row(0, 900), row(1, 900)], "30m", now)[0]?.volume).toBe(201);
  });
  it("aligns a trading week to UTC Monday", () => {
    const week = Array.from({ length: 7 }, (_, i) => row(i, 86400));
    expect(chartBars(week, "1w", now)[0]).toMatchObject({ time: t, volume: 721, close: 17 });
    expect(chartBars(week.slice(1), "1w", now)).toHaveLength(0);
    expect(keyLevels(chartBars(week, "1d", now), 86400, t + 7 * 86400)).toContainEqual({ title: "Prev week high", price: 19 });
  });
  it("keeps the current bar out of the relative volume denominator", () => {
    const a = chartBars(
      Array.from({ length: 21 }, (_, i) => row(i)),
      "1m",
      now,
    );
    expect(volumeStudies(a).relative.at(-1)).toBeCloseTo(120 / 109.5);
    expect(volumeStudies(a, t + 60).vwap[0]).toBeNull();
    expect(volumeStudies(a, t + 60).vwap[1]).toBeCloseTo((14 + 10 + 12) / 3);
    expect(profile(a).some((x) => x.fraction === 1)).toBe(true);
  });
  it("does not substitute zero when volume is missing", () => {
    const b = { time: t, open: 10, high: 11, low: 9, close: 10 };
    expect(volumeStudies([b])).toEqual({ vwap: [null], relative: [null] });
    expect(profile([b])).toEqual([]);
  });
});
describe("decision tools", () => {
  it("accounts for adverse exit slippage and both fees for long and short", () => {
    const p = { entry: 100, target: 110, stop: 95, fee: 10, slip: 10, short: false, size: 1000 };
    const long = projection(p)!;
    expect(long.loss).toBeCloseTo(52.89905);
    expect(long.profit).toBeCloseTo(96.8011);
    expect(long.breakeven).toBeGreaterThan(100);
    expect(projection({ ...p, short: true })).toBeNull();
    const short = projection({ ...p, short: true, stop: 105, target: 90 })!;
    expect(short.loss).toBeGreaterThan(50);
    expect(short.profit).toBeLessThan(100);
    expect(short.breakeven).toBeLessThan(100);
  });
  it("blocks stale and future market fills before the ledger changes", () => {
    const acct = createDemoAccount("demo", "10000", now);
    for (const age of [120000, -10001])
      expect(() =>
        spotMarketOrder(
          acct,
          {
            assetId: "sol",
            symbol: "SOL",
            side: "BUY",
            clientOrderId: "x",
            quantity: "1",
            tick: { assetId: "sol", observedAt: now - age, price: "100", source: "test" },
            feeBps: 10,
            slippageBps: 10,
          },
          now,
        ),
      ).toThrow(/stale/);
    expect(acct.fills).toHaveLength(0);
  });
  it("matches only observed hourly pairs", () => {
    const a = Array.from({ length: 48 }, (_, i) => [t * 1000 + i * 3600000, 100 + i]);
    const b = benchmark(
      a,
      a.filter((_, i) => i !== 3),
      now,
    );
    expect(b.samples).toBe(45);
    expect(b.correlation).toBeCloseTo(1);
    expect(b.spread).toBe(0);
  });
  it("uses the actual mint side and excludes ambiguous and anomalous trades", () => {
    const swap = {
      block_timestamp: new Date(now).toISOString(),
      tx_hash: "t",
      kind: "buy",
      volume_in_usd: 50,
      from_token_address: "SOL",
      to_token_address: "X",
      tx_from_address: "w",
    };
    const data = [swap, { ...swap, is_anomalous: true }, { ...swap, to_token_address: "SOL" }].map((attributes, i) => ({
      attributes,
      id: String(i),
      type: "trade",
    }));
    expect(flowForMint({ data }, "SOL")).toMatchObject({ buyers: 0, sellers: 1, buyUsd: 0, sellUsd: 50 });
  });
});
