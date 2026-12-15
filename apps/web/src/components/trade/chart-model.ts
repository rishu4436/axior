import type { Candle } from "@axior/financial-engine";
import { create } from "zustand";

export type Ticket = {
  assetId: string;
  label: string;
  entry: number;
  qty: number;
  side: "BUY" | "SELL";
  worst?: number;
  expiresAt?: number;
  mode: "demo" | "live";
};
export const useChartTicket = create<{ draft: Ticket | null }>(() => ({ draft: null }));

export type Point = { time: number; price: number };
export type Tool = "line" | "trend" | "zone" | "fib" | "measure" | "note" | "anchor" | "alert";
export type Drawing = { kind: Tool; a: Point; b?: Point; text?: string; crossed?: boolean };
export const tools: Record<Tool, string> = {
  line: "Horizontal line",
  trend: "Trend line",
  zone: "Rectangle",
  fib: "Fibonacci",
  measure: "Measure",
  note: "Add note",
  anchor: "Anchor VWAP",
  alert: "Price alert",
};

export function readDrawings(key: string): Drawing[] {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? "[]");
    const valid = (p: Point) => p && Number.isFinite(p.price) && p.price > 0 && Number.isSafeInteger(p.time);
    return Array.isArray(stored)
      ? stored
          .filter(
            (d) => d && Object.hasOwn(tools, d.kind) && valid(d.a) && (!d.b || valid(d.b)) && (!d.text || typeof d.text === "string"),
          )
          .slice(-50)
      : [];
  } catch {
    return [];
  }
}

export type Plan = { short: boolean; entry: number; stop: number; target: number; size: number; fee: number; slip: number };
/** What-if only. Entry is already an estimated fill. Model additional adverse slippage on exit. */
export function projection(plan: Plan) {
  const { short, entry, stop, target, size, fee, slip } = plan;
  const sign = short ? -1 : 1;
  if (
    ![entry, stop, target, size].every((x) => Number.isFinite(x) && x > 0) ||
    ![fee, slip].every((x) => Number.isFinite(x) && x >= 0 && x < 10000) ||
    (entry - stop) * sign <= 0 ||
    (target - entry) * sign <= 0
  )
    return null;
  const f = fee / 10000,
    s = slip / 10000;
  const qty = size / entry;
  const pnl = (level: number) => {
    const exit = level * (1 - sign * s);
    return qty * ((exit - entry) * sign - (entry + exit) * f);
  };
  const loss = -pnl(stop),
    profit = pnl(target);
  const breakeven = (entry * (1 + sign * f)) / ((1 - sign * f) * (1 - sign * s));
  const exitCost = qty * target * s + qty * target * (1 - sign * s) * f;
  return { loss, profit, breakeven, exitCost, ratio: profit / loss, qty };
}

export function keyLevels(candles: Candle[], seconds: number, now: number) {
  const day = 86400,
    start = Math.floor(now / day) * day;
  const monday = start - ((Math.floor(start / day) + 3) % 7) * day;
  const levels: { title: string; price: number }[] = [];
  const range = (end: number, span: number, label: string) => {
    const prev = candles.filter((c) => c.time >= end - span && c.time < end);
    if (prev.length !== span / seconds || prev[0]?.time !== end - span) return;
    levels.push(
      { title: label + " high", price: Math.max(...prev.map((c) => c.high)) },
      { title: label + " low", price: Math.min(...prev.map((c) => c.low)) },
    );
  };
  range(start, day, "Prev day");
  range(monday, day * 7, "Prev week");
  const open = candles.find((c) => c.time === start);
  if (open && seconds <= day) levels.push({ title: "UTC open", price: open.open });
  const recent = candles.slice(-21, -1);
  if (recent.length === 20)
    levels.push(
      { title: "20 bar high", price: Math.max(...recent.map((c) => c.high)) },
      { title: "20 bar low", price: Math.min(...recent.map((c) => c.low)) },
    );
  return levels;
}

/** Close-binned profile is a proxy. No intrabar volume at price is inferred. */
export function profile(candles: Candle[], bins = 32) {
  const from = Math.min(...candles.map((c) => c.low)),
    high = Math.max(...candles.map((c) => c.high));
  if (!(high > from)) return [];
  const step = (high - from) / bins;
  const sums = Array.from({ length: bins }, () => 0);
  for (const c of candles) {
    const i = Math.min(bins - 1, Math.floor((c.close - from) / step));
    sums[i] = sums[i]! + (c.volume ?? 0);
  }
  const max = Math.max(...sums);
  return max ? sums.map((v, i) => ({ low: from + step * i, high: from + step * (i + 1), fraction: v / max })) : [];
}
