/**
 * Execution report (spec §11) over the user's own receipts. Pure math; the caller supplies fills and labels their provenance.
 * Shortfall is measured against the reference price recorded at fill time: for a buy, paying above reference is a cost; for a sell,
 * receiving below reference is a cost. Negative shortfall = favorable. Fees are added separately when known.
 */
export type ReceiptLabel = "PAPER" | "FORK" | "MAINNET_SETTLED";
export interface ExecFill { id: string; at: number; side: "BUY" | "SELL"; symbol: string; quantity: number; referencePrice: number | null; fillPrice: number; fee: number | null; label: ReceiptLabel; priceSource?: string; priceObservedAt?: number }
export interface ExecRow extends ExecFill { notional: number; shortfallBps: number | null; shortfallUsd: number | null; totalCostUsd: number | null; missing: string[] }
export interface ExecSummary { count: number; measured: number; omitted: number; notional: number; weightedBps: number | null; shortfallUsd: number; feesUsd: number; totalCostUsd: number; worst: ExecRow | null; labels: ReceiptLabel[] }

export function execRow(f: ExecFill): ExecRow {
  const missing: string[] = [];
  const notional = f.quantity * f.fillPrice;
  let bps: number | null = null, usd: number | null = null;
  if (f.referencePrice == null || !(f.referencePrice > 0)) missing.push("reference price");
  else {
    const sign = f.side === "BUY" ? 1 : -1;
    bps = (sign * (f.fillPrice - f.referencePrice) / f.referencePrice) * 1e4;
    usd = sign * (f.fillPrice - f.referencePrice) * f.quantity;
  }
  if (f.fee == null) missing.push("fee");
  const total = usd == null ? null : usd + (f.fee ?? 0);
  return { ...f, notional, shortfallBps: bps, shortfallUsd: usd, totalCostUsd: total, missing };
}

export function execSummary(rows: ExecRow[]): ExecSummary {
  const m = rows.filter((r) => r.shortfallBps != null);
  const notional = m.reduce((s, r) => s + r.notional, 0);
  const weightedBps = notional > 0 ? m.reduce((s, r) => s + r.shortfallBps! * r.notional, 0) / notional : null;
  const shortfallUsd = m.reduce((s, r) => s + r.shortfallUsd!, 0);
  const feesUsd = rows.reduce((s, r) => s + (r.fee ?? 0), 0);
  const worst = m.length ? m.reduce((a, b) => (b.shortfallBps! > a.shortfallBps! ? b : a)) : null;
  return { count: rows.length, measured: m.length, omitted: rows.length - m.length, notional, weightedBps, shortfallUsd, feesUsd, totalCostUsd: shortfallUsd + m.reduce((s, r) => s + (r.fee ?? 0), 0), worst, labels: [...new Set(rows.map((r) => r.label))] };
}

/** CSV with formula-injection escaping (cells starting with = + - @ tab or CR are prefixed with '). */
export function toCsv(head: string[], rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    if (v == null) return "";
    let s = String(v);
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [head, ...rows].map((r) => r.map(cell).join(",")).join("\n");
}

/** "this week" → 7d, "today"/"24h" → 1d, "this month"/"30d" → 30d, else null (all receipts). */
export function execWindowDays(text: string): number | null {
  if (/\b(today|24\s*h(ours?)?|last day)\b/i.test(text)) return 1;
  if (/\b(this week|7\s*d(ays?)?|last week|weekly)\b/i.test(text)) return 7;
  if (/\b(this month|30\s*d(ays?)?|last month|monthly)\b/i.test(text)) return 30;
  return null;
}
