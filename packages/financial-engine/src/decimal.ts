/**
 * Fixed-point decimal arithmetic backed by bigint.
 *
 * Every value is stored as an integer number of 10^-SCALE units (SCALE = 18).
 * No floating point is used for any arithmetic in this module. Conversions
 * from JS numbers are intentionally restricted to `Dec.fromNumberUnsafe`, which
 * is only for display-layer inputs (e.g. CoinGecko floats) and is documented as
 * lossy. Settlement/accounting code must construct values from strings or
 * atomic token amounts.
 *
 * Rounding is always explicit. Default for multiplication/division is
 * HALF_EVEN (banker's rounding). Callers that need conservative results
 * (e.g. minimum output, required margin) pass FLOOR or CEIL explicitly.
 */

export const SCALE = 18;
const BASE = 10n ** BigInt(SCALE);

export type RoundingMode = "FLOOR" | "CEIL" | "TRUNC" | "HALF_UP" | "HALF_EVEN";

const DECIMAL_RE = /^([+-])?(\d+)(?:\.(\d+))?$/;

function absBig(x: bigint): bigint {
  return x < 0n ? -x : x;
}

/** Integer division of n by d (d > 0 or d < 0) with explicit rounding. */
export function divRound(n: bigint, d: bigint, mode: RoundingMode): bigint {
  if (d === 0n) throw new RangeError("Division by zero");
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const q = n / d; // truncates toward zero
  const r = n % d;
  if (r === 0n) return q;
  const negative = n < 0n;
  switch (mode) {
    case "TRUNC":
      return q;
    case "FLOOR":
      return negative ? q - 1n : q;
    case "CEIL":
      return negative ? q : q + 1n;
    case "HALF_UP": {
      const twice = absBig(r) * 2n;
      if (twice >= d) return negative ? q - 1n : q + 1n;
      return q;
    }
    case "HALF_EVEN": {
      const twice = absBig(r) * 2n;
      if (twice > d) return negative ? q - 1n : q + 1n;
      if (twice < d) return q;
      // exactly half: round to even
      const odd = absBig(q) % 2n === 1n;
      if (!odd) return q;
      return negative ? q - 1n : q + 1n;
    }
  }
}

export class Dec {
  /** Raw value in units of 10^-18. */
  readonly raw: bigint;

  private constructor(raw: bigint) {
    this.raw = raw;
  }

  static readonly ZERO = new Dec(0n);
  static readonly ONE = new Dec(BASE);

  static fromRaw(raw: bigint): Dec {
    return new Dec(raw);
  }

  /**
   * Parse a decimal string. Digits beyond 18 fractional places are rounded
   * with the given mode (default HALF_EVEN). Scientific notation is rejected.
   */
  static from(value: string | bigint | Dec, mode: RoundingMode = "HALF_EVEN"): Dec {
    if (value instanceof Dec) return value;
    if (typeof value === "bigint") return new Dec(value * BASE);
    const s = value.trim();
    const m = DECIMAL_RE.exec(s);
    if (!m) throw new TypeError(`Invalid decimal string: "${value}"`);
    const sign = m[1] === "-" ? -1n : 1n;
    const intPart = BigInt(m[2] ?? "0");
    const frac = m[3] ?? "";
    let raw: bigint;
    if (frac.length <= SCALE) {
      raw = intPart * BASE + BigInt(frac.padEnd(SCALE, "0") || "0");
    } else {
      const extra = frac.length - SCALE;
      const full = intPart * 10n ** BigInt(frac.length) + BigInt(frac);
      raw = divRound(full, 10n ** BigInt(extra), mode);
    }
    return new Dec(sign * raw);
  }

  /**
   * Convert a JS number via its shortest round-trip string. LOSSY for values
   * that are not exactly representable; use only for third-party float data
   * (e.g. CoinGecko USD prices) entering analytics/display, never for
   * settlement amounts.
   */
  static fromNumberUnsafe(n: number): Dec {
    if (!Number.isFinite(n)) throw new RangeError(`Non-finite number: ${n}`);
    let s = String(n);
    if (/e/i.test(s)) {
      s = n.toFixed(SCALE); // handles 1e-7 style values
    }
    return Dec.from(s);
  }

  /** Atomic token units (e.g. lamports) -> decimal amount. Exact. */
  static fromAtomic(atomic: bigint, decimals: number): Dec {
    assertDecimals(decimals);
    return new Dec(atomic * 10n ** BigInt(SCALE - decimals));
  }

  /** Decimal amount -> atomic token units. Rounds with the given mode (default FLOOR, i.e. never spend more than requested). */
  toAtomic(decimals: number, mode: RoundingMode = "FLOOR"): bigint {
    assertDecimals(decimals);
    return divRound(this.raw, 10n ** BigInt(SCALE - decimals), mode);
  }

  add(o: Dec | string): Dec {
    return new Dec(this.raw + Dec.from(o).raw);
  }
  sub(o: Dec | string): Dec {
    return new Dec(this.raw - Dec.from(o).raw);
  }
  mul(o: Dec | string, mode: RoundingMode = "HALF_EVEN"): Dec {
    return new Dec(divRound(this.raw * Dec.from(o).raw, BASE, mode));
  }
  div(o: Dec | string, mode: RoundingMode = "HALF_EVEN"): Dec {
    const d = Dec.from(o).raw;
    if (d === 0n) throw new RangeError("Division by zero");
    return new Dec(divRound(this.raw * BASE, d, mode));
  }
  neg(): Dec {
    return new Dec(-this.raw);
  }
  abs(): Dec {
    return new Dec(absBig(this.raw));
  }
  cmp(o: Dec | string): -1 | 0 | 1 {
    const b = Dec.from(o).raw;
    return this.raw < b ? -1 : this.raw > b ? 1 : 0;
  }
  eq(o: Dec | string): boolean {
    return this.cmp(o) === 0;
  }
  gt(o: Dec | string): boolean {
    return this.cmp(o) === 1;
  }
  gte(o: Dec | string): boolean {
    return this.cmp(o) >= 0;
  }
  lt(o: Dec | string): boolean {
    return this.cmp(o) === -1;
  }
  lte(o: Dec | string): boolean {
    return this.cmp(o) <= 0;
  }
  isZero(): boolean {
    return this.raw === 0n;
  }
  isNegative(): boolean {
    return this.raw < 0n;
  }
  isPositive(): boolean {
    return this.raw > 0n;
  }
  static max(a: Dec, b: Dec): Dec {
    return a.gte(b) ? a : b;
  }
  static min(a: Dec, b: Dec): Dec {
    return a.lte(b) ? a : b;
  }

  /** Round to `dp` decimal places. */
  round(dp: number, mode: RoundingMode = "HALF_EVEN"): Dec {
    if (dp < 0 || dp > SCALE || !Number.isInteger(dp)) throw new RangeError(`Invalid dp ${dp}`);
    const f = 10n ** BigInt(SCALE - dp);
    return new Dec(divRound(this.raw, f, mode) * f);
  }

  /** Canonical string with trailing zeros removed (or fixed `dp` places when given). */
  toString(dp?: number, mode: RoundingMode = "HALF_EVEN"): string {
    const v = dp === undefined ? this : this.round(dp, mode);
    const neg = v.raw < 0n;
    const a = absBig(v.raw);
    const int = a / BASE;
    let frac = (a % BASE).toString().padStart(SCALE, "0");
    if (dp === undefined) frac = frac.replace(/0+$/, "");
    else frac = frac.slice(0, dp);
    const body = frac.length ? `${int}.${frac}` : `${int}`;
    return neg && (int !== 0n || /[1-9]/.test(frac)) ? `-${body}` : body;
  }

  /** Lossy conversion for charts/display only. */
  toNumber(): number {
    return Number(this.toString());
  }

  toJSON(): string {
    return this.toString();
  }
}

function assertDecimals(decimals: number): void {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > SCALE) {
    throw new RangeError(`Token decimals must be an integer in [0, ${SCALE}], got ${decimals}`);
  }
}

export const d = (v: string | bigint | Dec): Dec => Dec.from(v);
