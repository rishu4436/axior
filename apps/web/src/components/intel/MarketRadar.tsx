"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Settings2 } from "lucide-react";
import { api } from "@/lib/api";
import { Badge, EmptyState, ErrorNote, Panel } from "@/components/ui";
import { useMonitorScope } from "@/components/alerts/AlertEngine";
import { ago } from "@/lib/format";
import type { Finding } from "./types";

interface RuleDef { id: string; label: string; unit: string; defaultThreshold: number; description: string; scope: "registry" | "scope" }
interface Coverage { rule: string; enabled: boolean; threshold: number; evaluated: number; alerts: number; note: string | null }
interface RadarResp { alerts: Finding<{ observed: number; threshold: number; unit: string; baseline: string }>[]; coverage: Coverage[]; scope: string[]; at: string; errors: string[]; rules: RuleDef[]; limited?: string }
type Cfg = Record<string, { enabled: boolean; threshold?: number }>;
const KEY = "axior.radar.v1";
const load = (): Cfg => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { return {}; } };

/** Market Radar (owner brief §5): configurable scanners; every alert links to the research workspace to investigate. */
export function MarketRadar() {
  const scope = useMonitorScope();
  const scopeIds = useMemo(() => [...new Set([...scope.held, ...scope.watched, ...scope.investigated])].slice(0, 8), [scope]);
  const [cfg, setCfg] = useState<Cfg>(() => (typeof window === "undefined" ? {} : load()));
  const [edit, setEdit] = useState(false);
  const [filter, setFilter] = useState<string>("all");
  const qs = useMemo(() => {
    const p = new URLSearchParams({ scope: scopeIds.join(",") });
    const off = Object.entries(cfg).filter(([, v]) => !v.enabled).map(([k]) => k);
    if (off.length) p.set("off", off.join(","));
    for (const [k, v] of Object.entries(cfg)) if (v.threshold != null) p.set(`t.${k}`, String(v.threshold));
    return p.toString();
  }, [cfg, scopeIds]);
  const q = useQuery({ queryKey: ["radar", qs], queryFn: () => api<RadarResp>(`/api/v1/intelligence/radar?${qs}`), refetchInterval: 5 * 60_000, staleTime: 60_000 });
  const save = (next: Cfg) => { setCfg(next); localStorage.setItem(KEY, JSON.stringify(next)); };
  const d = q.data?.data;
  const alerts = (d?.alerts ?? []).filter((a) => filter === "all" || a.kind === `radar.${filter}`);
  return (
    <Panel title={<span className="flex items-center gap-2">Market Radar{d && <Badge tone={d.alerts.length ? "warn" : "neutral"}>{d.alerts.length} alert{d.alerts.length === 1 ? "" : "s"}</Badge>}</span>}
      actions={<button onClick={() => setEdit((x) => !x)} aria-expanded={edit} className="flex items-center gap-1 text-[11px] text-fg-3 hover:text-fg-2"><Settings2 size={12} />Configure</button>}>
      <div className="space-y-2 p-3" data-testid="market-radar">
        <p className="text-[11px] text-fg-3">Unusual measurements against each asset&apos;s own baseline. Not evidence of manipulation or insider activity, and not trading opportunities. Per-asset scanners cover your held, watched and recently researched assets{scopeIds.length ? `: ${scopeIds.map((x) => x.toUpperCase()).join(", ")}` : " (none yet)"}.</p>
        {edit && d && (
          <div className="grid gap-1.5 rounded-md border border-line bg-bg p-2 sm:grid-cols-2">
            {d.rules.map((r) => { const c = cfg[r.id] ?? { enabled: true }; return (
              <label key={r.id} className="flex items-center gap-2 text-[11px]" title={r.description}>
                <input type="checkbox" checked={c.enabled} onChange={(e) => save({ ...cfg, [r.id]: { ...c, enabled: e.target.checked } })} />
                <span className="min-w-0 flex-1 truncate text-fg-2">{r.label}</span>
                <input aria-label={`${r.label} threshold`} type="number" step="any" className="num w-16 rounded border border-line bg-surface px-1 py-0.5 text-right" value={c.threshold ?? r.defaultThreshold} onChange={(e) => save({ ...cfg, [r.id]: { ...c, threshold: Number(e.target.value) } })} />
                <span className="w-20 truncate text-fg-3">{r.unit}</span>
              </label>
            ); })}
            <button onClick={() => save({})} className="justify-self-start text-[11px] text-brand-fg hover:underline">Reset to defaults</button>
          </div>
        )}
        {d && d.alerts.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {["all", ...new Set(d.alerts.map((a) => a.kind.replace("radar.", "")))].map((k) => <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)} className={`rounded border px-2 py-0.5 text-[11px] ${filter === k ? "border-brand bg-brand-soft text-brand-fg" : "border-line text-fg-3"}`}>{k === "all" ? "All" : d.rules.find((r) => r.id === k)?.label ?? k}</button>)}
          </div>
        )}
        {q.isLoading && <p className="text-[12px] text-fg-3">Scanning…</p>}
        {q.error && <ErrorNote error={q.error} />}
        {d && d.alerts.length === 0 && <EmptyState title="Nothing unusual right now" body="All enabled scanners are within their thresholds for the assets they cover." />}
        <ul className="divide-y divide-line/60">
          {alerts.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[12px]">
              <span className="font-medium text-fg">{a.title}</span>
              <span className="min-w-0 flex-1 text-fg-2">{a.summary}</span>
              <span className="text-[11px] text-fg-3" title={a.method}>vs {a.value?.baseline}</span>
              <Link href={`/intelligence/asset/${a.subject}`} className="text-[11px] text-brand-fg hover:underline">Investigate →</Link>
            </li>
          ))}
        </ul>
        {d && (
          <details className="text-[11px] text-fg-3">
            <summary className="cursor-pointer">Coverage · scanned {ago(Date.parse(d.at))}{d.errors.length ? ` · ${d.errors.length} input(s) unavailable` : ""}</summary>
            <table className="mt-1 w-full"><tbody>
              {d.coverage.map((c) => <tr key={c.rule} className="border-b border-line/40"><td className="py-0.5 pr-2 text-fg-2">{d.rules.find((r) => r.id === c.rule)?.label}</td><td className="num pr-2 text-right">{c.enabled ? `${c.evaluated} assets` : "off"}</td><td className="num pr-2 text-right">{c.alerts} alerts</td><td>{c.note}</td></tr>)}
            </tbody></table>
            {d.errors.length > 0 && <p className="mt-1">Unavailable inputs: {d.errors.join("; ")}</p>}
            {d.limited && <p className="mt-1 text-warn">{d.limited}</p>}
          </details>
        )}
      </div>
    </Panel>
  );
}
