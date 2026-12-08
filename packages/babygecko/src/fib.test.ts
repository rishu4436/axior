import { describe, expect, it } from "vitest";
import { fibRetracement, type Candle } from "./fib";

const mk = (closes: number[]): Candle[] => closes.map((c, i) => ({ time: 1_700_000_000 + i * 3600, open: c, high: c * 1.01, low: c * 0.99, close: c }));

describe("fibRetracement", () => {
  it("up swing: levels measured down from the confirmed high", () => {
    const closes = [100, 99, 98, 97, 96, 95, 96, 98, 100, 105, 110, 115, 120, 118, 116, 114, 112, 113, 114, 115];
    const r = fibRetracement(mk(closes));
    expect(r.ok).toBe(true); if (!r.ok) return;
    expect(r.direction).toBe("UP");
    expect(r.low.price).toBeCloseTo(95 * 0.99); expect(r.high.price).toBeCloseTo(120 * 1.01);
    const range = 120 * 1.01 - 95 * 0.99;
    expect(r.levels.find((l) => l.ratio === 0.618)!.price).toBeCloseTo(120 * 1.01 - 0.618 * range);
    expect(r.levels[0]!.price).toBeCloseTo(r.high.price); expect(r.levels.at(-1)!.price).toBeCloseTo(r.low.price);
  });
  it("down swing: levels measured up from the low", () => {
    const closes = [100, 101, 102, 103, 104, 110, 104, 103, 100, 95, 90, 85, 80, 82, 84, 86, 85, 86, 87, 88];
    const r = fibRetracement(mk(closes));
    expect(r.ok && r.direction).toBe("DOWN");
    if (r.ok) expect(r.levels.find((l) => l.ratio === 0.5)!.price).toBeCloseTo((r.high.price + r.low.price) / 2);
  });
  it("never anchors on an unconfirmed extreme (last R bars or the incomplete last candle)", () => {
    const closes = [100, 101, 102, 101, 100, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 150];
    const r = fibRetracement(mk(closes));
    if (r.ok) expect(r.high.price).toBeLessThan(150);
  });
  it("anchors are only bars confirmed by R later closed bars (no look-ahead)", () => {
    const cs = mk([100, 99, 98, 97, 96, 95, 96, 98, 100, 105, 110, 115, 120, 118, 116, 114, 112, 113, 114, 115]);
    const r = fibRetracement(cs); expect(r.ok).toBe(true); if (!r.ok) return;
    const lastConfirmable = cs[cs.length - 2 - 3]!.time; // last candle is incomplete; pivots need 3 closed bars after
    expect(Math.max(r.high.time, r.low.time)).toBeLessThanOrEqual(lastConfirmable);
  });
  it("rejects insufficient, invalid and flat data", () => {
    expect(fibRetracement(mk([1, 2, 3])).ok).toBe(false);
    const bad = mk(Array.from({ length: 20 }, (_, i) => 100 + i)); bad[5]!.high = 1;
    expect(fibRetracement(bad)).toMatchObject({ ok: false, reason: "INVALID_CANDLES" });
    const flat = Array.from({ length: 20 }, (_, i) => ({ time: i + 1, open: 1, high: 1, low: 1, close: 1 }));
    expect(fibRetracement(flat).ok).toBe(false);
  });
  it("handles micro-cap prices without rounding to zero", () => {
    const closes = [0.00002, 0.0000199, 0.0000198, 0.0000197, 0.0000196, 0.0000195, 0.0000196, 0.0000198, 0.00002, 0.0000205, 0.000021, 0.0000215, 0.000022, 0.0000218, 0.0000216, 0.0000214, 0.0000212, 0.0000213, 0.0000214, 0.0000215];
    const r = fibRetracement(mk(closes));
    expect(r.ok).toBe(true); if (r.ok) expect(r.levels.every((l) => l.price > 0)).toBe(true);
  });
});
