import { describe, expect, it } from "vitest";
import { indicators } from "./index";
const { sma, ema, rsi, macd, bollinger, atr, vwap, historicalVolatility } = indicators;

describe("indicators", () => {
  it("SMA returns null until window filled", () => {
    expect(sma([1, 2, 3, 4], 2)).toEqual([null, 1.5, 2.5, 3.5]);
  });
  it("EMA seeded by SMA (period 3, k=0.5)", () => {
    // seed = 2, then 4*0.5+2*0.5 = 3, then 5*0.5+3*0.5 = 4
    expect(ema([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
  });
  it("RSI is 100 for monotonically rising series and in [0,100]", () => {
    const up = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(rsi(up, 14)[19]).toBe(100);
    const zig = Array.from({ length: 40 }, (_, i) => 100 + (i % 2 ? 1 : -1) * (i % 5));
    for (const v of rsi(zig, 14)) if (v != null) expect(v >= 0 && v <= 100).toBe(true);
  });
  it("MACD of a constant series is 0", () => {
    const m = macd(new Array(60).fill(10));
    expect(m.macd[59]).toBeCloseTo(0);
    expect(m.signal[59]).toBeCloseTo(0);
  });
  it("Bollinger: constant series has zero width", () => {
    const b = bollinger(new Array(25).fill(5), 20);
    expect(b.upper[24]).toBe(5);
    expect(b.lower[24]).toBe(5);
    expect(b.middle[18]).toBeNull();
  });
  it("ATR of flat 2-wide candles is 2", () => {
    const c = Array.from({ length: 20 }, (_, i) => ({ time: i, open: 10, high: 11, low: 9, close: 10 }));
    expect(atr(c, 14)[19]).toBeCloseTo(2);
  });
  it("VWAP refuses to fabricate when volume missing", () => {
    expect(vwap([{ time: 0, open: 1, high: 1, low: 1, close: 1 }])).toEqual([null]);
    expect(vwap([{ time: 0, open: 1, high: 3, low: 1, close: 2, volume: 10 }, { time: 1, open: 1, high: 6, low: 3, close: 3, volume: 10 }])[1]).toBeCloseTo(3);
  });
  it("historical volatility", () => {
    expect(historicalVolatility([1, 2], 365)).toBeNull();
    expect(historicalVolatility([100, 100, 100, 100], 365)).toBe(0);
    // returns ln(1.1), ln(1/1.1): mean 0, sample sd = ln(1.1)*sqrt(2)
    expect(historicalVolatility([100, 110, 100], 1)).toBeCloseTo(Math.log(1.1) * Math.SQRT2, 10);
  });
});
