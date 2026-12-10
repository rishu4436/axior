import { describe, expect, it } from "vitest";
import { POOL_PROGRAMS, raydiumClmmConfigFee, raydiumCpmmConfigFee, raydiumV4Fee, whirlpoolFee } from "./pools";

const buf = (n: number, w: (v: DataView) => void) => { const b = new Uint8Array(n); w(new DataView(b.buffer)); return b; };

describe("pool fee decoding (layout offsets)", () => {
  it("Orca Whirlpool: fee_rate 400 → 0.04%, protocol 1300 bp → LP share 87%", () => {
    // Values observed on the SOL/USDC Whirlpool Czfq3x… (fee_rate 400) on 2026-12-09.
    const f = whirlpoolFee(buf(653, (v) => { v.setUint16(45, 400, true); v.setUint16(47, 1300, true); }))!;
    expect(f.feeRate).toBeCloseTo(0.0004, 10);
    expect(f.lpShare).toBeCloseTo(0.87, 10);
  });
  it("Raydium AMM v4: 25/10000 → 0.25%, documented LP share", () => {
    const f = raydiumV4Fee(buf(752, (v) => { v.setBigUint64(144, 25n, true); v.setBigUint64(152, 10000n, true); }))!;
    expect(f.feeRate).toBe(0.0025);
    expect(f.lpShare).toBe(0.88);
  });
  it("Raydium CLMM / CPMM configs", () => {
    const c = raydiumClmmConfigFee(buf(117, (v) => { v.setUint32(43, 120000, true); v.setUint32(47, 400, true); v.setUint32(53, 40000, true); }))!;
    expect(c.feeRate).toBeCloseTo(0.0004, 10);
    expect(c.lpShare).toBeCloseTo(0.84, 10);
    const p = raydiumCpmmConfigFee(buf(236, (v) => { v.setBigUint64(12, 2500n, true); v.setBigUint64(20, 120000n, true); v.setBigUint64(28, 40000n, true); }))!;
    expect(p.feeRate).toBeCloseTo(0.0025, 10);
    expect(p.lpShare).toBeCloseTo(0.84, 10);
  });
  it("implausible or short data is unknown, never guessed", () => {
    expect(whirlpoolFee(new Uint8Array(10))).toBeNull();
    expect(whirlpoolFee(buf(653, (v) => v.setUint16(45, 0, true)))).toBeNull();
    expect(raydiumV4Fee(buf(752, (v) => { v.setBigUint64(144, 25n, true); }))).toBeNull(); // zero denominator
    expect(POOL_PROGRAMS.LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo!.feeFrom).toBe("none");
  });
});
