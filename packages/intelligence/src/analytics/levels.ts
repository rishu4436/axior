import { detectZones, indicators, type ZoneState } from "@axior/financial-engine";
import { finding, m, type Finding, type SourceRef } from "../envelope";

/**
 * Deterministic key price levels (BabyGecko "Levels"): support and resistance zones from daily swing points and, when daily volume is
 * supplied, high-volume price nodes; plus the conventional breakout and invalidation reference levels derived from the nearest zones.
 * Descriptive only: zones are where price reacted before, not predictions.
 */
export type LevelBasis = "swing" | "volume";
export interface LevelZone {
  side: "support" | "resistance";
  low: number;
  high: number;
  mid: number;
  /** Swing highs/lows inside the zone. */
  touches: number;
  /** Share of lookback volume traded at prices inside the zone (volume-by-price), when volume is available. */
  volumeSharePct: number | null;
  basis: LevelBasis[];
  lastTouchedAt: string | null;
  /** Signed distance from the current close to the nearest zone edge, % of close (0 when price is inside the zone). */
  distancePct: number;
  /** True when the current close is inside the zone. */
  inZone: boolean;
  /** detectZones V1 state, strength (0–100 relative evidence, not a probability) and history; absent on the legacy swing fallback. */
  state?: ZoneState;
  strength?: number | null;
  scoreComponents?: Record<string, number>;
  firstDetectedAt?: string;
  confirmedAt?: string | null;
  brokenAt?: string | null;
  medianReactionATR?: string | null;
  zoneCaveats?: string[];
}
export interface LevelsValue {
  close: number;
  atr14: number | null;
  tolerance: number;
  lookbackBars: number;
  swingWindow: number;
  supports: LevelZone[];
  resistances: LevelZone[];
  breakout: { level: number; trigger: number; zone: LevelZone } | null;
  invalidation: { level: number; trigger: number; zone: LevelZone } | null;
  from: string;
  to: string;
  volumeUsed: boolean;
  /** Candle interval the zones were computed on ("1D", "1h", "2h", "3h", "4h"). */
  timeframe: string;
  /** "detectZones-v1" when ≥ 50 closed bars, else the legacy ±w swing clustering. */
  methodVersion: string;
}

export interface LevelOptions {
  /** Daily [t, volumeUsd] pairs (CoinGecko market_chart total_volumes). */
  volumes?: [number, number][];
  lookback?: number;
  swingWindow?: number;
  maxPerSide?: number;
  bins?: number;
  closesOnly?: boolean;
  /** Candle interval of `ohlc` (default "1D"). Daily volume nodes are used only for "1D". */
  timeframe?: string;
  /** Extra method text describing how the candles were built (e.g. aggregation). */
  candleNote?: string;
}

interface Pivot { price: number; t: number; basis: LevelBasis; weight: number }

/** Indexes i where high[i] is the strict-first maximum of [i-w, i+w] (swing high), likewise for lows. */
export function swingPoints(highs: number[], lows: number[], w: number): { highs: number[]; lows: number[] } {
  const hs: number[] = [], ls: number[] = [];
  for (let i = w; i < highs.length - w; i++) {
    let isH = true, isL = true;
    for (let j = i - w; j <= i + w; j++) {
      if (j === i) continue;
      // Equal values to the left disqualify (first occurrence wins), equal to the right do not.
      if (j < i ? highs[j]! >= highs[i]! : highs[j]! > highs[i]!) isH = false;
      if (j < i ? lows[j]! <= lows[i]! : lows[j]! < lows[i]!) isL = false;
    }
    if (isH) hs.push(i);
    if (isL) ls.push(i);
  }
  return { highs: hs, lows: ls };
}

/** Volume-by-price: each day's volume assigned to the bin of its typical price; high-volume nodes are local maxima ≥ 1.5× the mean bin. */
export function volumeNodes(rows: { t: number; h: number; l: number; c: number; v: number }[], bins: number): { nodes: { price: number; sharePct: number }[]; binOf: (p: number) => number; shareIn: (lo: number, hi: number) => number } | null {
  const withVol = rows.filter((r) => r.v > 0);
  if (withVol.length < 10) return null;
  const lo = Math.min(...rows.map((r) => r.l)), hi = Math.max(...rows.map((r) => r.h));
  if (!(hi > lo)) return null;
  const step = (hi - lo) / bins;
  const binOf = (p: number) => Math.min(bins - 1, Math.max(0, Math.floor((p - lo) / step)));
  const vol = new Array<number>(bins).fill(0);
  for (const r of withVol) vol[binOf((r.h + r.l + r.c) / 3)]! += r.v;
  const total = vol.reduce((a, b) => a + b, 0);
  const mean = total / bins;
  const nodes: { price: number; sharePct: number }[] = [];
  for (let i = 0; i < bins; i++) {
    const v = vol[i]!, l = i > 0 ? vol[i - 1]! : -1, r = i < bins - 1 ? vol[i + 1]! : -1;
    if (v >= 1.5 * mean && v >= l && v > r) nodes.push({ price: lo + (i + 0.5) * step, sharePct: (v / total) * 100 });
  }
  const shareIn = (a: number, b: number) => {
    let s = 0;
    for (const r of withVol) { const tp = (r.h + r.l + r.c) / 3; if (tp >= a && tp <= b) s += r.v; }
    return total ? (s / total) * 100 : 0;
  };
  return { nodes, binOf, shareIn };
}

export function keyLevels(subject: string, ohlc: [number, number, number, number, number][], source: SourceRef, opts: LevelOptions = {}): Finding<LevelsValue> {
  const lookback = opts.lookback ?? 180, w = opts.swingWindow ?? 3, maxPerSide = opts.maxPerSide ?? 3, bins = opts.bins ?? 30;
  const all = [...ohlc].filter((r) => r.length >= 5 && r.every(Number.isFinite) && r[2] >= r[3]).sort((a, b) => a[0] - b[0]);
  const rows = all.slice(-lookback);
  const tf = opts.timeframe ?? "1D", daily = tf === "1D", unit = daily ? "daily" : tf;
  const title = daily ? "Key levels (daily)" : `Key levels (${tf})`;
  if (rows.length < 30) {
    return finding<LevelsValue>({ kind: "technicals.levels", subject, title, value: null, availability: rows.length ? "PARTIAL" : "EMPTY", sources: [source], method: `Needs ≥ 30 closed ${unit} bars.`, caveats: [`Only ${rows.length} closed ${unit} bars available.`] });
  }
  const highs = rows.map((r) => r[2]), lows = rows.map((r) => r[3]), closes = rows.map((r) => r[4]);
  const close = closes[closes.length - 1]!;
  const candles = rows.map((r) => ({ t: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: 0 }));
  const atrS = indicators.atr(candles as never, 14);
  const atr14 = (atrS[atrS.length - 1] as number | null | undefined) ?? null;
  // Zone tolerance: half an ATR, never tighter than 0.75% of price (keeps zones meaningful on quiet or closes-only series).
  const tolerance = Math.max((atr14 ?? 0) * 0.5, close * 0.0075);

  const sp = swingPoints(highs, lows, w);
  const pivots: Pivot[] = [
    ...sp.highs.map((i) => ({ price: highs[i]!, t: rows[i]![0], basis: "swing" as const, weight: 1 })),
    ...sp.lows.map((i) => ({ price: lows[i]!, t: rows[i]![0], basis: "swing" as const, weight: 1 })),
  ];
  const volByDay = new Map<number, number>();
  for (const [t, v] of daily ? opts.volumes ?? [] : []) if (Number.isFinite(t) && Number.isFinite(v)) volByDay.set(Math.floor(t / 86400_000), v);
  const vn = volByDay.size ? volumeNodes(rows.map((r) => ({ t: r[0], h: r[2], l: r[3], c: r[4], v: volByDay.get(Math.floor(r[0] / 86400_000)) ?? 0 })), bins) : null;
  for (const n of vn?.nodes ?? []) pivots.push({ price: n.price, t: rows[rows.length - 1]![0], basis: "volume", weight: 0 });

  const dz = detectZones(rows.map((r) => ({ t: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: daily ? volByDay.get(Math.floor(r[0] / 86400_000)) ?? null : null })), Number.POSITIVE_INFINITY, { marketId: subject, timeframe: tf, sourceId: source.endpoint ?? source.provider, maxPerSide });
  if (dz.ok) {
    const toLz = (z: (typeof dz.all)[number]): LevelZone => {
      const low = Number(z.lower), high = Number(z.upper), inZone = z.role === "IN_ZONE";
      const side: LevelZone["side"] = inZone ? ((low + high) / 2 > close ? "resistance" : "support") : z.role === "RESISTANCE" ? "resistance" : "support";
      return { side, low, high, mid: (low + high) / 2, touches: z.independentTouches, volumeSharePct: vn ? vn.shareIn(low, high) : null, basis: ["swing"], lastTouchedAt: z.lastTestedAt, distancePct: z.distancePct, inZone,
        state: z.state, strength: z.strength, scoreComponents: z.scoreComponents, firstDetectedAt: z.firstDetectedAt, confirmedAt: z.confirmedAt, brokenAt: z.brokenAt, medianReactionATR: z.medianReactionATR, zoneCaveats: z.caveats };
    };
    const lz = dz.zones.map(toLz);
    const byD = (a: LevelZone, b: LevelZone) => Math.abs(a.distancePct) - Math.abs(b.distancePct);
    return levelsFinding(subject, source, opts, rows, close, dz.atr14, dz.settings.clusterATR * dz.atr14, w, lz.filter((z) => z.side === "support").sort(byD).slice(0, maxPerSide), lz.filter((z) => z.side === "resistance").sort(byD).slice(0, maxPerSide), vn, bins, "detectZones-v1");
  }
  // Fewer than 50 closed bars: legacy greedy clustering of sorted pivot prices: a pivot joins the current cluster while within `tolerance` of the cluster mean.
  pivots.sort((a, b) => a.price - b.price);
  const clusters: Pivot[][] = [];
  for (const p of pivots) {
    const cur = clusters[clusters.length - 1];
    if (cur) { const mean = cur.reduce((s, x) => s + x.price, 0) / cur.length; if (Math.abs(p.price - mean) <= tolerance) { cur.push(p); continue; } }
    clusters.push([p]);
  }
  const zones: LevelZone[] = clusters.map((c) => {
    let low = Math.min(...c.map((p) => p.price)), high = Math.max(...c.map((p) => p.price));
    const minWidth = tolerance * 0.5;
    if (high - low < minWidth) { const mid0 = (low + high) / 2; low = mid0 - minWidth / 2; high = mid0 + minWidth / 2; }
    const mid = (low + high) / 2;
    const inZone = close >= low && close <= high;
    const side: LevelZone["side"] = inZone ? (mid > close ? "resistance" : "support") : low > close ? "resistance" : "support";
    const distancePct = inZone ? 0 : side === "resistance" ? ((low - close) / close) * 100 : ((high - close) / close) * 100;
    const swings = c.filter((p) => p.basis === "swing");
    const lastT = swings.length ? Math.max(...swings.map((p) => p.t)) : null;
    const basis = [...new Set(c.map((p) => p.basis))].sort() as LevelBasis[];
    return { side, low, high, mid, touches: swings.length, volumeSharePct: vn ? vn.shareIn(low, high) : null, basis, lastTouchedAt: lastT != null ? new Date(lastT).toISOString() : null, distancePct, inZone };
  });
  const byDist = (a: LevelZone, b: LevelZone) => Math.abs(a.distancePct) - Math.abs(b.distancePct);
  const resistances = zones.filter((z) => z.side === "resistance").sort(byDist).slice(0, maxPerSide);
  const supports = zones.filter((z) => z.side === "support").sort(byDist).slice(0, maxPerSide);
  return levelsFinding(subject, source, opts, rows, close, atr14, tolerance, w, supports, resistances, vn, bins, "swing-legacy");
}

function levelsFinding(subject: string, source: SourceRef, opts: LevelOptions, rows: [number, number, number, number, number][], close: number, atr14: number | null, tolerance: number, w: number,
  supports: LevelZone[], resistances: LevelZone[], vn: ReturnType<typeof volumeNodes>, bins: number, methodVersion: string): Finding<LevelsValue> {
  const tf = opts.timeframe ?? "1D", daily = tf === "1D";
  const title = daily ? "Key levels (daily)" : `Key levels (${tf})`;
  const v1 = methodVersion === "detectZones-v1";
  const buffer = Math.max((atr14 ?? 0) * 0.25, close * 0.0025);
  const r0 = resistances[0], s0 = supports[0];
  const value: LevelsValue = {
    close, atr14, tolerance, lookbackBars: rows.length, swingWindow: w, supports, resistances,
    breakout: r0 ? { level: r0.high, trigger: r0.high + buffer, zone: r0 } : null,
    invalidation: s0 ? { level: s0.low, trigger: s0.low - buffer, zone: s0 } : null,
    from: new Date(rows[0]![0]).toISOString(), to: new Date(rows[rows.length - 1]![0]).toISOString(), volumeUsed: !!vn, timeframe: tf, methodVersion,
  };
  const caveats = [
    "Descriptive reference levels from past price reactions, not a forecast or a trading signal.",
    ...(r0 ? [] : ["No swing resistance above the current price inside the lookback (price is above every recorded swing high)."]),
    ...(s0 ? [] : ["No swing support below the current price inside the lookback (price is below every recorded swing low)."]),
    ...(vn ? [] : [daily ? "Daily volume was not available, so zones use swing points only." : "CoinGecko OHLC has no per-candle volume, so intraday zones use swing points only."]),
    ...(opts.closesOnly ? ["Daily closes only: highs and lows equal closes, so swing points and ATR are approximations."] : []),
    ...(v1 ? ["Strength is relative evidence (touches, reaction, recency, volume when real), not the chance a level holds."] : [`Only ${rows.length} closed bars: zones use the simpler swing method without states (detectZones needs ≥ 50).`]),
  ];
  const fmt = (z?: LevelZone) => (z ? `${z.low.toPrecision(5)}–${z.high.toPrecision(5)}` : null);
  return finding<LevelsValue>({
    kind: "technicals.levels", subject, title, value, availability: r0 || s0 ? (vn ? "AVAILABLE" : "PARTIAL") : "PARTIAL", sources: [{ ...source, sourceTimestamp: value.to }],
    method: v1
      ? `${daily ? "Daily" : `Closed ${tf}`} bars, last ${rows.length}${opts.candleNote ? ` (${opts.candleNote})` : ""}. detectZones V1: pivots confirmed 3 bars left/right (visible only after the right bars close); complete-link clusters ≤ 0.5×ATR14 (Wilder), padded 0.15×ATR, capped 1.5×ATR; independent touches ≥ 3 bars apart with a ≥ 0.5×ATR departure; reaction = max move away over 10 bars in ATR; CONFIRMED = ≥ 2 touches and median reaction ≥ 0.5×ATR; BROKEN = 2 closes beyond the edge + 0.15×ATR; role reversal after a held retest; INVALIDATED = broken both ways. Strength = 35% touches, 25% reaction, 25% recency, 15% volume (renormalized over available).`
      : `${daily ? "Daily" : `Closed ${tf}`} bars, last ${rows.length}${opts.candleNote ? ` (${opts.candleNote})` : ""}. Swing high/low = extreme of a ±${w}-bar window. Pivots within max(0.5×ATR14, 0.75% of price) are merged into a zone${vn ? `; volume-by-price over ${bins} bins adds high-volume nodes (≥ 1.5× mean bin)` : ""}. Breakout reference = nearest resistance top + max(0.25×ATR14, 0.25%); invalidation reference = nearest support bottom − the same buffer. Formulas: docs/BABYGECKO.md.`,
    caveats,
    metrics: [
      m("Close", close, "price"),
      m("Nearest resistance", fmt(r0), "text"), m("Resistance distance", r0?.distancePct ?? null, "pct"),
      m("Nearest support", fmt(s0), "text"), m("Support distance", s0?.distancePct ?? null, "pct"),
      m("Breakout above", value.breakout?.trigger ?? null, "price"), m("Invalidation below", value.invalidation?.trigger ?? null, "price"),
      m("ATR 14", atr14, "price"),
    ],
    table: {
      columns: ["Type", "Zone low", "Zone high", "Distance %", "Touches", "State", "Strength", "Volume share %", "Last tested"],
      rows: [...resistances.slice().reverse(), ...supports].map((z) => [z.side, z.low, z.high, z.distancePct, z.touches, z.state ?? null, z.strength ?? null, z.volumeSharePct, z.lastTouchedAt ? z.lastTouchedAt.slice(0, 10) : null]),
    },
  });
}

/** Latest daily volume vs its 30-day average, from CoinGecko market_chart total_volumes (the last, partial day is excluded). */
export function volumeState(subject: string, volumes: [number, number][], source: SourceRef): Finding {
  const byDay = new Map<number, number>();
  for (const [t, v] of volumes) if (Number.isFinite(t) && Number.isFinite(v) && v > 0) byDay.set(Math.floor(t / 86400_000), v);
  const days = [...byDay.entries()].sort((a, b) => a[0] - b[0]);
  const full = days.slice(0, -1); // the newest point is the running (incomplete) day
  if (full.length < 31) return finding({ kind: "technicals.volume", subject, title: "Volume vs 30-day average", value: null, availability: full.length ? "PARTIAL" : "EMPTY", sources: [source], method: "Needs ≥ 31 complete days of volume.", caveats: [`Only ${full.length} complete days of volume.`] });
  const latest = full[full.length - 1]!;
  const prior = full.slice(-31, -1).map((d) => d[1]);
  const avg30 = prior.reduce((a, b) => a + b, 0) / prior.length;
  const at = new Date(latest[0] * 86400_000).toISOString();
  return finding({
    kind: "technicals.volume", subject, title: "Volume vs 30-day average", value: { latest: latest[1], avg30, ratio: latest[1] / avg30, day: at.slice(0, 10) }, availability: "AVAILABLE", sources: [{ ...source, sourceTimestamp: at }],
    method: "CoinGecko /coins/{id}/market_chart total_volumes (USD, all venues). Ratio = last complete day ÷ mean of the 30 days before it.",
    caveats: ["Aggregated reported volume across venues; wash trading on some venues can inflate it."],
    metrics: [m("Last day volume", latest[1], "usd"), m("30d average", avg30, "usd"), m("Ratio", latest[1] / avg30, "x")],
  });
}
