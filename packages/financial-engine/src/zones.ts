import { atr } from "./indicators";

/**
 * detectZones V1 — deterministic support/resistance zones (BabyGecko Core spec §7.2).
 * Pure: same candles + asOf + settings → same zones. Uses only closed candles with time ≤ asOf; a pivot becomes visible only
 * after R further bars close, and every later state change is evaluated bar by bar on data available at that bar (no repaint).
 * Strength is "relative evidence strength" 0–100, never a probability of a bounce.
 */
export const ZONES_METHOD_VERSION = "detectZones-v1";

export interface ZoneCandle { t: number; open: number; high: number; low: number; close: number; volume?: number | null }
export type ZoneRole = "SUPPORT" | "RESISTANCE" | "IN_ZONE";
export type ZoneState = "PROVISIONAL" | "CONFIRMED" | "BROKEN" | "INVALIDATED";

export interface Zone {
  id: string; marketId: string; timeframe: string;
  /** Decimal strings (significant-digit safe, so micro-cap prices never round to zero). */
  lower: string; upper: string;
  role: ZoneRole; state: ZoneState;
  firstDetectedAt: string; confirmedAt: string | null; lastTestedAt: string | null; brokenAt: string | null;
  independentTouches: number; medianReactionATR: string | null; strength: number | null;
  scoreComponents: Record<string, number>; sourceId: string; methodVersion: string; caveats: string[];
  /** Signed distance from the reference close to the nearest zone edge, % of close (0 inside). */
  distancePct: number;
  /** Pivot kinds that formed the zone. */
  pivots: { highs: number; lows: number };
}

export interface ZoneSettings {
  marketId: string; timeframe: string; sourceId: string;
  /** Pivot window: bars to the left / right (default 3 / 3). */
  left?: number; right?: number;
  /** Minimum closed bars (default 50). */
  minBars?: number;
  /** Cluster diameter in ATR (complete-link: max − min of the cluster ≤ this × ATR14; default 0.5). */
  clusterATR?: number;
  /** Absolute minimum cluster diameter / price precision (default 0). */
  tick?: number;
  padATR?: number; maxWidthATR?: number;
  /** Bars between independent touches (default 3) and departure between them in ATR (default 0.5). */
  touchGapBars?: number; departureATR?: number;
  /** Bars after a touch over which the reaction is measured (default 10). */
  reactionHorizon?: number;
  /** Breakout rule: N consecutive closes beyond the boundary by bufferATR × ATR (default 2 and 0.15). */
  breakoutCloses?: number; breakoutBufferATR?: number;
  /** Minimum median reaction (ATR) for CONFIRMED (default 0.5). */
  confirmReactionATR?: number;
  maxPerSide?: number;
}

export type DetectZonesResult =
  | { ok: true; zones: Zone[]; all: Zone[]; atr14: number; close: number; bars: number; from: string; to: string; volumeUsed: boolean; settings: Required<Omit<ZoneSettings, "marketId" | "timeframe" | "sourceId">> }
  | { ok: false; reason: "INSUFFICIENT_BARS" | "NO_ATR"; detail: string; bars: number };

/** Significant-digit decimal string: 8 significant digits, trailing zeros trimmed, never exponent form. */
export function fmtPrice(x: number): string {
  if (!Number.isFinite(x)) return "NaN";
  if (x === 0) return "0";
  const mag = Math.floor(Math.log10(Math.abs(x)));
  const dp = Math.max(0, Math.min(20, 7 - mag));
  return x.toFixed(dp).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const k = s.length >> 1; return s.length % 2 ? s[k]! : (s[k - 1]! + s[k]!) / 2; };
const iso = (t: number) => new Date(t).toISOString();

export function detectZones(candles: ZoneCandle[], asOf: number, settings: ZoneSettings): DetectZonesResult {
  const S = {
    left: settings.left ?? 3, right: settings.right ?? 3, minBars: settings.minBars ?? 50, clusterATR: settings.clusterATR ?? 0.5, tick: settings.tick ?? 0,
    padATR: settings.padATR ?? 0.15, maxWidthATR: settings.maxWidthATR ?? 1.5, touchGapBars: settings.touchGapBars ?? 3, departureATR: settings.departureATR ?? 0.5,
    reactionHorizon: settings.reactionHorizon ?? 10, breakoutCloses: settings.breakoutCloses ?? 2, breakoutBufferATR: settings.breakoutBufferATR ?? 0.15,
    confirmReactionATR: settings.confirmReactionATR ?? 0.5, maxPerSide: settings.maxPerSide ?? 3,
  };
  // 1. Valid closed candles only (t ≤ asOf), unique and ordered.
  const seen = new Set<number>();
  const rows = candles
    .filter((c) => c.t <= asOf && [c.open, c.high, c.low, c.close].every((x) => Number.isFinite(x) && x > 0) && c.high >= Math.max(c.open, c.close) && c.low <= Math.min(c.open, c.close))
    .sort((a, b) => a.t - b.t)
    .filter((c) => (seen.has(c.t) ? false : (seen.add(c.t), true)));
  const n = rows.length;
  if (n < S.minBars) return { ok: false, reason: "INSUFFICIENT_BARS", detail: `${n} closed bars; detectZones needs at least ${S.minBars}.`, bars: n };
  const atrS = atr(rows.map((r) => ({ time: r.t, open: r.open, high: r.high, low: r.low, close: r.close, volume: 0 })) as never, 14);
  const atrAt = (i: number) => (atrS[i] as number | null) ?? null;
  const atrNow = atrAt(n - 1);
  if (!atrNow || !(atrNow > 0)) return { ok: false, reason: "NO_ATR", detail: "ATR14 could not be computed.", bars: n };
  const close = rows[n - 1]!.close;
  const vols = rows.map((r) => (r.volume != null && Number.isFinite(r.volume) && r.volume > 0 ? r.volume : null));
  const volumeUsed = vols.filter((v) => v != null).length >= Math.min(n, 30);

  // 2. Confirmed pivots (L left / R right; equal value on the left disqualifies → the earliest of equal extremes wins).
  type Cand = { price: number; i: number; kind: "H" | "L"; visibleAt: number };
  const cands: Cand[] = [];
  for (let i = S.left; i + S.right < n; i++) {
    let isH = true, isL = true;
    for (let j = i - S.left; j <= i + S.right; j++) {
      if (j === i) continue;
      if (j < i ? rows[j]!.high >= rows[i]!.high : rows[j]!.high > rows[i]!.high) isH = false;
      if (j < i ? rows[j]!.low <= rows[i]!.low : rows[j]!.low < rows[i]!.low) isL = false;
    }
    if (isH) cands.push({ price: rows[i]!.high, i, kind: "H", visibleAt: i + S.right });
    if (isL) cands.push({ price: rows[i]!.low, i, kind: "L", visibleAt: i + S.right });
  }

  // 4. Complete-link clustering on sorted prices: a cluster's max − min never exceeds the diameter (no chaining).
  const diam = Math.max(S.clusterATR * atrNow, S.tick);
  const sorted = [...cands].sort((a, b) => a.price - b.price || a.i - b.i);
  const clusters: Cand[][] = [];
  for (const c of sorted) {
    const cur = clusters[clusters.length - 1];
    if (cur && c.price - cur[0]!.price <= diam) cur.push(c);
    else clusters.push([c]);
  }

  const all: Zone[] = clusters.map((cl) => {
    const pad = S.padATR * atrNow;
    let lower = Math.min(...cl.map((c) => c.price)) - pad, upper = Math.max(...cl.map((c) => c.price)) + pad;
    const maxW = S.maxWidthATR * atrNow;
    if (upper - lower > maxW) { const mid = median(cl.map((c) => c.price))!; lower = mid - maxW / 2; upper = mid + maxW / 2; }
    const detectedIdx = Math.min(...cl.map((c) => c.visibleAt));
    const caveats: string[] = [];

    // 5. Independent touches from detection onwards (plus the pivots that formed the zone), deduplicated by gap + departure.
    const touchIdx: number[] = [...new Set(cl.map((c) => c.i))].sort((a, b) => a - b).filter((i, k, arr) => k === 0 || i - arr[k - 1]! >= S.touchGapBars);
    let lastTouch = touchIdx[touchIdx.length - 1]!;
    let departed = false;
    for (let k = detectedIdx + 1; k < n; k++) {
      const r = rows[k]!, a = atrAt(k) ?? atrNow;
      const intersects = r.low <= upper && r.high >= lower;
      if (!intersects) { if (r.close > upper + S.departureATR * a || r.close < lower - S.departureATR * a) departed = true; continue; }
      if (k - lastTouch >= S.touchGapBars && departed) { touchIdx.push(k); lastTouch = k; departed = false; }
    }
    // Reaction per touch: max excursion away from the zone over the horizon, in ATR at the touch; only bars that exist.
    const reactions: number[] = [];
    let incompleteHorizon = false;
    for (const k of touchIdx) {
      const a = atrAt(k) ?? atrNow;
      const end = Math.min(n - 1, k + S.reactionHorizon);
      if (end <= k) { incompleteHorizon = true; continue; }
      if (k + S.reactionHorizon > n - 1) incompleteHorizon = true;
      const fromAbove = k > 0 ? rows[k - 1]!.close >= (lower + upper) / 2 : rows[k]!.close >= (lower + upper) / 2;
      let best = 0;
      for (let j = k + 1; j <= end; j++) best = Math.max(best, fromAbove ? rows[j]!.high - upper : lower - rows[j]!.low);
      reactions.push(Math.max(0, best) / a);
    }
    if (incompleteHorizon) caveats.push(`The latest touch has fewer than ${S.reactionHorizon} bars after it; its reaction is provisional.`);
    // Volume confirmation: touch-bar volume above the median of the prior 20 bars (current bar excluded); only real volumes.
    let volConfirmed = 0, volEvaluated = 0;
    if (volumeUsed) for (const k of touchIdx) {
      const v = vols[k], prior = vols.slice(Math.max(0, k - 20), k).filter((x): x is number => x != null);
      if (v == null || prior.length < 10) continue;
      volEvaluated++; if (v > median(prior)!) volConfirmed++;
    }

    // 7. Breaks and role reversal, walked forward bar by bar from detection (closed candles only).
    const buf = (k: number) => S.breakoutBufferATR * (atrAt(k) ?? atrNow);
    const atDetect = rows[detectedIdx]!.close;
    let side: "above" | "below" = atDetect > upper ? "above" : atDetect < lower ? "below" : cl[0]!.kind === "H" ? "below" : "above";
    let run = 0, breaks = 0, brokenAt: number | null = null, reversedAt: number | null = null;
    for (let k = detectedIdx + 1; k < n; k++) {
      const c = rows[k]!.close;
      const beyond = side === "below" ? c > upper + buf(k) : c < lower - buf(k);
      run = beyond ? run + 1 : 0;
      if (run >= S.breakoutCloses) { side = side === "below" ? "above" : "below"; breaks++; brokenAt = k; reversedAt = null; run = 0; continue; }
      // Retest of a broken zone from the new side, followed by a reaction of ≥ confirmReactionATR within the horizon → role reversal.
      if (brokenAt != null && reversedAt == null && k > brokenAt && rows[k]!.low <= upper && rows[k]!.high >= lower) {
        const end = Math.min(n - 1, k + S.reactionHorizon), a = atrAt(k) ?? atrNow;
        for (let j = k + 1; j <= end; j++) {
          const move = side === "above" ? rows[j]!.high - upper : lower - rows[j]!.low;
          if (move >= S.confirmReactionATR * a) { reversedAt = j; break; }
        }
      }
    }

    const med = median(reactions);
    const touches = touchIdx.length;
    let state: ZoneState, confirmedAt: number | null = null;
    if (breaks >= 2) { state = "INVALIDATED"; caveats.push("Broken in both directions (whipsaw); kept for reference only."); }
    else if (breaks === 1 && reversedAt == null) state = "BROKEN";
    else if (breaks === 1 && reversedAt != null) { state = "CONFIRMED"; confirmedAt = reversedAt; caveats.push("Role reversal: broken, then retested and held from the other side."); }
    else if (touches >= 2 && med != null && med >= S.confirmReactionATR) { state = "CONFIRMED"; confirmedAt = Math.min(n - 1, touchIdx[1]! + S.reactionHorizon); }
    else state = "PROVISIONAL";

    // 6. Explainable score (renormalized over available components). Not a probability.
    const lastTested = touchIdx[touchIdx.length - 1]!;
    const halfLife = Math.max(10, Math.round(n / 4));
    const comp: Record<string, number> = {
      touches: Math.min(touches, 5) / 5,
      reaction: med == null ? NaN : Math.min(med, 3) / 3,
      recency: Math.pow(0.5, (n - 1 - lastTested) / halfLife),
      volume: volEvaluated ? volConfirmed / volEvaluated : NaN,
    };
    const W: Record<string, number> = { touches: 0.35, reaction: 0.25, recency: 0.25, volume: 0.15 };
    const avail = Object.keys(W).filter((k) => Number.isFinite(comp[k]));
    const wsum = avail.reduce((s, k) => s + W[k]!, 0);
    const strength = state === "INVALIDATED" || !wsum ? null : Math.round((100 * avail.reduce((s, k) => s + W[k]! * comp[k]!, 0)) / wsum);
    const scoreComponents: Record<string, number> = {};
    for (const k of avail) scoreComponents[k] = Math.round(comp[k]! * 1000) / 1000;
    if (!volEvaluated) caveats.push("No valid per-bar volume: the volume component is excluded, not counted as zero.");

    const role: ZoneRole = close >= lower && close <= upper ? "IN_ZONE" : close > upper ? "SUPPORT" : "RESISTANCE";
    const distancePct = role === "IN_ZONE" ? 0 : role === "RESISTANCE" ? ((lower - close) / close) * 100 : ((upper - close) / close) * 100;
    const loS = fmtPrice(lower), upS = fmtPrice(upper);
    return {
      id: `${settings.marketId}:${settings.timeframe}:${loS}-${upS}`, marketId: settings.marketId, timeframe: settings.timeframe, lower: loS, upper: upS, role, state,
      firstDetectedAt: iso(rows[detectedIdx]!.t), confirmedAt: confirmedAt != null ? iso(rows[confirmedAt]!.t) : null, lastTestedAt: iso(rows[lastTested]!.t), brokenAt: brokenAt != null ? iso(rows[brokenAt]!.t) : null,
      independentTouches: touches, medianReactionATR: med == null ? null : med.toFixed(2), strength, scoreComponents, sourceId: settings.sourceId, methodVersion: ZONES_METHOD_VERSION, caveats,
      distancePct, pivots: { highs: cl.filter((c) => c.kind === "H").length, lows: cl.filter((c) => c.kind === "L").length },
    };
  });

  // 8. Nearest material zones each side (invalidated zones only in the full list).
  const byDist = (a: Zone, b: Zone) => Math.abs(a.distancePct) - Math.abs(b.distancePct);
  const live = all.filter((z) => z.state !== "INVALIDATED");
  const zones = [
    ...live.filter((z) => z.role === "IN_ZONE"),
    ...live.filter((z) => z.role === "RESISTANCE").sort(byDist).slice(0, S.maxPerSide),
    ...live.filter((z) => z.role === "SUPPORT").sort(byDist).slice(0, S.maxPerSide),
  ];
  return { ok: true, zones, all, atr14: atrNow, close, bars: n, from: iso(rows[0]!.t), to: iso(rows[n - 1]!.t), volumeUsed, settings: S };
}
