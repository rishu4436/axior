/**
 * BabyGecko Core contracts (spec §4). Pure types: no I/O, no provider calls, no transaction code.
 * BabyGecko is read-only with respect to financial state; the typed WorkspaceAction union is the
 * only way it can change the workspace, and no action can sign, submit, fund or set orders/leverage.
 */
export type AssetKind = "native" | "spl" | "token2022" | "rwa" | "global";
export interface AssetRef { chain: string; mint?: string; coinId?: string; pool?: string; kind: AssetKind; canonicalId: string; symbol: string; name: string }
export interface MarketRef { base: AssetRef; quote?: AssetRef; pool?: string; venue?: string; instrument: "spot" | "perp" | "reference" }

export type PageKind = "home" | "markets" | "trade" | "research" | "research_index" | "portfolio" | "rwa" | "funding" | "earn" | "strategies" | "settings" | "status" | "other";
export interface WorkspaceContext {
  version: number; page: PageKind; pathname: string; market?: MarketRef; timeframe?: string;
  selectedArticleId?: string; walletPublicKey?: string; portfolioMode: "demo" | "live" | "none";
  strategyId?: string; quotePreviewId?: string; visible: boolean; walletDialogOpen: boolean; locale: string;
}

export type Availability = "AVAILABLE" | "PARTIAL" | "EMPTY" | "STALE" | "ASSET_UNSUPPORTED" | "ENTITLEMENT_DENIED" | "AUTH_FAILURE" | "RATE_LIMITED" | "TEMPORARY_FAILURE" | "NOT_COLLECTED" | "NOT_CONFIGURED" | "NOT_IMPLEMENTED" | "MARKET_CLOSED" | "NOT_APPLICABLE";

export type Indicator = "RSI" | "MACD" | "EMA" | "SMA" | "ATR" | "BOLLINGER" | "VWAP";

export type WorkspaceAction =
  | { type: "SET_TIMEFRAME"; timeframe: string; marketId: string; contextVersion: number }
  | { type: "DRAW_ZONES"; marketId: string; timeframe: string; evidenceId: string; contextVersion: number; sides?: ("support" | "resistance")[] }
  | { type: "DRAW_FIBONACCI"; marketId: string; timeframe: string; contextVersion: number }
  | { type: "TOGGLE_INDICATOR"; indicator: Indicator; on: boolean; contextVersion: number }
  | { type: "CLEAR_ASSISTANT_OVERLAYS"; contextVersion: number }
  | { type: "OPEN_ASSET"; asset: AssetRef; contextVersion: number }
  | { type: "OPEN_RESEARCH_SECTION"; section: string; contextVersion: number }
  | { type: "APPLY_SCANNER_FILTERS"; filters: Record<string, unknown>; contextVersion: number }
  | { type: "OPEN_EXECUTION_REPORT"; receiptId: string; contextVersion: number }
  /** Personal feed preferences (local UI state only). */
  | { type: "MUTE_FEED_SOURCE"; publisher: string; on: boolean; contextVersion: number }
  | { type: "CLEAR_FEED_HISTORY"; contextVersion: number }
  /** In-app level triggers (§16) for one market/timeframe: local alert preference, evaluated only while the app is open. */
  | { type: "WATCH_LEVELS"; marketId: string; timeframe: string; on: boolean; contextVersion: number };
export type WorkspaceActionType = WorkspaceAction["type"];

export type IntentKind =
  | "ANALYZE_ASSET" | "DRAW_LEVELS" | "SHOW_INDICATOR" | "DRAW_FIBONACCI" | "ANALYZE_TREND" | "COMPARE_ASSETS" | "SUMMARIZE_NEWS" | "SHOW_EVENTS"
  | "EXPLAIN_MOVE" | "WALLET_RESEARCH" | "PORTFOLIO_BRIEF" | "PORTFOLIO_STRESS" | "SCAN_MARKETS" | "TOKEN_HEALTH" | "FUNDING_COMPARE" | "RWA_ANALYSIS"
  | "PERSONAL_FEED" | "LP_ANALYSIS" | "EXECUTION_REPORT" | "STRATEGY_REPORT" | "JOURNAL" | "REPLAY" | "CLEAR_OVERLAYS" | "SET_TIMEFRAME";

export type ResolveStatus = "SUPPORTED" | "PARTIAL" | "AMBIGUOUS" | "UNSUPPORTED";
export type ReasonCode =
  | "EMPTY_INPUT" | "INPUT_TOO_LONG" | "NO_SUPPORTED_INTENT" | "EXECUTION_NOT_SUPPORTED" | "ASSET_REQUIRED" | "ASSET_UNKNOWN" | "ASSET_AMBIGUOUS"
  | "ASSET_NOT_IN_UNIVERSE" | "TIMEFRAME_UNAVAILABLE" | "TIMEFRAME_AMBIGUOUS" | "INDICATOR_UNAVAILABLE" | "NOT_IMPLEMENTED" | "NEGATED_SKIPPED"
  | "HYPOTHETICAL_SKIPPED" | "EXAMPLE_SKIPPED" | "FILTER_INVALID" | "ADDRESS_REQUIRED";

export type FilterMetric = "volume24h" | "marketCap" | "change24h" | "change7d" | "price" | "liquidity" | "fdv";
/** Trend predicates that need a defined comparison window (spec §9); evaluated only where the data exists, never passed as unknown. */
export interface ScanTrend { metric: "volume" | "holders"; dir: "up" | "down"; text: string }
export interface ScanFilter { metric: FilterMetric; op: "gt" | "lt"; value: number; unit: "usd" | "pct"; text: string }

export interface ParsedIntent {
  kind: IntentKind; clause: string; assets: AssetRef[];
  /** Explicit candle intervals the user asked for in this clause (normalized, e.g. "1h", "4h", "1D"). */
  timeframes: string[];
  indicator?: Indicator; indicatorOn?: boolean; address?: string; filters?: ScanFilter[]; trends?: ScanTrend[];
  /** Rule-derived match strength (exact keyword=3, alias=2, typo-corrected=1). Not a model probability. */
  match: number;
}
export interface Clarification { kind: "asset" | "timeframe"; prompt: string; choices: { label: string; value: string }[] }
export interface ResolveResult {
  status: ResolveStatus; intents: ParsedIntent[]; reasons: ReasonCode[]; notes: string[];
  clarify?: Clarification; skipped: { clause: string; reason: ReasonCode }[]; inputBytes: number;
}

export interface CatalogEntry {
  canonicalId: string; symbol: string; name: string; aliases: string[]; mint?: string; coinId?: string; kind: AssetKind;
  /** Verified AXIOR registry entry with a terminal market (eligible per existing policy; search never widens this). */
  tradable: boolean; registryId?: string;
}
