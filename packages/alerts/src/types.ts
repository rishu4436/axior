export type Severity = "info" | "warning" | "critical";
export const SEVERITY_RANK: Record<Severity, number> = { info: 0, warning: 1, critical: 2 };

export type AlertKind =
  | "LIQUIDATION_RISK"
  | "BORROW_COST"
  | "FINANCING_CHANGE"
  | "COLLATERAL_DETERIORATION"
  | "RWA_CONTROL"
  | "RWA_CORPORATE_ACTION"
  | "RWA_REFERENCE"
  | "RWA_MARKET_HOURS"
  | "DATA_STALE"
  | "LEVEL_APPROACH"
  | "LEVEL_BREAKOUT";

/** Why an asset is monitored. Alerts are only produced for assets in one of these scopes. */
export type Scope = "held" | "watched" | "investigated";

export interface Alert {
  /** Stable dedupe key: kind + subject. The same condition keeps the same key while it persists. */
  key: string;
  kind: AlertKind;
  severity: Severity;
  assetId: string;
  symbol: string;
  positionId?: string;
  scope: Scope;
  /** PAPER for demo positions; LIVE_DATA for alerts about live market/on-chain state. */
  classification: "PAPER" | "LIVE_DATA";
  title: string;
  detail: string;
  /** Deterministic inputs and the computed values, for display and audit. */
  evidence: Record<string, string | number | boolean | null>;
  observedAt: number;
  /** In-app route to review (never an action). */
  link?: string;
}

export interface Thresholds {
  /** Distance from mark to liquidation, as a fraction of mark. */
  liqDistanceWarn: number;
  liqDistanceCritical: number;
  healthWarn: number;
  healthCritical: number;
  /** Projected 24 h borrow cost as a fraction of position margin. */
  borrowDailyOfMarginWarn: number;
  borrowDailyOfMarginCritical: number;
  /** Relative change of a financing rate versus its baseline. */
  rateChangeRelWarn: number;
  /** ...and at least this absolute change (annualized, fraction). */
  rateChangeAbsMin: number;
  collateralDropInfo: number;
  collateralDropWarn: number;
  /** A mark older than this is stale; risk rules that need it are skipped and a DATA_STALE alert is raised instead. */
  markMaxAgeMs: number;
  /** Corporate actions (multiplier changes) within this window raise a warning. */
  corporateActionWindowMs: number;
  /** Level triggers: distance from a watched zone's edge (fraction of price) that raises "approaching". */
  levelApproachPct: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  liqDistanceWarn: 0.15,
  liqDistanceCritical: 0.05,
  healthWarn: 1.25,
  healthCritical: 1.1,
  borrowDailyOfMarginWarn: 0.01,
  borrowDailyOfMarginCritical: 0.03,
  rateChangeRelWarn: 0.25,
  rateChangeAbsMin: 0.01,
  collateralDropInfo: 0.1,
  collateralDropWarn: 0.2,
  markMaxAgeMs: 10 * 60_000,
  corporateActionWindowMs: 7 * 86_400_000,
  levelApproachPct: 0.01,
};

export interface Mark { price: number; observedAt: number }

export interface RwaState {
  assetId: string;
  symbol: string;
  isEquity: boolean;
  paused: boolean | null;
  permanentDelegate: string | null;
  freezeAuthority: string | null;
  multiplier: number | null;
  pendingMultiplier: { value: number; effectiveAt: number } | null;
  referenceStatus: "AVAILABLE" | "BLOCKED";
  referenceReason: string | null;
}
