"use client";
import { create } from "zustand";
import { addSetup, reconcile, snapshot, type Setup } from "./setup-history";
import type { Analysis, PlanInput } from "./trade-plan";

const key = "axior:babygecko:observed:v1";
const states = new Set(["pending", "target", "invalidated", "expired", "ambiguous", "missing"]);
function valid(row: Setup) {
  return (
    row &&
    typeof row.key === "string" &&
    typeof row.short === "boolean" &&
    states.has(row.outcome) &&
    [row.entry, row.stop, row.target, row.at, row.end, row.observed].every((n) => Number.isFinite(n) && n > 0) &&
    row.end > row.at &&
    row.observed >= row.at &&
    row.observed < row.end &&
    (row.short ? row.stop > row.entry && row.entry > row.target : row.stop < row.entry && row.entry < row.target)
  );
}

export const useRecord = create<{ rows: Setup[]; temporary: boolean; loaded: boolean }>(() => ({
  rows: [],
  temporary: false,
  loaded: false,
}));

export function syncRecord(input: Omit<PlanInput, "now" | "capital" | "riskPct">, analysis?: Analysis) {
  if (typeof window === "undefined") return;
  const prev = useRecord.getState();
  let rows = prev.rows,
    temporary = prev.temporary;
  if (!prev.loaded) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) ?? "[]");
      if (Array.isArray(parsed)) rows = parsed.filter(valid).slice(0, 500);
    } catch {
      temporary = true;
    }
  }
  const before = rows;
  const { data, stale, futures, fetchedAt } = input;
  const now = Date.now();
  if (
    data &&
    !data.stale &&
    !stale &&
    !data.pool?.stale &&
    fetchedAt &&
    fetchedAt <= now + 10000 &&
    now - fetchedAt <= 300000
  ) {
    rows = reconcile(rows, data, futures, Math.min(fetchedAt, now));
    const observed = analysis && snapshot(data, futures, analysis, now);
    if (observed) rows = addSetup(rows, observed);
  }
  if (rows !== before && !temporary) {
    try {
      localStorage.setItem(key, JSON.stringify(rows));
    } catch {
      temporary = true;
    }
  }
  if (!prev.loaded || rows !== prev.rows) useRecord.setState({ rows, temporary, loaded: true });
}
