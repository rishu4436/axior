import type { Alert, Mark, Scope, Thresholds } from "./types";

/** One zone from the levels engine (detectZones V1), as last computed for a watched asset/timeframe. */
export interface WatchedZone {
  side: "support" | "resistance";
  low: number;
  high: number;
  state: "PROVISIONAL" | "CONFIRMED" | "BROKEN" | "INVALIDATED" | null;
  strength: number | null;
  brokenAt: string | null;
}

/** A level watch the user turned on in BabyGecko for one asset and timeframe, with the latest computed zones. */
export interface LevelWatch {
  assetId: string;
  symbol: string;
  /** Levels timeframe ("1h", "2h", "3h", "4h" or "1D"). */
  timeframe: string;
  watchedSince: number;
  /** When the zones were last computed (ms); null when the levels engine returned nothing. */
  computedAt: number | null;
  methodVersion: string | null;
  zones: WatchedZone[];
}

const TF_MS: Record<string, number> = { "1h": 3_600_000, "2h": 7_200_000, "3h": 10_800_000, "4h": 14_400_000, "1D": 86_400_000 };
/** Zones older than this are not used: two candles of the timeframe, at least 30 minutes. */
export const zonesMaxAgeMs = (tf: string) => Math.max(30 * 60_000, 2 * (TF_MS[tf] ?? 86_400_000));

const fmt = (x: number) => (x >= 1000 ? x.toLocaleString("en-US", { maximumFractionDigits: 2 }) : x >= 1 ? x.toFixed(x >= 100 ? 2 : 4) : x.toPrecision(4));
const band = (z: WatchedZone) => `$${fmt(z.low)}–$${fmt(z.high)}`;
const zkey = (w: LevelWatch, z: WatchedZone) => `${w.assetId}:${w.timeframe}:${z.low.toPrecision(6)}-${z.high.toPrecision(6)}`;

/**
 * In-app level triggers (§16): approaching/testing a zone from the live mark, and confirmed breakouts from the levels engine's
 * own state (BROKEN = 2 closed candles beyond the edge + 0.15×ATR). Pure. A live price beyond a zone is reported as
 * unconfirmed until the engine confirms it on closed candles. Nothing is evaluated on stale prices or stale zones.
 */
export function levelTriggers(watches: LevelWatch[], marks: Record<string, Mark | undefined>, now: number, th: Thresholds, scopeOf: (assetId: string) => Scope | null): Alert[] {
  const out: Alert[] = [];
  for (const w of watches) {
    const scope = scopeOf(w.assetId) ?? "investigated";
    const link = `/trade/${w.assetId}`;
    const m = marks[w.assetId];
    const fresh = m && m.price > 0 && now - m.observedAt <= th.markMaxAgeMs ? m : null;
    const zonesFresh = w.computedAt != null && now - w.computedAt <= zonesMaxAgeMs(w.timeframe);
    if (!zonesFresh) continue;
    for (const z of w.zones) {
      if (z.state === "INVALIDATED") continue;
      const ev = { timeframe: w.timeframe, zoneLow: z.low, zoneHigh: z.high, side: z.side, state: z.state, strength: z.strength, computedAt: w.computedAt, methodVersion: w.methodVersion };
      // Confirmed breakout / breakdown: the engine flipped the zone's side on closed candles after the watch started.
      const brokeAt = z.brokenAt ? Date.parse(z.brokenAt) : NaN;
      if (z.state === "BROKEN" && Number.isFinite(brokeAt) && brokeAt >= w.watchedSince - (TF_MS[w.timeframe] ?? 0)) {
        const up = z.side === "support"; // a former resistance now below price
        out.push({ key: `LEVEL_BREAKOUT:${zkey(w, z)}`, kind: "LEVEL_BREAKOUT", severity: "warning", assetId: w.assetId, symbol: w.symbol, scope, classification: "LIVE_DATA",
          title: `${w.symbol}: confirmed ${up ? "breakout above" : "breakdown below"} ${w.timeframe} ${up ? "resistance" : "support"} ${band(z)}`,
          detail: `Two closed ${w.timeframe} candles finished beyond the zone edge by more than 0.15×ATR (levels engine ${w.methodVersion ?? ""}). Not yet retested from the other side. This describes what happened; it is not a signal to trade.`,
          evidence: { ...ev, brokenAt: z.brokenAt }, observedAt: now, link });
        continue;
      }
      if (z.state === "BROKEN" || !fresh) continue;
      const p = fresh.price;
      const inside = p >= z.low && p <= z.high;
      const beyond = z.side === "resistance" ? p > z.high : p < z.low;
      const dist = z.side === "resistance" ? (z.low - p) / p : (p - z.high) / p;
      let title: string | null = null;
      let detail = "";
      if (inside) { title = `${w.symbol} is testing ${w.timeframe} ${z.side} ${band(z)}`; detail = `Live price $${fmt(p)} is inside the zone.`; }
      else if (beyond) { title = `${w.symbol} moved ${z.side === "resistance" ? "above" : "below"} ${w.timeframe} ${z.side} ${band(z)} (unconfirmed)`; detail = `Live price $${fmt(p)} is beyond the zone, but a breakout is only confirmed after 2 closed ${w.timeframe} candles beyond the edge + 0.15×ATR.`; }
      else if (dist > 0 && dist <= th.levelApproachPct) { title = `${w.symbol} approaching ${w.timeframe} ${z.side} ${band(z)}`; detail = `Live price $${fmt(p)} is ${(dist * 100).toFixed(2)}% from the zone edge (your threshold ${(th.levelApproachPct * 100).toFixed(2)}%).`; }
      if (!title) continue;
      out.push({ key: `LEVEL_APPROACH:${zkey(w, z)}`, kind: "LEVEL_APPROACH", severity: "info", assetId: w.assetId, symbol: w.symbol, scope, classification: "LIVE_DATA", title,
        detail: `${detail} Zone state ${z.state ?? "n/a"}${z.strength != null ? `, relative evidence ${z.strength}/100` : ""}. Zones are reference areas, not predictions.`,
        evidence: { ...ev, price: p, priceObservedAt: fresh.observedAt, distancePct: inside ? 0 : Number((dist * 100).toFixed(3)) }, observedAt: now, link });
    }
  }
  return out;
}
