import { describe, expect, it } from "vitest";
import { aggregateCandles, validClosedCandles, type OhlcTuple } from "./candles";

const H = 3600_000;
const T0 = Date.UTC(2026, 11, 1, 0, 0, 0);
/** n hourly candles; candle k closes at T0+(k+1)h with open k+1, high k+3, low k+0.5, close k+2. */
const hourly = (n: number): OhlcTuple[] => Array.from({ length: n }, (_, k) => [T0 + (k + 1) * H, k + 1, k + 3, k + 0.5, k + 2]);

describe("validClosedCandles", () => {
  it("drops invalid, open and duplicate candles and sorts", () => {
    const rows = [...hourly(3)].reverse();
    const r = validClosedCandles([...rows, [T0 + H, 1, 3, 0.5, 2], [T0 + 4 * H, 5, 4, 1, 4.5], [T0 + 5 * H, 0, 1, 0, 1], [T0 + 10 * H, 1, 2, 0.5, 1]], T0 + 6 * H, H);
    expect(r.rows.map((x) => x[0])).toEqual([T0 + H, T0 + 2 * H, T0 + 3 * H]);
    expect(r).toMatchObject({ duplicates: 1, invalid: 2, incomplete: 1 });
  });
  it("snaps timestamps within a minute of the grid and rejects others", () => {
    const r = validClosedCandles([[T0 + H + 1500, 1, 2, 0.5, 1.5], [T0 + 2 * H + 20 * 60_000, 1, 2, 0.5, 1.5]], T0 + 5 * H, H);
    expect(r.rows.map((x) => x[0])).toEqual([T0 + H]); expect(r.invalid).toBe(1);
  });
});

describe("aggregateCandles (UTC aligned)", () => {
  it("2h: open first, high max, low min, close last", () => {
    const r = aggregateCandles(hourly(4), H, 2, T0 + 10 * H);
    expect(r.rows).toEqual([[T0 + 2 * H, 1, 4, 0.5, 3], [T0 + 4 * H, 3, 6, 2.5, 5]]);
  });
  it("3h buckets align to 00:00/03:00 UTC and reject a partial leading bucket", () => {
    const rows = hourly(7).slice(1); // starts at 01:00 open → first 3h bucket (00–03) is missing its first hour
    const r = aggregateCandles(rows, H, 3, T0 + 24 * H);
    expect(r.rows.map((x) => new Date(x[0]).getUTCHours())).toEqual([6]);
    expect(r.rejectedBuckets).toBe(2); // 00–03 (partial) and 06–09 (only one candle)
  });
  it("rejects a bucket with a gap instead of interpolating", () => {
    const rows = hourly(8).filter((_, k) => k !== 5);
    const r = aggregateCandles(rows, H, 4, T0 + 24 * H);
    expect(r.rows).toHaveLength(1); expect(r.rejectedBuckets).toBe(1);
  });
  it("rejects the still-open bucket", () => {
    const r = aggregateCandles(hourly(4), H, 4, T0 + 3 * H);
    expect(r.rows).toHaveLength(0);
  });
  it("factor 1 passes closed candles through", () => expect(aggregateCandles(hourly(3), H, 1, T0 + 2 * H).rows).toHaveLength(2));
});
