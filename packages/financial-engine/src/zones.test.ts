import { describe, expect, it } from "vitest";
import { detectZones, fmtPrice, type ZoneCandle } from "./zones";

const H = 3600_000;
/** Triangle wave between lo and hi (period bars), candles ±w around the path. */
function wave(n: number, lo: number, hi: number, period = 20, w = 0.4, t0 = 0, scale = 1): ZoneCandle[] {
  const out: ZoneCandle[] = [];
  for (let i = 0; i < n; i++) {
    const ph = (i % period) / period, x = ph < 0.5 ? lo + (hi - lo) * ph * 2 : hi - (hi - lo) * (ph - 0.5) * 2;
    const prev = out[i - 1]?.close ?? x;
    out.push({ t: t0 + i * H, open: prev, high: Math.max(prev, x) + w, low: Math.min(prev, x) - w, close: x });
  }
  return out.map((c) => ({ ...c, open: c.open * scale, high: c.high * scale, low: c.low * scale, close: c.close * scale }));
}
const S = { marketId: "sol", timeframe: "1h", sourceId: "fixture" };

describe("detectZones V1 (§7.2)", () => {
  it("needs a minimum of closed bars and says so", () => {
    const r = detectZones(wave(40, 100, 110), Infinity, S);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("INSUFFICIENT_BARS");
  });

  it("range: confirmed support near the floor and resistance near the ceiling, with explainable scores", () => {
    const c = wave(200, 100, 110);
    const r = detectZones(c, Infinity, S);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const sup = r.zones.find((z) => Number(z.lower) < 100 && Number(z.upper) > 99.6);
    const res = r.zones.find((z) => Number(z.lower) < 110.4 && Number(z.upper) > 110);
    expect(sup).toBeTruthy(); expect(res).toBeTruthy();
    for (const z of [sup!, res!]) {
      expect(z.state).toBe("CONFIRMED");
      expect(z.independentTouches).toBeGreaterThanOrEqual(5);
      expect(z.strength).toBeGreaterThan(0); expect(z.strength).toBeLessThanOrEqual(100);
      expect(Object.keys(z.scoreComponents).sort()).toEqual(["reaction", "recency", "touches"]); // no volume → excluded, not zero
      expect(z.caveats.join(" ")).toMatch(/volume component is excluded/);
      expect(Number(z.upper) - Number(z.lower)).toBeLessThanOrEqual(1.5 * r.atr14 + 1e-9);
      expect(z.methodVersion).toBe("detectZones-v1");
    }
  });

  it("no look-ahead: changing candles after asOf never changes zones as of asOf", () => {
    const base = wave(200, 100, 110);
    const asOf = base[150]!.t;
    const perturbed = base.map((c, i) => (i > 150 ? { ...c, high: c.high * 1.5, low: c.low * 0.5, close: c.close * 1.2, open: c.open * 1.2 } : c));
    const a = detectZones(base, asOf, S), b = detectZones(perturbed, asOf, S);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("breakout: two closes beyond resistance + buffer → BROKEN; a retest that holds from above → CONFIRMED role reversal", () => {
    const range = wave(120, 100, 110);
    const t0 = range[range.length - 1]!.t;
    let px = range[range.length - 1]!.close;
    const path = [111, 113, 115, 117, 118, 117, 115, 113, 111.5, 110.8, 112, 114, 116, 118, 120, 121, 122, 123, 124, 125];
    const ext: ZoneCandle[] = path.map((x, k) => { const c = { t: t0 + (k + 1) * H, open: px, high: Math.max(px, x) + 0.4, low: Math.min(px, x) - 0.4, close: x }; px = x; return c; });
    const r = detectZones([...range, ...ext], Infinity, S);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const z = r.all.find((x) => Number(x.lower) < 110.4 && Number(x.upper) > 110)!;
    expect(z.brokenAt).not.toBeNull();
    expect(z.role).toBe("SUPPORT");
    expect(z.state).toBe("CONFIRMED");
    expect(z.caveats.join(" ")).toMatch(/Role reversal/);
    // Same data cut right after the break (before the retest): BROKEN, not yet reversed.
    const cut = detectZones([...range, ...ext.slice(0, 5)], Infinity, S);
    if (cut.ok) expect(cut.all.find((x) => Number(x.lower) < 110.4 && Number(x.upper) > 110)!.state).toBe("BROKEN");
  });

  it("micro-cap prices keep significant digits (never rounded to zero)", () => {
    const r = detectZones(wave(200, 100, 110, 20, 0.4, 0, 1e-8), Infinity, S);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const z of r.zones) { expect(Number(z.lower)).toBeGreaterThan(0); expect(z.lower).not.toMatch(/e/i); }
    expect(fmtPrice(0.0000019234567)).toBe("0.0000019234567");
    expect(fmtPrice(59.876543219)).toBe("59.876543");
    expect(fmtPrice(64000.123)).toBe("64000.123");
  });

  it("volume counts only when real per-bar volume exists", () => {
    const c = wave(200, 100, 110).map((x, i) => ({ ...x, volume: i % 10 === 0 ? 5000 : 1000 }));
    const r = detectZones(c, Infinity, S);
    expect(r.ok && r.volumeUsed).toBe(true);
    if (r.ok) expect(r.zones.some((z) => "volume" in z.scoreComponents)).toBe(true);
  });
});
