/** Client mirror of @axior/intelligence Finding (kept local so client bundles don't pull server code). */
export type Availability = "AVAILABLE" | "PARTIAL" | "STALE" | "EMPTY" | "ASSET_UNSUPPORTED" | "ENTITLEMENT_DENIED" | "AUTH_FAILURE" | "INVALID_PARAM" | "TEMPORARY_UNAVAILABLE" | "BUDGET_DEFERRED" | "SCHEMA_MISMATCH" | "NOT_COLLECTED" | "NOT_CONFIGURED" | "NOT_IN_DOCS" | "NOT_APPLICABLE";
export type MetricUnit = "usd" | "pct" | "bps" | "x" | "count" | "ratio" | "days" | "date" | "text" | "price";
export interface Metric { label: string; value: number | string | null; unit: MetricUnit; hint?: string }
export interface SourceRef { provider: string; endpoint: string; fetchedAt: string | null; sourceTimestamp?: string | null; url?: string }
export interface Finding<T = unknown> {
  id: string; kind: string; subject: string; title: string; value: T | null; availability: Availability; sources: SourceRef[]; method: string; computedAt: string; caveats: string[]; summary?: string;
  metrics?: Metric[]; table?: { columns: string[]; rows: (string | number | null)[][]; note?: string }; series?: { label: string; unit?: MetricUnit; points: [number, number][] }[];
}
