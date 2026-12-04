import { Dec } from "./decimal";

/** Maximum drawdown as a fraction (0.25 = 25%) from an equity curve. */
export function maxDrawdown(equity: Dec[]): Dec {
  let peak: Dec | null = null;
  let mdd = Dec.ZERO;
  for (const e of equity) {
    if (peak === null || e.gt(peak)) peak = e;
    if (peak.isPositive()) {
      const dd = peak.sub(e).div(peak);
      if (dd.gt(mdd)) mdd = dd;
    }
  }
  return mdd;
}

export interface TradeStats {
  trades: number;
  wins: number;
  losses: number;
  winRate: Dec | null;
  averageWin: Dec | null;
  averageLoss: Dec | null;
  /** gross profit / gross loss; null if no losing trades. */
  profitFactor: Dec | null;
  netPnl: Dec;
}

export function tradeStats(realizedPnls: Dec[]): TradeStats {
  const wins = realizedPnls.filter((p) => p.isPositive());
  const losses = realizedPnls.filter((p) => p.isNegative());
  const sum = (xs: Dec[]) => xs.reduce((a, b) => a.add(b), Dec.ZERO);
  const gp = sum(wins);
  const gl = sum(losses).abs();
  const n = realizedPnls.length;
  return {
    trades: n,
    wins: wins.length,
    losses: losses.length,
    winRate: n ? Dec.from(BigInt(wins.length)).div(Dec.from(BigInt(n))) : null,
    averageWin: wins.length ? gp.div(Dec.from(BigInt(wins.length))) : null,
    averageLoss: losses.length ? gl.div(Dec.from(BigInt(losses.length))).neg() : null,
    profitFactor: gl.isZero() ? null : gp.div(gl),
    netPnl: sum(realizedPnls),
  };
}

export function totalReturn(initial: Dec, current: Dec): Dec | null {
  if (!initial.isPositive()) return null;
  return current.sub(initial).div(initial);
}
