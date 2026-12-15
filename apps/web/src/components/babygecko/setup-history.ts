import type { Feed } from "../trade/ChartCanvas";
import { assessPlan, type Analysis, type PlanInput } from "./trade-plan";

export type Outcome = "pending" | "target" | "invalidated" | "expired" | "ambiguous" | "missing";
export interface Setup {
  key: string;
  at: number;
  observed: number;
  entry: number;
  stop: number;
  target: number;
  short: boolean;
  outcome: Outcome;
  end: number;
}

export function scope(feed: Feed, futures: boolean) {
  return JSON.stringify([
    feed.coinId,
    feed.pool?.address ?? feed.source ?? "global",
    feed.seconds,
    futures ? "perp" : "spot",
  ]);
}

export function snapshot(feed: Feed, futures: boolean, a: Analysis, observed: number): Setup | null {
  if (a.state !== "ready" || !a.closeTime || !a.plan || !feed.seconds) return null;
  const { entry, stop, target, short } = a.plan;
  const end = a.closeTime + feed.seconds * 1000;
  if (observed < a.closeTime || observed >= end) return null;
  return { key: scope(feed, futures), at: a.closeTime, observed, end, entry, stop, target, short, outcome: "pending" };
}

export function addSetup(rows: Setup[], item: Setup) {
  if (rows.some((r) => r.key === item.key && r.at === item.at)) return rows;
  return [item, ...rows].slice(0, 500);
}

// A generated plan expires at the next close. A high and low alone cannot establish touch order.
export function outcome(item: Setup, data: Feed, cutoff: number): Outcome {
  if (cutoff < item.end) return "pending";
  const matches = data.candles.filter((c) => c.time * 1000 === item.at);
  const b = matches[0];
  if (
    !b ||
    matches.length !== 1 ||
    ![b.open, b.high, b.low, b.close].every((x) => Number.isFinite(x) && x > 0) ||
    b.high < Math.max(b.open, b.close) ||
    b.low > Math.min(b.open, b.close) ||
    !Number.isFinite(b.volume) ||
    !(b.volume! > 0)
  )
    return "missing";
  const invalid = item.short ? b.high >= item.stop : b.low <= item.stop;
  const target = item.short ? b.low <= item.target : b.high >= item.target;
  if (invalid && target) return "ambiguous";
  return invalid ? "invalidated" : target ? "target" : "expired";
}

export function reconcile(rows: Setup[], data: Feed, futures: boolean, cutoff: number) {
  const key = scope(data, futures);
  let changed = false;
  const next = rows.map((row) => {
    if (row.key !== key || row.end > cutoff || (row.outcome !== "pending" && row.outcome !== "missing")) return row;
    const final = outcome(row, data, cutoff);
    if (final === row.outcome) return row;
    changed = true;
    return { ...row, outcome: final };
  });
  return changed ? next : rows;
}

export function totals(rows: Setup[]) {
  const counts = { target: 0, invalidated: 0, expired: 0, pending: 0, missing: 0, ambiguous: 0 };
  for (const row of rows) counts[row.outcome]++;
  const scored = counts.target + counts.invalidated + counts.expired;
  return { ...counts, scored, hitRate: scored ? counts.target / scored : null };
}

// Evaluate only the 61 bars visible at each confirmation close. Hold out the next bar for scoring.
export function replay(input: PlanInput, extended = false) {
  const { data, now, fetchedAt, futures } = input;
  const rows: Setup[] = [];
  const failures = new Map<string, number>();
  let checked = 0,
    skipped = 0;
  if (
    !data?.seconds ||
    !fetchedAt ||
    input.stale ||
    data.stale ||
    data.pool?.stale ||
    now - fetchedAt > 300000 ||
    fetchedAt > now + 10000
  )
    return { rows, checked, skipped, failures, more: false };
  const step = data.seconds * 1000;
  const cutoff = Math.min(now, fetchedAt);
  const closed = data.candles.filter((c) => c.time * 1000 + step <= cutoff);
  const bars = closed.slice(extended ? -1061 : -311);
  for (let i = 60; i < bars.length; i++) {
    const at = bars[i]!.time * 1000 + step;
    if (at + step > cutoff) break;
    const result = assessPlan({
      data: { ...data, candles: bars.slice(i - 60, i + 1) },
      futures,
      now: at,
      fetchedAt: at,
      stale: false,
      capital: 1000,
      riskPct: 1,
    });
    if (result.state === "unavailable") {
      skipped++;
      continue;
    }
    checked++;
    for (const check of result.checks) {
      if (!check.pass) failures.set(check.label, (failures.get(check.label) ?? 0) + 1);
    }
    const row = snapshot(data, futures, result, at);
    if (row) rows.unshift({ ...row, outcome: outcome(row, data, cutoff) });
  }
  return { rows, checked, skipped, failures, more: !extended && closed.length > 311 };
}
