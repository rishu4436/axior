/**
 * Pool program identification and on-chain fee decoding for the LP planner (§14). Read-only byte parsing; offsets follow
 * each program's published account layouts. Anything not decoded is reported unknown, never assumed.
 */
export type PoolModel = "CONSTANT_PRODUCT" | "CLMM" | "DLMM" | "UNSUPPORTED";
export interface PoolProgram { id: string; name: string; model: PoolModel; feeFrom: "pool" | "config" | "none" }

export const POOL_PROGRAMS: Record<string, PoolProgram> = {
  whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc: { id: "orca-whirlpool", name: "Orca Whirlpool", model: "CLMM", feeFrom: "pool" },
  CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK: { id: "raydium-clmm", name: "Raydium CLMM", model: "CLMM", feeFrom: "config" },
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8": { id: "raydium-amm-v4", name: "Raydium AMM v4", model: "CONSTANT_PRODUCT", feeFrom: "pool" },
  CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C: { id: "raydium-cpmm", name: "Raydium CPMM", model: "CONSTANT_PRODUCT", feeFrom: "config" },
  LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo: { id: "meteora-dlmm", name: "Meteora DLMM", model: "DLMM", feeFrom: "none" },
  Eo7WjKq67rjJQSZxS6z3YkapzY3eMj6Xy8X5EQVn5UaB: { id: "meteora-damm-v1", name: "Meteora Dynamic AMM", model: "CONSTANT_PRODUCT", feeFrom: "none" },
  cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG: { id: "meteora-damm-v2", name: "Meteora DAMM v2", model: "CONSTANT_PRODUCT", feeFrom: "none" },
};

export interface PoolFee { feeRate: number; lpShare: number; source: string }
const dv = (d: Uint8Array) => new DataView(d.buffer, d.byteOffset, d.byteLength);
const sane = (f: PoolFee | null) => (f && f.feeRate > 0 && f.feeRate < 0.1 && f.lpShare > 0 && f.lpShare <= 1 ? f : null);

/** Orca Whirlpool: fee_rate u16 @45 (hundredths of a bp), protocol_fee_rate u16 @47 (bp of the fee). */
export function whirlpoolFee(d: Uint8Array): PoolFee | null {
  if (d.length < 49) return null;
  const v = dv(d);
  return sane({ feeRate: v.getUint16(45, true) / 1e6, lpShare: 1 - v.getUint16(47, true) / 1e4, source: "Whirlpool account fee_rate / protocol_fee_rate" });
}
/** Raydium AMM v4: Fees.trade_fee_numerator/denominator @144/@152; LPs receive 0.22 of the 0.25 points per Raydium docs (ratio 0.88). */
export function raydiumV4Fee(d: Uint8Array): PoolFee | null {
  if (d.length < 160) return null;
  const v = dv(d);
  const num = Number(v.getBigUint64(144, true)), den = Number(v.getBigUint64(152, true));
  return den ? sane({ feeRate: num / den, lpShare: 0.88, source: "AmmInfo trade fee; LP share 0.22/0.25 per Raydium docs" }) : null;
}
/** Raydium CLMM pool → amm_config pubkey @9. Config: protocol_fee_rate u32 @43, trade_fee_rate u32 @47, fund_fee_rate u32 @53 (all /1e6). */
export const raydiumClmmConfigKey = (d: Uint8Array) => (d.length >= 41 ? d.subarray(9, 41) : null);
export function raydiumClmmConfigFee(c: Uint8Array): PoolFee | null {
  if (c.length < 57) return null;
  const v = dv(c);
  return sane({ feeRate: v.getUint32(47, true) / 1e6, lpShare: 1 - (v.getUint32(43, true) + v.getUint32(53, true)) / 1e6, source: "AmmConfig trade_fee_rate, minus protocol and fund shares" });
}
/** Raydium CPMM pool → amm_config pubkey @8. Config: trade_fee_rate u64 @12, protocol_fee_rate u64 @20, fund_fee_rate u64 @28 (all /1e6). */
export const raydiumCpmmConfigKey = (d: Uint8Array) => (d.length >= 40 ? d.subarray(8, 40) : null);
export function raydiumCpmmConfigFee(c: Uint8Array): PoolFee | null {
  if (c.length < 36) return null;
  const v = dv(c);
  return sane({ feeRate: Number(v.getBigUint64(12, true)) / 1e6, lpShare: 1 - (Number(v.getBigUint64(20, true)) + Number(v.getBigUint64(28, true))) / 1e6, source: "CPMM AmmConfig trade_fee_rate, minus protocol and fund shares" });
}
