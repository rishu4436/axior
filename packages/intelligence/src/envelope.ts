import { CoinGeckoError } from "@axior/coingecko";

/**
 * Evidence envelope carried by every AXIOR Intelligence finding.
 * Deterministic: the id is a hash of kind + subject + method + inputs, so identical inputs give an identical finding.
 */
export type Availability =
  | "AVAILABLE"          // computed from fresh inputs
  | "PARTIAL"            // computed, but some inputs were missing (see caveats)
  | "STALE"              // inputs older than the freshness policy
  | "EMPTY"              // valid request, no data
  | "ASSET_UNSUPPORTED"  // provider has no coverage for this asset
  | "ENTITLEMENT_DENIED" // not in the subscription
  | "AUTH_FAILURE"       // credential missing/invalid (server misconfiguration)
  | "INVALID_PARAM"
  | "TEMPORARY_UNAVAILABLE" // rate limit, timeout, 5xx
  | "BUDGET_DEFERRED"    // refused by AXIOR's credit gate
  | "SCHEMA_MISMATCH"    // provider changed shape; value withheld
  | "NOT_COLLECTED"      // needs AXIOR-collected history that does not exist yet
  | "NOT_CONFIGURED"     // optional provider/store not configured
  | "NOT_IN_DOCS"        // capability does not exist upstream
  | "NOT_APPLICABLE";    // not meaningful for this asset category

export const USABLE: ReadonlySet<Availability> = new Set(["AVAILABLE", "PARTIAL", "STALE"]);

export interface SourceRef {
  provider: "coingecko" | "geckoterminal" | "pyth-hermes" | "jupiter" | "solana-rpc" | "hyperliquid" | "drift" | "axior";
  endpoint: string;
  /** When AXIOR received the data (ISO). */
  fetchedAt: string | null;
  /** Newest timestamp inside the data, when the provider reports one (ISO). */
  sourceTimestamp?: string | null;
  url?: string;
}

export interface Finding<T = unknown> {
  id: string;
  kind: string;
  subject: string;
  title: string;
  value: T | null;
  availability: Availability;
  sources: SourceRef[];
  method: string;
  computedAt: string;
  caveats: string[];
  /** Optional plain-language statement derived only from `value`. */
  summary?: string;
  /** Display helpers derived deterministically from `value` (the UI renders these generically). */
  metrics?: Metric[];
  table?: { columns: string[]; rows: (string | number | null)[][]; note?: string };
  series?: { label: string; unit?: MetricUnit; points: [number, number][] }[];
}
export type MetricUnit = "usd" | "pct" | "bps" | "x" | "count" | "ratio" | "days" | "date" | "text" | "price";
export interface Metric { label: string; value: number | string | null; unit: MetricUnit; hint?: string }
export const m = (label: string, value: number | string | null | undefined, unit: MetricUnit, hint?: string): Metric => ({ label, value: value ?? null, unit, ...(hint ? { hint } : {}) });
export const src = (provider: SourceRef["provider"], endpoint: string, fetchedAt: string | null, sourceTimestamp?: string | null, url?: string): SourceRef => ({ provider, endpoint, fetchedAt, ...(sourceTimestamp !== undefined ? { sourceTimestamp } : {}), ...(url ? { url } : {}) });
/** PARTIAL when any listed required field is missing. */
export const completeness = (vals: Record<string, unknown>): { availability: Availability; missing: string[] } => {
  const missing = Object.entries(vals).filter(([, v]) => v == null || (typeof v === "number" && !Number.isFinite(v))).map(([k]) => k);
  return { availability: missing.length ? "PARTIAL" : "AVAILABLE", missing };
};

/** FNV-1a 64-bit over a stable JSON serialisation (isomorphic, no crypto dependency). */
export function stableHash(v: unknown): string {
  const s = stableStringify(v);
  let h = 0xcbf29ce484222325n;
  for (let i = 0; i < s.length; i++) { h ^= BigInt(s.charCodeAt(i)); h = (h * 0x100000001b3n) & 0xffffffffffffffffn; }
  return h.toString(16).padStart(16, "0");
}
export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  return `{${Object.keys(v as object).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`).join(",")}}`;
}

export function finding<T>(f: Omit<Finding<T>, "id" | "computedAt" | "caveats"> & { caveats?: string[]; computedAt?: string }): Finding<T> {
  const caveats = f.caveats ?? [];
  const computedAt = f.computedAt ?? new Date().toISOString();
  const id = stableHash({ k: f.kind, s: f.subject, m: f.method, v: f.value ?? null, src: f.sources.map((s) => [s.provider, s.endpoint, s.sourceTimestamp ?? s.fetchedAt]), a: f.availability });
  return { ...f, caveats, computedAt, id };
}

/** A finding that carries no value, with the reason. */
export function unavailable(kind: string, subject: string, title: string, availability: Availability, method: string, reason: string, sources: SourceRef[] = []): Finding<null> {
  return finding({ kind, subject, title, value: null, availability, sources, method, caveats: [reason] });
}

/** Map any provider error onto the availability vocabulary (distinguishes entitlement / auth / asset / temporary). */
export function availabilityFromError(e: unknown): { availability: Availability; reason: string } {
  if (e instanceof CoinGeckoError) {
    const reason = e.message;
    switch (e.code) {
      case "PLAN_RESTRICTED": return { availability: "ENTITLEMENT_DENIED", reason };
      case "AUTH_FAILURE": return { availability: "AUTH_FAILURE", reason };
      case "NOT_FOUND": return { availability: "ASSET_UNSUPPORTED", reason };
      case "BUDGET": return { availability: "BUDGET_DEFERRED", reason };
      case "SCHEMA_MISMATCH": return { availability: "SCHEMA_MISMATCH", reason };
      case "BAD_REQUEST":
        // Observed 2026-12-05: liquidity events on an untracked DEX return 400 "not tracked for this network or DEX".
        return /not tracked|not supported|unsupported/i.test(reason) ? { availability: "ASSET_UNSUPPORTED", reason } : { availability: "INVALID_PARAM", reason };
      default: return { availability: "TEMPORARY_UNAVAILABLE", reason };
    }
  }
  const msg = e instanceof Error ? e.message : String(e);
  if (/\b(401|403)\b/.test(msg)) return { availability: "ENTITLEMENT_DENIED", reason: msg };
  if (/\b404\b/.test(msg)) return { availability: "ASSET_UNSUPPORTED", reason: msg };
  return { availability: "TEMPORARY_UNAVAILABLE", reason: msg };
}

export const iso = (ms: number | null | undefined) => (ms == null || !Number.isFinite(ms) ? null : new Date(ms).toISOString());
export const toNum = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};
