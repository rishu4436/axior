import { Dec, maxDrawdown, tradeStats } from "@axior/financial-engine";
import type { BacktestResult } from "./backtest";

export interface Metrics {
  bars: number;
  startEquity: string;
  endEquity: string;
  totalReturn: number;
  /** Annualized on a 365-day year (crypto trades every day). null for windows under 30 days. */
  cagr: number | null;
  annualVolatility: number | null;
  /** Mean / stdev of daily simple returns × √365, risk-free rate 0. */
  sharpe: number | null;
  maxDrawdown: number;
  /** Fraction of bars ending with a non-zero position. */
  exposure: number;
}

export function metricsOf(r: BacktestResult, from = 0, to = r.equity.length - 1): Metrics {
  const pts = r.equity.slice(from, to + 1);
  const eq = pts.map((p) => Dec.from(p.equity));
  const start = eq[0]!, end = eq[eq.length - 1]!;
  const rets: number[] = [];
  for (let i = 1; i < eq.length; i++) if (eq[i - 1]!.isPositive()) rets.push(eq[i]!.sub(eq[i - 1]!).div(eq[i - 1]!).toNumber());
  const n = rets.length;
  const mean = n ? rets.reduce((a, b) => a + b, 0) / n : 0;
  const sd = n > 1 ? Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  const days = (pts[pts.length - 1]!.t - pts[0]!.t) / 86_400_000;
  const tr = start.isPositive() ? end.sub(start).div(start).toNumber() : 0;
  return {
    bars: pts.length,
    startEquity: start.toString(2),
    endEquity: end.toString(2),
    totalReturn: tr,
    cagr: days >= 30 && tr > -1 ? (1 + tr) ** (365 / days) - 1 : null,
    annualVolatility: n > 1 ? sd * Math.sqrt(365) : null,
    sharpe: n > 1 && sd > 0 ? (mean / sd) * Math.sqrt(365) : null,
    maxDrawdown: maxDrawdown(eq).toNumber(),
    exposure: pts.filter((p) => Object.values(p.holdings).some((q) => Dec.from(q).isPositive())).length / pts.length,
  };
}

export interface Report {
  full: Metrics;
  inSample: Metrics;
  outOfSample: Metrics;
  splitBar: number;
  benchmark: Metrics;
  trades: ReturnType<typeof tradeStats> extends infer T ? { [K in keyof T]: T[K] extends Dec | null ? string | null : T[K] } : never;
  fills: number;
  totals: BacktestResult["totals"];
}

/**
 * Strategy report. In/out-of-sample split is chronological (default: last 30% out of sample). AXIOR does not
 * optimize parameters, but the split is still shown so a result is never presented from a single in-sample window.
 */
export function buildReport(r: BacktestResult, bench: BacktestResult, oosFraction = 0.3): Report {
  const last = r.equity.length - 1;
  const split = Math.max(1, Math.min(last - 1, Math.floor(last * (1 - oosFraction))));
  const ts = tradeStats(r.roundTrips.map((x) => Dec.from(x.pnl)));
  const s = (d: Dec | null) => (d ? d.toString(6) : null);
  return {
    full: metricsOf(r), inSample: metricsOf(r, 0, split), outOfSample: metricsOf(r, split, last), splitBar: split,
    benchmark: metricsOf(bench),
    trades: { trades: ts.trades, wins: ts.wins, losses: ts.losses, winRate: s(ts.winRate), averageWin: s(ts.averageWin), averageLoss: s(ts.averageLoss), profitFactor: s(ts.profitFactor), netPnl: ts.netPnl.toString(6) },
    fills: r.fills.length,
    totals: r.totals,
  };
}
