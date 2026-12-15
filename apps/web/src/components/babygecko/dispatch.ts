"use client";
/**
 * Validated local workspace action dispatcher. The only way BabyGecko changes the workspace.
 * It can switch the chart timeframe, draw/clear its own zones, toggle chart indicators, open an asset or a section.
 * It has no path to orders, signing, submission, leverage, funding or execution flags.
 */
import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { BG_SECTIONS, byCanonical, CHART_INTERVALS, NAV_SECTIONS, validateAction, type ActionCheck, type WorkspaceAction } from "@axior/babygecko";
import { TRADABLE } from "@/lib/assets";
import { useAlerts } from "@/store/alerts";
import { useApp } from "@/store/app";
import { useBabyGecko, type BgUiTab } from "@/store/babygecko";
import { useWorkspaceCtx, type AssistantZone } from "@/store/workspace";
import { fibFor, levelsFor, type LevelsV } from "./data";

const IND_KEY = { RSI: "rsi", MACD: "macd", EMA: "ema50", SMA: "sma20", BOLLINGER: "bb" } as const;

export function useDispatch() {
  const router = useRouter();
  const qc = useQueryClient();
  return useCallback(async (raw: unknown, opts: { explicit?: boolean } = {}): Promise<ActionCheck> => {
    const w = useWorkspaceCtx.getState();
    // An explicit click on a navigation button from an older answer is an explicit open; restamp it. Chart actions are never restamped.
    const r0 = raw as { type?: string; contextVersion?: number };
    const nav = r0?.type === "OPEN_ASSET" || r0?.type === "OPEN_RESEARCH_SECTION";
    const a = opts.explicit && nav ? { ...(raw as object), contextVersion: w.version } : raw;
    const chk = validateAction(a, { version: w.version, marketId: w.marketId ?? undefined });
    if (!chk.ok) return chk;
    const act: WorkspaceAction = chk.action;
    switch (act.type) {
      case "SET_TIMEFRAME": {
        const m = CHART_INTERVALS[act.timeframe];
        if (!m) return { ok: false, reason: "UNAVAILABLE", detail: act.timeframe };
        // Use the same hourly selection and provider fallback as the terminal's 1H button.
        const pool = m.hourly && TRADABLE.some((asset) => asset.id === act.marketId);
        useApp.getState().setWorkspace({ days: m.days, hourly: !!m.hourly, bar: pool ? "1h" : "reference" });
        break;
      }
      case "TOGGLE_INDICATOR": { const k = IND_KEY[act.indicator as keyof typeof IND_KEY]; if (!k) return { ok: false, reason: "UNAVAILABLE", detail: act.indicator }; const ws = useApp.getState().workspace; useApp.getState().setWorkspace({ indicators: { ...ws.indicators, [k]: act.on } }); break; }
      case "DRAW_ZONES": {
        const tf = act.timeframe;
        const { finding: f } = await levelsFor(qc, act.marketId, tf);
        if (useWorkspaceCtx.getState().version !== act.contextVersion) return { ok: false, reason: "STALE_CONTEXT", detail: "navigated while loading levels" };
        const v = f?.value as LevelsV | null | undefined;
        if (!f || !v) return { ok: false, reason: "UNAVAILABLE", detail: `${tf} levels unavailable` };
        const sides = act.sides ?? ["support", "resistance"];
        const sfx = tf === "1D" ? "" : ` ${tf}`;
        const zones: AssistantZone[] = [
          ...(sides.includes("support") ? v.supports.slice(0, 3).map((z, i) => ({ kind: "support" as const, low: z.low, high: z.high, label: `BG S${i + 1}${sfx}`, timeframe: tf })) : []),
          ...(sides.includes("resistance") ? v.resistances.slice(0, 3).map((z, i) => ({ kind: "resistance" as const, low: z.low, high: z.high, label: `BG R${i + 1}${sfx}`, timeframe: tf })) : []),
        ];
        const src = f.sources[0];
        const prev = useWorkspaceCtx.getState().overlays[act.marketId];
        // Zones from other timeframes (or the other side of this one) stay; this timeframe+side is replaced, never duplicated.
        const kept = (prev?.zones ?? []).filter((z) => (z.timeframe ?? "1D") !== tf || !sides.includes(z.kind));
        useWorkspaceCtx.getState().setOverlay({ marketId: act.marketId, timeframe: tf, evidenceId: act.evidenceId, zones: [...kept, ...zones], sourceAt: src?.sourceTimestamp ?? src?.fetchedAt ?? f.computedAt, drawnAt: Date.now(), ...(prev?.fib ? { fib: prev.fib } : {}) });
        break;
      }
      case "DRAW_FIBONACCI": {
        const r = await fibFor(qc, act.marketId, act.timeframe);
        if (useWorkspaceCtx.getState().version !== act.contextVersion) return { ok: false, reason: "STALE_CONTEXT", detail: "navigated while loading candles" };
        if ("error" in r) return { ok: false, reason: "UNAVAILABLE", detail: r.error };
        if (!r.fib.ok) return { ok: false, reason: "UNAVAILABLE", detail: r.fib.detail };
        const prev = useWorkspaceCtx.getState().overlays[act.marketId];
        useWorkspaceCtx.getState().setOverlay({ ...(prev ?? { marketId: act.marketId, timeframe: act.timeframe, evidenceId: "fib", zones: [], sourceAt: null }), drawnAt: Date.now(),
          fib: { timeframe: act.timeframe, direction: r.fib.direction, high: r.fib.high, low: r.fib.low, levels: r.fib.levels, sourceAt: new Date(r.fetchedAt).toISOString() } });
        break;
      }
      case "CLEAR_ASSISTANT_OVERLAYS": { const m = useWorkspaceCtx.getState().marketId; if (m) useWorkspaceCtx.getState().clearOverlay(m); break; }
      case "OPEN_ASSET": { const e = byCanonical(act.asset.canonicalId); if (!e?.registryId || !e.tradable) return { ok: false, reason: "UNAVAILABLE", detail: `${act.asset.symbol} has no AXIOR market` }; router.push(`/trade/${e.registryId}`); break; }
      case "OPEN_RESEARCH_SECTION": {
        if (BG_SECTIONS.has(act.section)) useBabyGecko.getState().set({ tab: act.section as BgUiTab, mode: useBabyGecko.getState().mode === "mini" ? "brief" : useBabyGecko.getState().mode });
        else if (NAV_SECTIONS[act.section]) router.push(NAV_SECTIONS[act.section]!);
        break;
      }
      case "APPLY_SCANNER_FILTERS": router.push("/markets"); break;
      case "OPEN_EXECUTION_REPORT": router.push("/portfolio"); break;
      case "MUTE_FEED_SOURCE": { const s = useBabyGecko.getState(); const rest = s.feedMuted.filter((x) => x.toLowerCase() !== act.publisher.toLowerCase()); s.set({ feedMuted: act.on ? [...rest, act.publisher].slice(-50) : rest }); break; }
      case "CLEAR_FEED_HISTORY": useBabyGecko.getState().set({ feedRecent: [] }); break;
      case "WATCH_LEVELS":
        if (!TRADABLE.some((x) => x.id === act.marketId)) return { ok: false, reason: "UNAVAILABLE", detail: `${act.marketId} is not an AXIOR market` };
        useAlerts.getState().setLevelWatch(act.marketId, act.timeframe, act.on); break;
    }
    return chk;
  }, [router, qc]);
}
