/** One daily observation. `t` is the UTC midnight timestamp (ms) of the day the close belongs to. */
export interface Bar { t: number; close: number }

export type Indicator =
  | { kind: "price" }
  | { kind: "const"; value: number }
  | { kind: "sma"; period: number }
  | { kind: "ema"; period: number }
  | { kind: "rsi"; period: number }
  | { kind: "bbUpper"; period: number; mult: number }
  | { kind: "bbLower"; period: number; mult: number };

export type Comparator = "gt" | "lt" | "crossAbove" | "crossBelow";

export interface Condition { left: Indicator; cmp: Comparator; right: Indicator }

/** Long-only spot rules: enter when every entry condition holds, exit when every exit condition holds. */
export interface RuleStrategy {
  kind: "rules";
  name: string;
  asset: string;
  entry: Condition[];
  exit: Condition[];
  /** Fraction of equity committed on entry, 0 < allocation ≤ 1. */
  allocation: number;
}

/** Periodic accumulation: spend a fixed USD amount every N bars while cash lasts. */
export interface DcaStrategy { kind: "dca"; name: string; asset: string; everyBars: number; amountUsd: string }

/** Target-weight portfolio; remainder (1 − Σw) stays in cash. Rebalances on schedule or when any weight drifts past the band. */
export interface RebalanceStrategy { kind: "rebalance"; name: string; weights: Record<string, number>; everyBars: number; driftBandBps?: number }

export type Strategy = RuleStrategy | DcaStrategy | RebalanceStrategy;

export interface CostModel {
  /** Venue/platform fee on traded notional. */
  feeBps: number;
  /** Modeled execution slippage against the trader on every fill. */
  slippageBps: number;
}

export interface Fill {
  bar: number;
  t: number;
  asset: string;
  side: "BUY" | "SELL";
  quantity: string;
  referencePrice: string;
  fillPrice: string;
  notional: string;
  fee: string;
  slippageCost: string;
  /** Decision bar whose information produced this order (always bar − 1). */
  decidedAt: number;
  reason: string;
}

export interface EquityPoint { bar: number; t: number; cash: string; equity: string; holdings: Record<string, string> }
