import { describe, expect, it } from "vitest";
import { Dec, divRound } from "./decimal";

describe("Dec parsing and formatting", () => {
  it("round-trips canonical strings", () => {
    for (const s of ["0", "1", "-1", "0.1", "123456789.123456789123456789", "-0.000000000000000001"]) {
      expect(Dec.from(s).toString()).toBe(s);
    }
  });
  it("avoids floating point error: 0.1 + 0.2 === 0.3 exactly", () => {
    expect(Dec.from("0.1").add("0.2").toString()).toBe("0.3");
  });
  it("rejects invalid input and scientific notation", () => {
    expect(() => Dec.from("1e5")).toThrow();
    expect(() => Dec.from("abc")).toThrow();
    expect(() => Dec.from("")).toThrow();
  });
  it("rounds beyond 18 dp with HALF_EVEN by default", () => {
    expect(Dec.from("0.0000000000000000005").toString()).toBe("0"); // half -> even (0)
    expect(Dec.from("0.0000000000000000015").toString()).toBe("0.000000000000000002");
  });
  it("fromNumberUnsafe handles small exponent floats", () => {
    expect(Dec.fromNumberUnsafe(1e-7).toString()).toBe("0.0000001");
    expect(() => Dec.fromNumberUnsafe(Number.NaN)).toThrow();
  });
  it("formats with fixed dp", () => {
    expect(Dec.from("1.005").toString(2)).toBe("1.00"); // half-even
    expect(Dec.from("1.015").toString(2)).toBe("1.02");
    expect(Dec.from("-0.001").toString(2)).toBe("0.00");
  });
});

describe("token conversions", () => {
  it("lamports <-> SOL exactly", () => {
    expect(Dec.fromAtomic(1_500_000_000n, 9).toString()).toBe("1.5");
    expect(Dec.from("1.5").toAtomic(9)).toBe(1_500_000_000n);
  });
  it("USDC 6dp floors excess precision when converting to atomic", () => {
    expect(Dec.from("1.2345679").toAtomic(6)).toBe(1_234_567n);
    expect(Dec.from("1.2345679").toAtomic(6, "CEIL")).toBe(1_234_568n);
  });
  it("rejects invalid decimals", () => {
    expect(() => Dec.fromAtomic(1n, 19)).toThrow();
    expect(() => Dec.fromAtomic(1n, -1)).toThrow();
  });
});

describe("arithmetic and rounding", () => {
  it("multiplies and divides with explicit rounding", () => {
    expect(Dec.from("10").div("3").toString()).toBe("3.333333333333333333");
    expect(Dec.from("10").div("3", "CEIL").toString()).toBe("3.333333333333333334");
    expect(Dec.from("2").div("3", "HALF_UP").toString()).toBe("0.666666666666666667");
    expect(Dec.from("1.5").mul("1.5").toString()).toBe("2.25");
  });
  it("division by zero throws", () => {
    expect(() => Dec.ONE.div("0")).toThrow(RangeError);
  });
  it("divRound handles negatives for every mode", () => {
    expect(divRound(-7n, 2n, "FLOOR")).toBe(-4n);
    expect(divRound(-7n, 2n, "CEIL")).toBe(-3n);
    expect(divRound(-7n, 2n, "TRUNC")).toBe(-3n);
    expect(divRound(-7n, 2n, "HALF_UP")).toBe(-4n);
    expect(divRound(-7n, 2n, "HALF_EVEN")).toBe(-4n);
    expect(divRound(-5n, 2n, "HALF_EVEN")).toBe(-2n);
    expect(divRound(7n, -2n, "FLOOR")).toBe(-4n);
  });
  it("comparisons", () => {
    expect(Dec.from("1").gt("0.9999")).toBe(true);
    expect(Dec.max(Dec.from("1"), Dec.from("2")).toString()).toBe("2");
  });
});
