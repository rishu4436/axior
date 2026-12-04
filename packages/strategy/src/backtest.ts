import { Dec } from "@axior/financial-engine";
import { allHold, warmupBars } from "./signals";
import type { Bar, CostModel, EquityPoint, Fill, Strategy } from "./types";

/**
 * Daily backtester.
 *
 * Timing (no look-ahead): on bar i the engine first FILLS the orders decided on bar i−1 at bar i's close
 * (adjusted by slippage, charged the fee), then DECIDES using only closes[0..i] — the evaluator receives a
 * prefix copy of the series, never the full array. The decision made on the final bar is reported as
 * `pendingSignal` (what a live/demo deployment would do next) and is never filled in the backtest.
 *
 * Accounting is exact decimal (`Dec`); prices enter via `Dec.fromNumberUnsafe` because CoinGecko serves floats.
 * Fills and equity points carry full-precision decimal strings so the ledger replays exactly.
 * Cash can never go negative: buys are capped to available cash after fees.
 */

export interface BacktestInput {
  strategy: Strategy;
  /** Daily bars per asset key. Multi-asset input is aligned on common timestamps. */
  series: Record<string, Bar[]>;
  initialCash: string;
  costs: CostModel;
}

export type Intent =
  | { kind: "enter"; asset: string; fraction: number; reason: string }
  | { kind: "exit"; asset: string; reason: string }
  | { kind: "buyUsd"; asset: string; usd: string; reason: string }
  | { kind: "target"; weights: Record<string, number>; reason: string };

export interface BacktestResult {
  strategy: Strategy;
  assets: string[];
  bars: { t: number; closes: Record<string, number> }[];
  fills: Fill[];
  equity: EquityPoint[];
  /** Realized PnL of each closed round trip (rule strategies). */
  roundTrips: { entryBar: number; exitBar: number; pnl: string }[];
  totals: { fees: string; slippage: string; turnover: string };
  pendingSignal: Intent | null;
  warmupBars: number;
  costs: CostModel;
  initialCash: string;
}

const D = (n: number) => Dec.fromNumberUnsafe(n);
const QTY_DP = 9;

export function alignSeries(series: Record<string, Bar[]>): { assets: string[]; bars: { t: number; closes: Record<string, number> }[] } {
  const assets = Object.keys(series);
  if (!assets.length) throw new Error("No series");
  const maps = assets.map((a) => new Map(series[a]!.map((b) => [b.t, b.close])));
  const ts = [...maps[0]!.keys()].filter((t) => maps.every((m) => m.has(t))).sort((a, b) => a - b);
  return { assets, bars: ts.map((t) => ({ t, closes: Object.fromEntries(assets.map((a, k) => [a, maps[k]!.get(t)!])) })) };
}

function decide(s: Strategy, i: number, prefix: Record<string, number[]>, held: (a: string) => boolean, weightsNow: () => Record<string, number>): Intent | null {
  if (s.kind === "rules") {
    const h = prefix[s.asset]!;
    if (!held(s.asset) && allHold(s.entry, h)) return { kind: "enter", asset: s.asset, fraction: s.allocation, reason: "entry rules true" };
    if (held(s.asset) && allHold(s.exit, h)) return { kind: "exit", asset: s.asset, reason: "exit rules true" };
    return null;
  }
  if (s.kind === "dca") return i % s.everyBars === 0 ? { kind: "buyUsd", asset: s.asset, usd: s.amountUsd, reason: `scheduled buy (every ${s.everyBars} bars)` } : null;
  if (i % s.everyBars === 0) return { kind: "target", weights: s.weights, reason: i === 0 ? "initial allocation" : "scheduled rebalance" };
  if (s.driftBandBps) {
    const w = weightsNow();
    const band = s.driftBandBps / 10_000;
    if (Object.entries(s.weights).some(([a, tw]) => Math.abs((w[a] ?? 0) - tw) > band)) return { kind: "target", weights: s.weights, reason: `drift > ${s.driftBandBps} bps` };
  }
  return null;
}

export function runBacktest(input: BacktestInput): BacktestResult {
  const { strategy: s, costs } = input;
  if (!(costs.feeBps >= 0 && costs.slippageBps >= 0)) throw new Error("Costs must be non-negative");
  if (s.kind === "rules" && !(s.allocation > 0 && s.allocation <= 1)) throw new Error("Allocation must be in (0, 1]");
  if (s.kind !== "rules" && !(Number.isInteger(s.everyBars) && s.everyBars >= 1)) throw new Error("everyBars must be a positive integer");
  if (s.kind === "rebalance" && Object.values(s.weights).reduce((a, b) => a + b, 0) > 1 + 1e-9) throw new Error("Weights sum above 100%");
  const { assets, bars } = alignSeries(input.series);
  if (bars.length < 2) throw new Error("Need at least two aligned bars");

  const feeRate = Dec.from(BigInt(costs.feeBps)).div("10000");
  const slip = Dec.from(BigInt(costs.slippageBps)).div("10000");
  let cash = Dec.from(input.initialCash);
  const qty: Record<string, Dec> = Object.fromEntries(assets.map((a) => [a, Dec.ZERO]));
  const cost: Record<string, Dec> = Object.fromEntries(assets.map((a) => [a, Dec.ZERO]));
  const fills: Fill[] = [];
  const equity: EquityPoint[] = [];
  const roundTrips: BacktestResult["roundTrips"] = [];
  let entryBar = -1;
  let fees = Dec.ZERO, slipCost = Dec.ZERO, turnover = Dec.ZERO;
  const prefix: Record<string, number[]> = Object.fromEntries(assets.map((a) => [a, []]));
  let pending: Intent | null = null;

  const value = (i: number) => assets.reduce((v, a) => v.add(qty[a]!.mul(D(bars[i]!.closes[a]!))), cash);

  const buy = (i: number, a: string, spendIn: Dec, decidedAt: number, reason: string) => {
    const spend = Dec.min(spendIn, cash);
    if (!spend.isPositive()) return;
    const ref = D(bars[i]!.closes[a]!);
    const px = ref.mul(Dec.ONE.add(slip), "CEIL");
    const fee = spend.mul(feeRate, "CEIL");
    const q = spend.sub(fee).div(px, "FLOOR").round(QTY_DP, "FLOOR");
    if (!q.isPositive()) return;
    const notional = q.mul(px);
    const total = notional.add(fee);
    cash = cash.sub(total);
    qty[a] = qty[a]!.add(q);
    cost[a] = cost[a]!.add(total);
    const sc = q.mul(px.sub(ref));
    fees = fees.add(fee); slipCost = slipCost.add(sc); turnover = turnover.add(notional);
    fills.push({ bar: i, t: bars[i]!.t, asset: a, side: "BUY", quantity: q.toString(QTY_DP), referencePrice: ref.toString(), fillPrice: px.toString(), notional: notional.toString(), fee: fee.toString(), slippageCost: sc.toString(), decidedAt, reason });
  };
  const sell = (i: number, a: string, qIn: Dec, decidedAt: number, reason: string): Dec => {
    const q = Dec.min(qIn, qty[a]!).round(QTY_DP, "FLOOR");
    if (!q.isPositive()) return Dec.ZERO;
    const ref = D(bars[i]!.closes[a]!);
    const px = ref.mul(Dec.ONE.sub(slip), "FLOOR");
    const gross = q.mul(px);
    const fee = gross.mul(feeRate, "CEIL");
    const basis = qty[a]!.isZero() ? Dec.ZERO : cost[a]!.mul(q).div(qty[a]!);
    cash = cash.add(gross.sub(fee));
    cost[a] = cost[a]!.sub(basis);
    qty[a] = qty[a]!.sub(q);
    const sc = q.mul(ref.sub(px));
    fees = fees.add(fee); slipCost = slipCost.add(sc); turnover = turnover.add(gross);
    fills.push({ bar: i, t: bars[i]!.t, asset: a, side: "SELL", quantity: q.toString(QTY_DP), referencePrice: ref.toString(), fillPrice: px.toString(), notional: gross.toString(), fee: fee.toString(), slippageCost: sc.toString(), decidedAt, reason });
    return gross.sub(fee).sub(basis);
  };

  for (let i = 0; i < bars.length; i++) {
    // 1) fill yesterday's decision at today's close
    if (pending) {
      const p: Intent = pending;
      pending = null;
      if (p.kind === "enter") { buy(i, p.asset, value(i).mul(D(p.fraction)), i - 1, p.reason); if (qty[p.asset]!.isPositive()) entryBar = i; }
      else if (p.kind === "exit") { const pnl = sell(i, p.asset, qty[p.asset]!, i - 1, p.reason); roundTrips.push({ entryBar, exitBar: i, pnl: pnl.toString(6) }); }
      else if (p.kind === "buyUsd") { if (cash.gte(p.usd)) buy(i, p.asset, Dec.from(p.usd), i - 1, p.reason); } // no partial buys once the budget is spent
      else {
        const eq = value(i);
        const target = (a: string) => eq.mul(D(p.weights[a] ?? 0));
        for (const a of assets) { const v = qty[a]!.mul(D(bars[i]!.closes[a]!)); if (v.gt(target(a))) sell(i, a, v.sub(target(a)).div(D(bars[i]!.closes[a]!)), i - 1, p.reason); }
        for (const a of assets) { const v = qty[a]!.mul(D(bars[i]!.closes[a]!)); if (target(a).gt(v)) buy(i, a, target(a).sub(v), i - 1, p.reason); }
      }
    }
    // 2) record equity at today's close
    const eq = value(i);
    equity.push({ bar: i, t: bars[i]!.t, cash: cash.toString(), equity: eq.toString(), holdings: Object.fromEntries(assets.map((a) => [a, qty[a]!.toString(QTY_DP)])) });
    // 3) decide with information up to today's close only
    for (const a of assets) prefix[a]!.push(bars[i]!.closes[a]!);
    const snapshot = Object.fromEntries(assets.map((a) => [a, prefix[a]!.slice()]));
    const intent = decide(s, i, snapshot, (a) => qty[a]!.isPositive(), () => {
      const e = eq.toNumber();
      return Object.fromEntries(assets.map((a) => [a, e > 0 ? qty[a]!.mul(D(bars[i]!.closes[a]!)).toNumber() / e : 0]));
    });
    pending = intent;
  }

  return {
    strategy: s, assets, bars, fills, equity, roundTrips,
    totals: { fees: fees.toString(), slippage: slipCost.toString(), turnover: turnover.toString() },
    pendingSignal: pending,
    warmupBars: s.kind === "rules" ? warmupBars([...s.entry, ...s.exit]) : 0,
    costs, initialCash: input.initialCash,
  };
}

/** Buy-and-hold benchmark with the same costs: the rule/DCA asset, or the rebalance weights bought once and never rebalanced. */
export function benchmarkFor(input: BacktestInput): BacktestResult {
  const s = input.strategy;
  const weights = s.kind === "rebalance" ? s.weights : { [s.asset]: 1 };
  return runBacktest({ ...input, strategy: { kind: "rebalance", name: "Buy & hold", weights, everyBars: Number.MAX_SAFE_INTEGER } });
}
