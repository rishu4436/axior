"use client";
import type { ReactNode } from "react";
import { ago } from "@/lib/format";

export type CapStatus = "VERIFIED_LIVE" | "VERIFIED_FORK" | "VERIFIED_PAPER" | "IMPLEMENTED_UNVERIFIED" | "READ_ONLY" | "BLOCKED_EXTERNAL_DEPENDENCY" | "NOT_IMPLEMENTED";

const STATUS_STYLE: Record<CapStatus, string> = {
  VERIFIED_LIVE: "bg-pos-soft text-pos",
  VERIFIED_FORK: "bg-pos-soft text-pos",
  VERIFIED_PAPER: "bg-mint-soft text-mint",
  IMPLEMENTED_UNVERIFIED: "bg-warn-soft text-warn",
  READ_ONLY: "bg-brand-soft text-brand-fg",
  BLOCKED_EXTERNAL_DEPENDENCY: "bg-neg-soft text-neg",
  NOT_IMPLEMENTED: "bg-raised text-fg-3",
};

export function StatusBadge({ status }: { status: CapStatus }) {
  return <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium tracking-wide ${STATUS_STYLE[status]}`}>{status.replaceAll("_", " ")}</span>;
}

export function Badge({ children, tone = "neutral", title }: { children: ReactNode; tone?: "neutral" | "brand" | "mint" | "pos" | "neg" | "warn"; title?: string }) {
  const t = { neutral: "bg-raised text-fg-2", brand: "bg-brand-soft text-brand-fg", mint: "bg-mint-soft text-mint", pos: "bg-pos-soft text-pos", neg: "bg-neg-soft text-neg", warn: "bg-warn-soft text-warn" }[tone];
  return <span title={title} className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${t}`}>{children}</span>;
}

export function Panel({ children, className = "", title, actions }: { children: ReactNode; className?: string; title?: ReactNode; actions?: ReactNode }) {
  return (
    <section className={`rounded-[var(--radius-card)] border border-line bg-surface ${className}`}>
      {(title || actions) && (
        <header className="flex h-10 items-center justify-between border-b border-line px-3">
          <h2 className="text-[12px] font-semibold text-fg">{title}</h2>
          <div className="flex items-center gap-2">{actions}</div>
        </header>
      )}
      {children}
    </section>
  );
}

export function SourceTag({ source, fetchedAt, cacheStatus, className = "" }: { source?: string; fetchedAt?: number; cacheStatus?: string; className?: string }) {
  if (!source) return null;
  const stale = cacheStatus?.includes("STALE");
  const href = /geckoterminal/i.test(source) ? "https://www.geckoterminal.com/" : /coingecko/i.test(source) ? "https://www.coingecko.com/en/api/" : null;
  const label = (
    <span className={`inline-flex min-w-0 items-center gap-1.5 text-[11px] text-fg-3 ${className}`} title={`Source: ${source}${cacheStatus ? ` · cache ${cacheStatus}` : ""}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${stale ? "bg-warn" : "bg-pos"}`} aria-hidden />
      <span className="truncate">{source.replace(/^coingecko:/, "CoinGecko ")}</span>
      <span>· {stale ? "stale, " : ""}{ago(fetchedAt)}</span>
    </span>
  );
  return href ? <a href={href} target="_blank" rel="noreferrer" className="inline-flex min-w-0 hover:underline">{label}</a> : label;
}

export function EmptyState({ title, body, action, icon }: { title: string; body?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="empty-state flex flex-col items-center justify-center gap-2 px-6 py-8 text-center">
      {icon && <div className="text-fg-3">{icon}</div>}
      <p className="text-[13px] font-medium text-fg">{title}</p>
      {body && <div className="max-w-md text-[12px] text-fg-3">{body}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorNote({ error }: { error: unknown }) {
  const msg = error instanceof Error ? error.message : String(error);
  const restricted = /not available on the/.test(msg);
  return (
    <div role="alert" className={`m-3 rounded-md border px-3 py-2 text-[12px] ${restricted ? "border-warn/30 bg-warn-soft text-warn" : "border-neg/30 bg-neg-soft text-neg"}`}>
      {restricted ? "Unavailable on current data plan: " : "Data unavailable: "}
      {msg}
    </div>
  );
}

export function Sparkline({ data, width = 96, height = 28, className = "" }: { data: number[] | null; width?: number; height?: number; className?: string }) {
  if (!data || data.length < 2) return <span className="text-fg-3">—</span>;
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const step = width / (data.length - 1);
  const pts = data.map((v, i) => `${(i * step).toFixed(1)},${(height - ((v - min) / span) * (height - 2) - 1).toFixed(1)}`).join(" ");
  const up = data[data.length - 1]! >= data[0]!;
  return (
    <svg width={width} height={height} className={className} aria-hidden>
      <polyline points={pts} fill="none" stroke={up ? "var(--pos)" : "var(--neg)"} strokeWidth="1.25" />
    </svg>
  );
}

export function Segmented<T extends string | number>({ value, options, onChange, size = "sm", label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; size?: "sm" | "md"; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border border-line bg-bg p-0.5">
      {options.map((o) => (
        <button
          key={String(o.value)}
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-[5px] ${size === "sm" ? "px-2 py-0.5 text-[11px]" : "px-3 py-1 text-[12px]"} font-medium transition-colors ${value === o.value ? "bg-raised text-fg" : "text-fg-3 hover:text-fg-2"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
