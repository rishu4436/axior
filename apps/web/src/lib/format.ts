/** Display formatting only. Accounting never uses these. */
export function fmtUsd(v: number | null | undefined, opts: { compact?: boolean; dp?: number } = {}): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (v < 0) return "−" + fmtUsd(-v, opts);
  if (opts.compact && Math.abs(v) >= 1e3) {
    return "$" + Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(v);
  }
  const dp = opts.dp ?? (Math.abs(v) >= 1000 ? 2 : Math.abs(v) >= 1 ? 2 : Math.abs(v) >= 0.01 ? 4 : 8);
  return "$" + v.toLocaleString("en-US", { minimumFractionDigits: Math.min(dp, 2), maximumFractionDigits: dp });
}
export function fmtNum(v: number | null | undefined, dp = 2): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toLocaleString("en-US", { maximumFractionDigits: dp });
}
export function fmtPct(v: number | null | undefined, dp = 2, signed = true): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${signed && v > 0 ? "+" : ""}${v.toFixed(dp)}%`;
}
export function fmtCompact(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(v);
}
export function ago(ts: number | null | undefined, now = Date.now()): string {
  if (!ts) return "unknown";
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
export function shortAddr(a: string, n = 4): string {
  return a.length > 2 * n + 2 ? `${a.slice(0, n)}…${a.slice(-n)}` : a;
}
export const changeClass = (v: number | null | undefined) => (v == null ? "text-fg-3" : v > 0 ? "text-pos" : v < 0 ? "text-neg" : "text-fg-2");
