import type { Report } from "./metrics";
import { describeCondition } from "./signals";
import type { CostModel, Strategy } from "./types";

export interface ExplainInput {
  strategy: Strategy;
  report: Report;
  costs: CostModel;
  initialCash: string;
  /** Calendar span and data gaps of the series used. */
  days: number;
  missingDays: number;
  symbol: (assetId: string) => string;
}
export interface Explanation { rules: string[]; results: string[]; cautions: string[]; method: string }

const pct = (v: number | null | undefined, dp = 2) => (v == null || !Number.isFinite(v) ? "n/a" : `${v > 0 ? "+" : ""}${(v * 100).toFixed(dp)}%`);
const num = (v: number | null | undefined, dp = 2) => (v == null || !Number.isFinite(v) ? "n/a" : v.toFixed(dp));
const usd = (s: string) => { const n = Number(s); return Number.isFinite(n) ? `$${n.toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 })}` : s; };

/** Deterministic plain-language explanation of a Strategy Lab backtest. Describes what was simulated; never recommends. */
export function explainBacktest(i: ExplainInput): Explanation {
  const { strategy: s, report: r } = i;
  const rules: string[] = [];
  if (s.kind === "rules") {
    rules.push(`${s.name} on ${i.symbol(s.asset)} daily closes: buy with ${Math.round(s.allocation * 100)}% of equity when ${s.entry.length ? s.entry.map(describeCondition).join(" and ") : "(no entry rule: never buys)"}; sell when ${s.exit.length ? s.exit.map(describeCondition).join(" and ") : "(no exit rule: holds to the end)"}.`);
  } else if (s.kind === "dca") rules.push(`${s.name}: buy ${usd(s.amountUsd)} of ${i.symbol(s.asset)} every ${s.everyBars} day(s) while cash lasts; never sells.`);
  else rules.push(`${s.name}: hold ${Object.entries(s.weights).map(([k, w]) => `${i.symbol(k)} ${Math.round(w * 100)}%`).join(", ")} (rest in cash), rebalanced every ${s.everyBars} day(s)${s.driftBandBps ? ` or when a weight drifts more than ${s.driftBandBps / 100}%` : ""}.`);
  rules.push(`Signals use only closes up to the decision day; orders fill at the next bar's close plus ${i.costs.slippageBps} bps slippage and a ${i.costs.feeBps} bps fee. Benchmark: buy-and-hold of the same asset(s) with the same costs.`);

  const f = r.full, b = r.benchmark;
  const results = [
    `Over ${f.bars} daily bars, equity went ${usd(f.startEquity)} → ${usd(f.endEquity)} (${pct(f.totalReturn)}); buy-and-hold ${pct(b.totalReturn)}. Difference ${pct(f.totalReturn - b.totalReturn)}.`,
    `Max drawdown ${pct(-f.maxDrawdown)} (benchmark ${pct(-b.maxDrawdown)}); in the market ${Math.round(f.exposure * 100)}% of days; Sharpe ${num(f.sharpe)} (benchmark ${num(b.sharpe)}).`,
    `${r.trades.trades} round trip(s), ${r.fills} fill(s)${r.trades.trades ? `; win rate ${r.trades.winRate == null ? "n/a" : pct(Number(r.trades.winRate), 0)}, profit factor ${r.trades.profitFactor == null ? "n/a" : num(Number(r.trades.profitFactor))}` : ""}. Costs paid: fees ${usd(r.totals.fees)}, slippage ${usd(r.totals.slippage)} on ${usd(r.totals.turnover)} turnover.`,
    `Chronological split: first ${r.splitBar} bars ${pct(r.inSample.totalReturn)}, last ${f.bars - r.splitBar - 1} bars ${pct(r.outOfSample.totalReturn)}.`,
  ];

  const cautions: string[] = [];
  if (s.kind === "rules" && r.trades.trades < 10) cautions.push(`Only ${r.trades.trades} completed trade(s): too few to tell skill from chance.`);
  if (Math.sign(r.inSample.totalReturn) !== Math.sign(r.outOfSample.totalReturn) && Math.abs(r.outOfSample.totalReturn) > 0.01) cautions.push("In-sample and out-of-sample results point in different directions; the result is not stable across the period.");
  const costShare = (Number(r.totals.fees) + Number(r.totals.slippage)) / Number(i.initialCash || "0");
  if (Number.isFinite(costShare) && costShare > 0.02) cautions.push(`Trading costs consumed ${pct(costShare)} of starting capital; turnover matters here.`);
  if (f.exposure < 0.2 && s.kind === "rules") cautions.push(`The strategy was in the market only ${Math.round(f.exposure * 100)}% of days, so the comparison with always-invested buy-and-hold is mostly about time out of the market.`);
  if (i.missingDays > 0) cautions.push(`${i.missingDays} missing day(s) in the price history; they are skipped, so an order decided before a gap fills at the next available close.`);
  if (i.days < 365) cautions.push(`Only ${i.days} days of history; one market regime at most.`);
  cautions.push("Daily closes from CoinGecko (global aggregate), not a specific pool's trades; no intraday path, no liquidity cap. Past results do not predict future returns.");
  return {
    rules, results, cautions,
    method: "Daily-close backtest; decision on bar t−1, fill at bar t close ± slippage, fee on notional. Sharpe: mean/stdev of daily returns × √365, risk-free 0. In/out-of-sample: chronological 70/30 split; parameters are not optimized.",
  };
}
