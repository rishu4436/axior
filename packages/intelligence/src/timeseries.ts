import type { SqlExecutor } from "./kv";

/**
 * AXIOR-collected observations (funding, borrow rates, OI, supply, liquidity).
 * One series per (series, venue, subject): venues are never mixed. Coverage is always reported with the data.
 */
export interface Observation<V = Record<string, unknown>> { series: string; venue: string; subject: string; observedAt: number; value: V; source: string }
export interface Coverage { series: string; venue: string; subject: string; firstAt: number | null; lastAt: number | null; count: number }

export interface ObservationStore {
  readonly kind: "memory" | "postgres";
  readonly persistent: boolean;
  append(obs: Observation[]): Promise<number>;
  range<V = Record<string, unknown>>(series: string, venue: string, subject: string, fromMs?: number, toMs?: number): Promise<Observation<V>[]>;
  coverage(series?: string): Promise<Coverage[]>;
}

export class MemoryObservationStore implements ObservationStore {
  readonly kind = "memory" as const;
  readonly persistent = false;
  private rows: Observation[] = [];
  async append(obs: Observation[]) {
    let n = 0;
    for (const o of obs) {
      if (this.rows.some((r) => r.series === o.series && r.venue === o.venue && r.subject === o.subject && r.observedAt === o.observedAt)) continue;
      this.rows.push(o); n++;
    }
    if (this.rows.length > 50_000) this.rows.splice(0, this.rows.length - 50_000);
    return n;
  }
  async range<V>(series: string, venue: string, subject: string, fromMs = 0, toMs = Number.MAX_SAFE_INTEGER) {
    return this.rows.filter((r) => r.series === series && r.venue === venue && r.subject === subject && r.observedAt >= fromMs && r.observedAt <= toMs).sort((a, b) => a.observedAt - b.observedAt) as Observation<V>[];
  }
  async coverage(series?: string) {
    const m = new Map<string, Coverage>();
    for (const r of this.rows) {
      if (series && r.series !== series) continue;
      const k = `${r.series}|${r.venue}|${r.subject}`;
      const c = m.get(k) ?? { series: r.series, venue: r.venue, subject: r.subject, firstAt: r.observedAt, lastAt: r.observedAt, count: 0 };
      c.firstAt = Math.min(c.firstAt!, r.observedAt); c.lastAt = Math.max(c.lastAt!, r.observedAt); c.count++;
      m.set(k, c);
    }
    return [...m.values()];
  }
}

export class SqlObservationStore implements ObservationStore {
  readonly kind = "postgres" as const;
  readonly persistent = true;
  constructor(private sql: SqlExecutor) {}
  async append(obs: Observation[]) {
    let n = 0;
    for (const o of obs) {
      const r = await this.sql.query(`INSERT INTO intel_observations (series, venue, subject, observed_at, value, source) VALUES ($1,$2,$3,to_timestamp($4::float8 / 1000.0),$5::jsonb,$6) ON CONFLICT DO NOTHING RETURNING id`, [o.series, o.venue, o.subject, o.observedAt, JSON.stringify(o.value), o.source]);
      n += r.length;
    }
    return n;
  }
  async range<V>(series: string, venue: string, subject: string, fromMs = 0, toMs = 8.64e15) {
    const rows = await this.sql.query<{ observed_ms: number; value: V; source: string }>(`SELECT (extract(epoch from observed_at) * 1000)::float8 AS observed_ms, value, source FROM intel_observations WHERE series=$1 AND venue=$2 AND subject=$3 AND observed_at >= to_timestamp($4::float8/1000.0) AND observed_at <= to_timestamp($5::float8/1000.0) ORDER BY observed_at`, [series, venue, subject, fromMs, Math.min(toMs, 8.64e15)]);
    return rows.map((r) => ({ series, venue, subject, observedAt: Number(r.observed_ms), value: r.value, source: r.source }));
  }
  async coverage(series?: string) {
    const rows = await this.sql.query<{ series: string; venue: string; subject: string; first_ms: number; last_ms: number; n: number }>(`SELECT series, venue, subject, (extract(epoch from min(observed_at))*1000)::float8 AS first_ms, (extract(epoch from max(observed_at))*1000)::float8 AS last_ms, count(*)::int AS n FROM intel_observations ${series ? "WHERE series=$1" : ""} GROUP BY series, venue, subject`, series ? [series] : []);
    return rows.map((r) => ({ series: r.series, venue: r.venue, subject: r.subject, firstAt: Number(r.first_ms), lastAt: Number(r.last_ms), count: Number(r.n) }));
  }
}
