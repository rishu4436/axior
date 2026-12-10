/**
 * Runtime validation for the typed WorkspaceAction union. Every BabyGecko button and command goes through here.
 * There is deliberately no action that signs, submits, funds, withdraws, borrows, repays, sets orders or leverage,
 * or enables execution flags; unknown action types are rejected.
 */
import type { WorkspaceAction, WorkspaceActionType, Indicator } from "./types";

export const ACTION_TYPES: readonly WorkspaceActionType[] = ["SET_TIMEFRAME", "DRAW_ZONES", "DRAW_FIBONACCI", "TOGGLE_INDICATOR", "CLEAR_ASSISTANT_OVERLAYS", "OPEN_ASSET", "OPEN_RESEARCH_SECTION", "APPLY_SCANNER_FILTERS", "OPEN_EXECUTION_REPORT", "MUTE_FEED_SOURCE", "CLEAR_FEED_HISTORY", "WATCH_LEVELS"] as const;
/** Indicators the terminal chart can actually draw today. Others are reported unavailable, not faked. */
export const CHART_INDICATORS: ReadonlySet<Indicator> = new Set<Indicator>(["RSI", "MACD", "EMA", "SMA", "BOLLINGER"]);
const TF = /^(\d{1,3}m|\d{1,2}h|1D|1W|\d{1,2}d)$/;
const ID = /^[a-z0-9:._-]{1,120}$/i;
/** Assistant tabs plus existing workspace destinations (navigation only). */
export const BG_SECTIONS = new Set(["brief", "chat", "levels", "news", "onchain", "risk", "events"]);
export const NAV_SECTIONS: Record<string, string> = { markets: "/markets", portfolio: "/portfolio", funding: "/funding", rwa: "/rwa", earn: "/earn", strategies: "/strategies", research: "/intelligence", lp: "/earn?tab=lp", journal: "/portfolio#journal" };
const SECTIONS = new Set([...BG_SECTIONS, ...Object.keys(NAV_SECTIONS)]);
const FILTER_KEYS = new Set(["metric", "op", "value", "unit", "text"]);

export type ActionCheck = { ok: true; action: WorkspaceAction } | { ok: false; reason: "UNKNOWN_TYPE" | "STALE_CONTEXT" | "INVALID_FIELD" | "MARKET_MISMATCH" | "UNAVAILABLE"; detail: string };

/** Validate shape, ranges and that the action was produced for the context still on screen. */
export function validateAction(a: unknown, ctx: { version: number; marketId?: string }): ActionCheck {
  if (!a || typeof a !== "object") return { ok: false, reason: "INVALID_FIELD", detail: "not an object" };
  const x = a as Record<string, unknown>;
  if (typeof x.type !== "string" || !(ACTION_TYPES as readonly string[]).includes(x.type)) return { ok: false, reason: "UNKNOWN_TYPE", detail: String(x.type) };
  if (typeof x.contextVersion !== "number" || !Number.isInteger(x.contextVersion)) return { ok: false, reason: "INVALID_FIELD", detail: "contextVersion" };
  if (x.contextVersion !== ctx.version) return { ok: false, reason: "STALE_CONTEXT", detail: `action for context v${x.contextVersion}, now v${ctx.version}` };
  const act = a as WorkspaceAction;
  switch (act.type) {
    case "SET_TIMEFRAME":
      if (!TF.test(act.timeframe) || !ID.test(act.marketId)) return { ok: false, reason: "INVALID_FIELD", detail: "timeframe/marketId" };
      if (ctx.marketId !== act.marketId) return { ok: false, reason: "MARKET_MISMATCH", detail: act.marketId };
      return { ok: true, action: act };
    case "DRAW_ZONES":
      if (!TF.test(act.timeframe) || !ID.test(act.marketId) || !ID.test(act.evidenceId)) return { ok: false, reason: "INVALID_FIELD", detail: "zones fields" };
      if (act.sides !== undefined && (!Array.isArray(act.sides) || !act.sides.length || act.sides.some((x) => x !== "support" && x !== "resistance"))) return { ok: false, reason: "INVALID_FIELD", detail: "zones sides" };
      if (ctx.marketId !== act.marketId) return { ok: false, reason: "MARKET_MISMATCH", detail: act.marketId };
      return { ok: true, action: act };
    case "DRAW_FIBONACCI":
      if (!TF.test(act.timeframe) || !ID.test(act.marketId)) return { ok: false, reason: "INVALID_FIELD", detail: "fib fields" };
      if (ctx.marketId !== act.marketId) return { ok: false, reason: "MARKET_MISMATCH", detail: act.marketId };
      return { ok: true, action: act };
    case "TOGGLE_INDICATOR":
      if (!CHART_INDICATORS.has(act.indicator)) return { ok: false, reason: "UNAVAILABLE", detail: `${act.indicator} is not on the chart yet` };
      if (typeof act.on !== "boolean") return { ok: false, reason: "INVALID_FIELD", detail: "on" };
      return { ok: true, action: act };
    case "CLEAR_ASSISTANT_OVERLAYS": return { ok: true, action: act };
    case "OPEN_ASSET":
      if (!act.asset || !ID.test(act.asset.canonicalId)) return { ok: false, reason: "INVALID_FIELD", detail: "asset" };
      return { ok: true, action: act };
    case "OPEN_RESEARCH_SECTION":
      if (!SECTIONS.has(act.section)) return { ok: false, reason: "INVALID_FIELD", detail: act.section };
      return { ok: true, action: act };
    case "APPLY_SCANNER_FILTERS": {
      const f = act.filters;
      if (!f || typeof f !== "object" || Array.isArray(f)) return { ok: false, reason: "INVALID_FIELD", detail: "filters" };
      const list = (f as { list?: unknown }).list;
      if (!Array.isArray(list) || list.length > 6 || list.some((y) => !y || typeof y !== "object" || Object.keys(y).some((k) => !FILTER_KEYS.has(k)) || typeof (y as { value?: unknown }).value !== "number")) return { ok: false, reason: "INVALID_FIELD", detail: "filters.list" };
      return { ok: true, action: act };
    }
    case "OPEN_EXECUTION_REPORT":
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,90}$/.test(act.receiptId)) return { ok: false, reason: "INVALID_FIELD", detail: "receiptId" };
      return { ok: true, action: act };
    case "MUTE_FEED_SOURCE":
      if (typeof act.publisher !== "string" || !act.publisher.trim() || act.publisher.length > 80 || typeof act.on !== "boolean") return { ok: false, reason: "INVALID_FIELD", detail: "publisher" };
      return { ok: true, action: act };
    case "CLEAR_FEED_HISTORY": return { ok: true, action: act };
    case "WATCH_LEVELS":
      if (!/^(1h|2h|3h|4h|1D)$/.test(act.timeframe) || !ID.test(act.marketId) || typeof act.on !== "boolean") return { ok: false, reason: "INVALID_FIELD", detail: "watch fields" };
      return { ok: true, action: act };
  }
}
