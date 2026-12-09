"use client";
import { useState } from "react";
import { DEFAULT_THRESHOLDS, type Thresholds } from "@axior/alerts";
import { TRADABLE } from "@/lib/assets";
import { useAlerts } from "@/store/alerts";
import { useHydrated } from "@/lib/hooks";
import { Badge, Panel } from "@/components/ui";
import { AlertItem, useActiveAlerts } from "./AlertList";
import { useLevelWatches, useMonitorScope } from "./AlertEngine";
import { zonesMaxAgeMs } from "@axior/alerts";

const sym = (id: string) => TRADABLE.find((a) => a.id === id)?.symbol ?? id;
const FIELDS: { k: keyof Thresholds; label: string; unit: "%" | "x" | "min" }[] = [
  { k: "liqDistanceWarn", label: "Liquidation distance: warning", unit: "%" },
  { k: "liqDistanceCritical", label: "Liquidation distance: critical", unit: "%" },
  { k: "healthWarn", label: "Loan health: warning", unit: "x" },
  { k: "healthCritical", label: "Loan health: critical", unit: "x" },
  { k: "borrowDailyOfMarginWarn", label: "Perp borrow per day, share of margin: warning", unit: "%" },
  { k: "rateChangeRelWarn", label: "Financing rate change (relative)", unit: "%" },
  { k: "collateralDropWarn", label: "Collateral drop from cost: warning", unit: "%" },
  { k: "markMaxAgeMs", label: "Max price age", unit: "min" },
  { k: "levelApproachPct", label: "Level alerts: approaching within", unit: "%" },
];
const toUi = (k: keyof Thresholds, v: number, unit: string) => (unit === "%" ? +(v * 100).toFixed(4) : unit === "min" ? v / 60_000 : v);
const fromUi = (v: number, unit: string) => (unit === "%" ? v / 100 : unit === "min" ? v * 60_000 : v);

export function ProtectionCenter() {
  const hydrated = useHydrated();
  const alerts = useActiveAlerts();
  const { events, thresholds, browserNotify, lastEvaluatedAt, set } = useAlerts();
  const scope = useMonitorScope();
  const levelWatches = useLevelWatches();
  const setLevelWatch = useAlerts((s) => s.setLevelWatch);
  const [perm, setPerm] = useState<string>(typeof Notification !== "undefined" ? Notification.permission : "unsupported");
  if (!hydrated) return null;
  const enableBrowser = async () => {
    if (typeof Notification === "undefined") return;
    const p = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    setPerm(p);
    set({ browserNotify: p === "granted" });
  };
  return (
    <section id="protection" className="space-y-3" data-testid="protection-center">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-semibold">Protection</h2>
          <p className="text-[12px] text-fg-3">Deterministic monitors for liquidation risk, borrowing cost, financing changes, collateral and RWA-specific risks. They watch only what you hold, watch or open. Alerts link to a review page; nothing is ever traded automatically.</p>
        </div>
        <span className="text-[11px] text-fg-3">{lastEvaluatedAt ? `Evaluated ${new Date(lastEvaluatedAt).toLocaleTimeString()}` : "Waiting for first evaluation"} · every 30 s</span>
      </div>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Panel title={`Active alerts (${alerts.length})`}>
          <div className="p-3 text-[12px]" data-testid="active-alerts">
            {alerts.length ? <ul>{alerts.map((a) => <AlertItem key={a.key} a={a} />)}</ul> : <p className="text-fg-3">No active alerts.</p>}
          </div>
        </Panel>
        <div className="space-y-3">
          <Panel title="Monitored assets">
            <div className="space-y-1.5 p-3 text-[12px]" data-testid="monitor-scope">
              {(["held", "watched", "investigated"] as const).map((k) => (
                <div key={k} className="flex gap-2"><span className="w-24 shrink-0 capitalize text-fg-3">{k}</span><span className="flex flex-wrap gap-1">{scope[k].length ? scope[k].map((id) => <Badge key={id}>{sym(id)}</Badge>) : <span className="text-fg-3">—</span>}</span></div>
              ))}
              <p className="pt-1 text-[11px] text-fg-3">Held covers demo positions and loans{scope.walletConnected ? " plus your connected wallet's verified balances" : "; connect a wallet to include its balances"}. Watched comes from your watchlist. Investigated lists assets you opened recently.</p>
            </div>
          </Panel>
          <Panel title={`Level alerts (${levelWatches.length})`}>
            <div className="space-y-1.5 p-3 text-[12px]" data-testid="level-watches">
              {levelWatches.length ? levelWatches.map((w) => {
                const fresh = w.computedAt != null && Date.now() - w.computedAt <= zonesMaxAgeMs(w.timeframe);
                return (
                  <div key={`${w.assetId}:${w.timeframe}`} className="flex items-center justify-between gap-2" data-testid="level-watch">
                    <span><Badge>{w.symbol}</Badge> <span className="text-fg-2">{w.timeframe === "1D" ? "daily" : w.timeframe} zones</span> <span className="text-[11px] text-fg-3">{w.computedAt == null ? "· zones unavailable, not evaluated" : fresh ? `· ${w.zones.length} zone(s), computed ${new Date(w.computedAt).toLocaleTimeString()}` : "· zones stale, paused until refreshed"}</span></span>
                    <button className="text-[11px] text-brand-fg" onClick={() => setLevelWatch(w.assetId, w.timeframe, false)} data-testid="level-watch-remove">Remove</button>
                  </div>
                );
              }) : <p className="text-fg-3">None. Ask BabyGecko “alert me when SOL nears 1h resistance”, or use “Alert me near these levels” under a levels answer.</p>}
              <p className="pt-1 text-[11px] text-fg-3">In-app monitoring while open: “approaching” uses the live price; “confirmed breakout” needs 2 closed candles beyond the zone edge + 0.15×ATR. No push, no background checks. Mute any single alert from its row.</p>
            </div>
          </Panel>
          <Panel title="Delivery">
            <div className="space-y-1.5 p-3 text-[12px]" data-testid="channels">
              <div className="flex justify-between"><span>In-app (bell + this page)</span><Badge tone="pos">On</Badge></div>
              <div className="flex items-center justify-between gap-2"><span>Browser notification (warning+)</span>
                {browserNotify ? <button className="text-[11px] text-brand-fg" onClick={() => set({ browserNotify: false })}>Turn off</button> : perm === "denied" ? <span className="text-[11px] text-fg-3">Blocked by browser</span> : perm === "unsupported" ? <span className="text-[11px] text-fg-3">Unsupported</span> : <button className="text-[11px] text-brand-fg" onClick={enableBrowser}>Enable</button>}
              </div>
              <div className="flex justify-between text-fg-3"><span>Email / webhook / push</span><span className="text-[11px]">Not configured</span></div>
              <p className="pt-1 text-[11px] text-fg-3">Channels implement one interface (`NotificationChannel`). A server channel needs an owner-approved destination, so none is enabled.</p>
            </div>
          </Panel>
        </div>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Thresholds" actions={<button className="text-[11px] text-brand-fg" onClick={() => set({ thresholds: DEFAULT_THRESHOLDS })}>Reset</button>}>
          <div className="grid gap-x-4 gap-y-1.5 p-3 text-[12px] sm:grid-cols-2" data-testid="thresholds">
            {FIELDS.map((f) => (
              <label key={f.k} className="flex items-center justify-between gap-2 text-fg-3">{f.label}
                <span className="flex items-center gap-1"><input aria-label={f.label} className="num h-7 w-16 rounded border border-line bg-surface px-1.5 text-right text-fg" defaultValue={toUi(f.k, thresholds[f.k], f.unit)} onBlur={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v > 0) set({ thresholds: { ...thresholds, [f.k]: fromUi(v, f.unit) } }); }} />{f.unit}</span>
              </label>
            ))}
          </div>
        </Panel>
        <Panel title="History">
          <ul className="max-h-[240px] overflow-auto p-3 text-[11px]" data-testid="alert-history">
            {events.length ? events.slice(0, 50).map((e, i) => (
              <li key={i} className="flex gap-2 border-t border-line/60 py-1 first:border-0"><span className="num w-16 shrink-0 text-fg-3">{new Date(e.at).toLocaleTimeString()}</span><span className={e.event === "resolved" ? "text-pos" : e.severity === "critical" ? "text-neg" : e.severity === "warning" ? "text-warn" : "text-fg-2"}>{e.event}</span><span className="min-w-0 truncate text-fg-2" title={e.title}>{e.title}</span></li>
            )) : <li className="text-fg-3">No events yet.</li>}
          </ul>
        </Panel>
      </div>
    </section>
  );
}
