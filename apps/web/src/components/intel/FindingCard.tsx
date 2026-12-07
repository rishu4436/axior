"use client";
import { useState } from "react";
import { Info } from "lucide-react";
import { Badge, Panel } from "@/components/ui";
import { ago, fmtCompact, fmtNum, fmtUsd, shortAddr } from "@/lib/format";
import type { Availability, Finding, Metric } from "./types";

const AV_TONE: Record<Availability, "pos" | "warn" | "neg" | "neutral" | "brand"> = {
  AVAILABLE: "pos", PARTIAL: "warn", STALE: "warn", EMPTY: "neutral", ASSET_UNSUPPORTED: "neutral", ENTITLEMENT_DENIED: "warn", AUTH_FAILURE: "neg", INVALID_PARAM: "neg",
  TEMPORARY_UNAVAILABLE: "warn", BUDGET_DEFERRED: "warn", SCHEMA_MISMATCH: "neg", NOT_COLLECTED: "neutral", NOT_CONFIGURED: "neutral", NOT_IN_DOCS: "neutral", NOT_APPLICABLE: "neutral",
};
const AV_LABEL: Partial<Record<Availability, string>> = { ENTITLEMENT_DENIED: "Not in data plan", ASSET_UNSUPPORTED: "Not covered", BUDGET_DEFERRED: "Deferred (credit budget)", TEMPORARY_UNAVAILABLE: "Temporarily unavailable", NOT_COLLECTED: "Not collected yet" };

export function AvailabilityBadge({ a }: { a: Availability }) {
  return <Badge tone={AV_TONE[a]}>{AV_LABEL[a] ?? a.replaceAll("_", " ").toLowerCase()}</Badge>;
}

export function fmtMetric(m: Metric): string {
  const v = m.value;
  if (v == null) return "—";
  if (typeof v === "string") return v;
  switch (m.unit) {
    case "usd": return fmtUsd(v, { compact: Math.abs(v) >= 100_000 });
    case "price": return Math.abs(v) >= 1 ? fmtUsd(v) : `$${v.toPrecision(4)}`;
    case "pct": if (v !== 0 && Math.abs(v) < 0.001) return `${v > 0 ? "<" : ">−"}0.001%`; return `${v >= 0 ? "" : "−"}${fmtNum(Math.abs(v), Math.abs(v) < 1 ? 3 : 2)}%`;
    case "bps": return `${fmtNum(v, 1)} bps`;
    case "x": return `${fmtNum(v, 2)}×`;
    case "count": return Math.abs(v) >= 100_000 ? fmtCompact(v) : fmtNum(v, 0);
    case "ratio": return fmtNum(v, Math.abs(v) < 10 ? 3 : 1);
    default: return String(v);
  }
}
const isAddr = (s: unknown) => typeof s === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,90}$/.test(s);
const cell = (v: string | number | null) => (v == null ? "—" : typeof v === "number" ? (Math.abs(v) >= 1000 ? fmtNum(v, 0) : fmtNum(v, Math.abs(v) < 1 ? 4 : 2)) : isAddr(v) ? shortAddr(v, 4) : v);

function LineChart({ points, height = 64 }: { points: [number, number][]; height?: number }) {
  if (points.length < 2) return null;
  const w = 600, ys = points.map((p) => p[1]), min = Math.min(...ys), max = Math.max(...ys), span = max - min || 1;
  const t0 = points[0]![0], t1 = points[points.length - 1]![0], ts = t1 - t0 || 1;
  const d = points.map((p, i) => `${i ? "L" : "M"}${(((p[0] - t0) / ts) * w).toFixed(1)},${(height - ((p[1] - min) / span) * (height - 4) - 2).toFixed(1)}`).join(" ");
  const zeroY = min < 0 && max > 0 ? height - ((0 - min) / span) * (height - 4) - 2 : null;
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="h-16 w-full" aria-hidden>
      {zeroY != null && <line x1="0" x2={w} y1={zeroY} y2={zeroY} stroke="var(--border)" strokeDasharray="3 3" />}
      <path d={d} fill="none" stroke="var(--brand)" strokeWidth="1.25" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** One evidence-backed finding: values, then provenance (source, timestamps, method, caveats) on demand. */
export function FindingCard({ f, defaultRows = 8 }: { f: Finding; defaultRows?: number }) {
  const [prov, setProv] = useState(false);
  const [all, setAll] = useState(false);
  const usable = f.availability === "AVAILABLE" || f.availability === "PARTIAL" || f.availability === "STALE";
  const ts = f.sources.map((s) => s.sourceTimestamp ?? s.fetchedAt).filter(Boolean).sort().pop();
  const rows = f.table?.rows ?? [];
  return (
    <Panel
      className="min-w-0"
      title={<span className="flex items-center gap-2">{f.title}<AvailabilityBadge a={f.availability} /></span>}
      actions={<button onClick={() => setProv((x) => !x)} aria-expanded={prov} className="flex items-center gap-1 text-[11px] text-fg-3 hover:text-fg-2" title="Source, timestamp and methodology"><Info size={12} />{ts ? ago(Date.parse(ts)) : "source"}</button>}
    >
      <div className="space-y-3 p-3" data-testid={`finding-${f.kind}`}>
        {!usable && <p className="text-[12px] text-fg-3">{f.caveats[0] ?? "No data."}</p>}
        {usable && f.summary && <p className="text-[12px] text-fg-2">{f.summary}</p>}
        {usable && !!f.metrics?.length && (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 lg:grid-cols-4">
            {f.metrics.map((m) => (
              <div key={m.label} className="min-w-0">
                <dt className="truncate text-[11px] text-fg-3" title={m.hint}>{m.label}</dt>
                <dd className="num truncate text-[13px] text-fg">{fmtMetric(m)}</dd>
              </div>
            ))}
          </dl>
        )}
        {usable && f.series?.map((s) => (
          <div key={s.label}>
            <div className="mb-1 text-[11px] text-fg-3">{s.label} · {new Date(s.points[0]?.[0] ?? 0).toISOString().slice(0, 10)} → {new Date(s.points[s.points.length - 1]?.[0] ?? 0).toISOString().slice(0, 10)}</div>
            <LineChart points={s.points} />
          </div>
        ))}
        {usable && rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-[11px]">
              <thead className="text-fg-3"><tr className="border-b border-line">{f.table!.columns.map((c, i) => <th key={c} className={`px-2 py-1.5 font-medium ${i === 0 ? "text-left" : "text-right"}`}>{c}</th>)}</tr></thead>
              <tbody>
                {(all ? rows : rows.slice(0, defaultRows)).map((r, i) => (
                  <tr key={i} className="border-b border-line/50 last:border-0">
                    {r.map((v, j) => <td key={j} className={`num px-2 py-1 align-top ${typeof v === "string" && v.length > 60 ? "min-w-[14rem] whitespace-normal text-left text-fg-2" : j === 0 ? "text-left" : "text-right"}`} title={typeof v === "string" ? v : undefined}>{cell(v)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > defaultRows && <button onClick={() => setAll((x) => !x)} className="mt-1 text-[11px] text-brand-fg hover:underline">{all ? "Show fewer" : `Show all ${rows.length} rows`}</button>}
          </div>
        )}
        {prov && (
          <div className="rounded-md border border-line bg-bg p-2 text-[11px] text-fg-2" data-testid="provenance">
            <p><span className="text-fg-3">Method: </span>{f.method}</p>
            <ul className="mt-1 space-y-0.5">
              {f.sources.map((s, i) => (
                <li key={i}><span className="text-fg-3">Source: </span>{s.url ? <a href={s.url} target="_blank" rel="noreferrer" className="hover:underline">{s.provider}</a> : s.provider} <code className="text-fg-3">{s.endpoint}</code>{s.fetchedAt && <> · fetched {new Date(s.fetchedAt).toLocaleString()}</>}{s.sourceTimestamp && <> · data as of {new Date(s.sourceTimestamp).toLocaleString()}</>}</li>
              ))}
            </ul>
            {f.caveats.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-4 text-fg-3">{f.caveats.map((c) => <li key={c}>{c}</li>)}</ul>}
            <p className="mt-1 text-fg-3">Computed {new Date(f.computedAt).toLocaleString()} · id {f.id}</p>
          </div>
        )}
      </div>
    </Panel>
  );
}
