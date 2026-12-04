import type { Strategy } from "./types";

/** Starting points for the builder; every field stays editable. */
export function presets(asset: string, others: string[]): Record<string, Strategy> {
  return {
    trend: { kind: "rules", name: "Trend following: SMA 20/50 cross", asset, allocation: 1,
      entry: [{ left: { kind: "sma", period: 20 }, cmp: "crossAbove", right: { kind: "sma", period: 50 } }],
      exit: [{ left: { kind: "sma", period: 20 }, cmp: "crossBelow", right: { kind: "sma", period: 50 } }] },
    meanReversion: { kind: "rules", name: "Mean reversion: RSI(14) 30/55", asset, allocation: 1,
      entry: [{ left: { kind: "rsi", period: 14 }, cmp: "lt", right: { kind: "const", value: 30 } }],
      exit: [{ left: { kind: "rsi", period: 14 }, cmp: "gt", right: { kind: "const", value: 55 } }] },
    bollinger: { kind: "rules", name: "Mean reversion: Bollinger(20, 2) band touch", asset, allocation: 1,
      entry: [{ left: { kind: "price" }, cmp: "lt", right: { kind: "bbLower", period: 20, mult: 2 } }],
      exit: [{ left: { kind: "price" }, cmp: "gt", right: { kind: "sma", period: 20 } }] },
    dca: { kind: "dca", name: "Weekly accumulation ($100)", asset, everyBars: 7, amountUsd: "100" },
    rebalance: { kind: "rebalance", name: "Monthly rebalance", everyBars: 30, driftBandBps: 1000,
      weights: Object.fromEntries([asset, ...others].map((a, _i, arr) => [a, Math.floor((0.9 / arr.length) * 1e4) / 1e4])) },
  };
}
