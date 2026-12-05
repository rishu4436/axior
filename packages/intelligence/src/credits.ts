import type { KvStore } from "./kv";

/**
 * CoinGecko credit accounting and gating (owner budget, 2026-12-05):
 * 500,000 credits/month and 500 req/min observed; routine ceiling 350,000; reserve 150,000.
 * Accounting assumes 1 credit per upstream REST call (audit: /key moved ≤ 1 per call); months are UTC calendar months.
 */
export interface BudgetConfig {
  monthlyCredits: number;
  routineBudget: number;
  /** Fraction of the routine budget background (P2) work may use. */
  backgroundShare: number;
  /** Global requests/minute ceiling across all instances (headroom below the plan limit). */
  globalPerMinute: number;
  alertThresholds: number[];
}
export const DEFAULT_BUDGET: BudgetConfig = { monthlyCredits: 500_000, routineBudget: 350_000, backgroundShare: 0.4, globalPerMinute: 400, alertThresholds: [0.5, 0.75, 0.9, 1] };

export type Priority = "P0" | "P1" | "P2";
export interface UsageEvent { endpointKey: string; status: number; ok: boolean; at: number; priority: Priority }
export interface ProviderUsage { plan: string | null; monthlyCredit: number | null; usedThisMonth: number | null; remaining: number | null; syncedAt: number }
export interface CreditSnapshot {
  month: string;
  store: { kind: KvStore["kind"]; distributed: boolean };
  used: number;
  routineBudget: number;
  monthlyCredits: number;
  reserve: number;
  byEndpoint: { endpoint: string; credits: number }[];
  byPriority: Record<string, number>;
  daily: { day: string; credits: number }[];
  forecast: { projectedMonthTotal: number; projectedPctOfRoutine: number; dailyAverage: number; daysElapsed: number; daysInMonth: number };
  alerts: { level: "info" | "warn" | "critical"; message: string }[];
  provider: ProviderUsage | null;
  gate: Record<Priority, { allowed: boolean; reason: string }>;
}

const monthKey = (t: number) => new Date(t).toISOString().slice(0, 7);
const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);
const daysInMonth = (t: number) => { const d = new Date(t); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); };
const MONTH_TTL = 40 * 86400;

export class CreditLedger {
  constructor(readonly kv: KvStore, readonly cfg: BudgetConfig = DEFAULT_BUDGET, private now: () => number = Date.now) {}

  async record(e: UsageEvent) {
    const m = monthKey(e.at), d = dayKey(e.at);
    await Promise.all([
      this.kv.incrBy(`cg:cr:m:${m}`, 1, MONTH_TTL),
      this.kv.incrBy(`cg:cr:d:${d}`, 1, MONTH_TTL),
      this.kv.hincrBy(`cg:cr:ep:${m}`, e.endpointKey, 1, MONTH_TTL),
      this.kv.hincrBy(`cg:cr:pr:${m}`, e.priority, 1, MONTH_TTL),
      this.kv.hincrBy(`cg:cr:st:${d}`, e.ok ? "ok" : String(e.status || "network"), 1, MONTH_TTL),
    ]);
  }

  async used(at = this.now()) { return Number((await this.kv.get<number>(`cg:cr:m:${monthKey(at)}`)) ?? 0); }
  async usedToday(at = this.now()) { return Number((await this.kv.get<number>(`cg:cr:d:${dayKey(at)}`)) ?? 0); }

  async syncProvider(u: Omit<ProviderUsage, "syncedAt">) { await this.kv.set("cg:cr:provider", { ...u, syncedAt: this.now() }, MONTH_TTL); }
  async provider() { return this.kv.get<ProviderUsage>("cg:cr:provider"); }

  /** Priority gate. P0 (holdings / explicit user action) may use the reserve; P1 stops at the routine budget; P2 is capped by share and daily pace. */
  async decide(priority: Priority): Promise<{ allowed: boolean; reason: string }> {
    const t = this.now();
    const [used, today, prov] = await Promise.all([this.used(t), this.usedToday(t), this.provider()]);
    const providerRemaining = prov && prov.syncedAt > t - 6 * 3600_000 ? prov.remaining : null;
    const hardFloor = 2_000;
    if (providerRemaining != null && providerRemaining < hardFloor) return { allowed: false, reason: `provider reports ${providerRemaining} credits remaining` };
    if (priority === "P0") return used < this.cfg.monthlyCredits - hardFloor ? { allowed: true, reason: "P0 may use the reserve" } : { allowed: false, reason: "monthly credits exhausted" };
    if (priority === "P1") return used < this.cfg.routineBudget ? { allowed: true, reason: "within routine budget" } : { allowed: false, reason: `routine budget ${this.cfg.routineBudget} reached; reserve kept for holdings and explicit actions` };
    const bgCap = this.cfg.routineBudget * this.cfg.backgroundShare;
    const dailyPace = (bgCap / daysInMonth(t)) * 1.5;
    if (used >= this.cfg.routineBudget * 0.9) return { allowed: false, reason: "background work paused above 90% of the routine budget" };
    if (today >= dailyPace + this.cfg.routineBudget / daysInMonth(t)) return { allowed: false, reason: "daily pace exceeded" };
    return { allowed: true, reason: "within background share" };
  }

  /** Global per-minute limiter shared through the KV store. */
  async acquire(limitPerMinute: number): Promise<boolean> {
    const minute = Math.floor(this.now() / 60_000);
    const n = await this.kv.incrBy(`cg:rl:${minute}`, 1, 120);
    return n <= Math.min(limitPerMinute, this.cfg.globalPerMinute);
  }

  async snapshot(): Promise<CreditSnapshot> {
    const t = this.now();
    const m = monthKey(t);
    const dim = daysInMonth(t);
    const dayOfMonth = new Date(t).getUTCDate();
    const days = Array.from({ length: dayOfMonth }, (_, i) => `${m}-${String(i + 1).padStart(2, "0")}`);
    const [used, byEp, byPr, prov, ...daily] = await Promise.all([
      this.used(t), this.kv.hgetall(`cg:cr:ep:${m}`), this.kv.hgetall(`cg:cr:pr:${m}`), this.provider(),
      ...days.map((d) => this.kv.get<number>(`cg:cr:d:${d}`)),
    ]);
    const elapsed = Math.max(dayOfMonth - 1 + (t % 86_400_000) / 86_400_000, 1 / 24);
    const avg = used / elapsed;
    const projected = Math.round(avg * dim);
    const alerts: CreditSnapshot["alerts"] = [];
    for (const th of this.cfg.alertThresholds) if (used >= this.cfg.routineBudget * th) alerts.push({ level: th >= 1 ? "critical" : th >= 0.9 ? "warn" : "info", message: `${Math.round(th * 100)}% of the ${this.cfg.routineBudget.toLocaleString("en-US")} routine budget used` });
    if (projected > this.cfg.routineBudget) alerts.push({ level: "warn", message: `Forecast ${projected.toLocaleString("en-US")} credits this month exceeds the routine budget` });
    if (!this.kv.distributed) alerts.push({ level: "warn", message: "Usage accounting is per-instance (no distributed store configured); totals undercount across serverless instances" });
    const gate = { P0: await this.decide("P0"), P1: await this.decide("P1"), P2: await this.decide("P2") };
    return {
      month: m, store: { kind: this.kv.kind, distributed: this.kv.distributed }, used, routineBudget: this.cfg.routineBudget, monthlyCredits: this.cfg.monthlyCredits, reserve: this.cfg.monthlyCredits - this.cfg.routineBudget,
      byEndpoint: Object.entries(byEp).map(([endpoint, credits]) => ({ endpoint, credits })).sort((a, b) => b.credits - a.credits),
      byPriority: byPr,
      daily: days.map((day, i) => ({ day, credits: Number(daily[i] ?? 0) })),
      forecast: { projectedMonthTotal: projected, projectedPctOfRoutine: projected / this.cfg.routineBudget, dailyAverage: Math.round(avg), daysElapsed: Number(elapsed.toFixed(2)), daysInMonth: dim },
      alerts, provider: prov, gate,
    };
  }
}

/** Planned routine consumption (credits/month) for the scheduled and on-view workloads; documented in docs/INTELLIGENCE.md. */
export const ROUTINE_PLAN = [
  { workload: "Market lists, prices, charts (existing app, cached 30 s–5 min, shared)", creditsPerMonth: 120_000 },
  { workload: "Asset research (on view, ~25 endpoint calls per asset per cache window)", creditsPerMonth: 90_000 },
  { workload: "Market radar batch (registry assets, 15 min cadence, 3 calls)", creditsPerMonth: 9_000 },
  { workload: "Narratives (categories, trending, F&G, news, insights; 5–60 min TTL)", creditsPerMonth: 25_000 },
  { workload: "Collection cron (OI, supply, liquidity snapshots; daily on Hobby, hourly if enabled)", creditsPerMonth: 15_000 },
  { workload: "Portfolio / pre-trade (P0, on demand)", creditsPerMonth: 60_000 },
] as const;
