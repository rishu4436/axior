import { Dec } from "@axior/financial-engine";

/**
 * Jupiter Perpetuals program (JLP markets SOL/ETH/BTC).
 * Custody account layout follows the published Anchor IDL
 * (github.com/julianfssen/jupiter-perps-anchor-idl-parsing, `Custody`), decoded
 * here by hand for the stable prefix we need. Verified against mainnet on
 * 2026-12-04: decoded mint/decimals match, `increasePositionBps` = 6 (= the
 * documented 0.06% base fee), and the hourly borrow rate derived from
 * `jumpRateState` + utilization reproduces perps-api `longBorrowRatePercent`.
 */
export const JUPITER_PERPS_PROGRAM = "PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu";
export const JLP_POOL = "5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq";
/** Keeper co-signer observed in API-built increase transactions (3rd required signer). */
export const JUPITER_PERPS_KEEPER_SIGNER = "perpSnt3NivMdD5DRFc7VmW6x7PuvQJGNyDTL74mEYx";

export interface PerpAssetDef {
  asset: "SOL" | "ETH" | "BTC";
  mint: string;
  custody: string;
}
export const JLP_ASSETS: PerpAssetDef[] = [
  { asset: "SOL", mint: "So11111111111111111111111111111111111111112", custody: "7xS2gz2bTp3fwCC7knJvUWTEU9Tycczu6VhJYKgi1wdz" },
  { asset: "ETH", mint: "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs", custody: "AQCGyheWPLeo6Qp9WpYS9m3Qj479t7R636N9ey1rEjEn" },
  { asset: "BTC", mint: "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh", custody: "5Pv3gM9JrFFH883SWAhvJC9RPYmo8UNxuFtv5bMMALkm" },
];
export const USDC_CUSTODY = "G18jKKXQwBbrHeiK3C9MRXhkHsLHf7XgCSisykV46EZa";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function b58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let s = "";
  while (n > 0n) {
    s = B58[Number(n % 58n)] + s;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    s = "1" + s;
  }
  return s;
}

export interface Custody {
  pool: string;
  mint: string;
  decimals: number;
  isStable: boolean;
  /** pricing.tradeImpactFeeScalar (linear impact fee constant). */
  tradeImpactFeeScalar: bigint;
  /** pricing.maxLeverage in BPS (5_000_000 = 500x protocol limit used for maintenance margin). */
  maxLeverageBps: bigint;
  permissions: {
    allowSwap: boolean;
    allowAddLiquidity: boolean;
    allowRemoveLiquidity: boolean;
    allowIncreasePosition: boolean;
    allowDecreasePosition: boolean;
    allowCollateralWithdrawal: boolean;
    allowLiquidatePosition: boolean;
  };
  assets: { feesReserves: bigint; owned: bigint; locked: bigint; guaranteedUsd: bigint; globalShortSizes: bigint; globalShortAveragePrices: bigint };
  hourlyFundingDbps: bigint;
  increasePositionBps: bigint;
  decreasePositionBps: bigint;
  maxPositionSizeUsd: bigint;
  /** Annual-rate curve in BPS; targetUtilizationRate scaled by 1e9. */
  jumpRate: { minRateBps: bigint; maxRateBps: bigint; targetRateBps: bigint; targetUtilizationRate: bigint };
  /** USDC lent through JLP Loans in token atomic units (counts toward utilization; 0 on non-USDC custodies). */
  debt: bigint;
}

export function decodeCustody(data: Uint8Array): Custody {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let o = 8; // anchor discriminator
  const pk = () => {
    const s = b58(data.subarray(o, o + 32));
    o += 32;
    return s;
  };
  const u8 = () => data[o++]!;
  const u64 = () => {
    const v = dv.getBigUint64(o, true);
    o += 8;
    return v;
  };
  const u128 = () => {
    const lo = dv.getBigUint64(o, true);
    const hi = dv.getBigUint64(o + 8, true);
    o += 16;
    return (hi << 64n) | lo;
  };
  const pool = pk();
  const mint = pk();
  pk(); // tokenAccount
  const decimals = u8();
  const isStable = u8() === 1;
  o += 32 + 1 + 8 + 4; // OracleParams { oracleAccount, oracleType(enum u8), buffer u64, maxPriceAgeSec u32 }
  const tradeImpactFeeScalar = u64();
  u64(); // buffer
  u64(); // swapSpread
  const maxLeverageBps = u64();
  u64();
  u64(); // maxGlobalLong/ShortSizes
  const p = Array.from(data.subarray(o, o + 7)).map((b) => b === 1);
  o += 7;
  u64(); // targetRatioBps
  const assets = { feesReserves: u64(), owned: u64(), locked: u64(), guaranteedUsd: u64(), globalShortSizes: u64(), globalShortAveragePrices: u64() };
  u128(); // cumulativeInterestRate
  o += 8; // lastUpdate i64
  const hourlyFundingDbps = u64();
  o += 2; // bump, tokenAccountBump
  const increasePositionBps = u64();
  const decreasePositionBps = u64();
  const maxPositionSizeUsd = u64();
  pk(); // dovesOracle
  const jumpRate = { minRateBps: u64(), maxRateBps: u64(), targetRateBps: u64(), targetUtilizationRate: u64() };
  pk(); // dovesAgOracle
  o += 60 * 8 + 8 + 8 + 4 + 8 + 8; // PriceImpactBuffer
  o += 5 * 8; // BorrowLendParams
  o += 16 + 8 + 8; // borrowsFundingRateState
  // `debt` is stored with 1e9 extra precision (verified: debt/1e9 reproduces perps-api shortUtilizationPercent).
  const debt = o + 16 <= data.length ? u128() / 1_000_000_000n : 0n;
  return {
    pool,
    mint,
    decimals,
    isStable,
    tradeImpactFeeScalar,
    maxLeverageBps,
    permissions: {
      allowSwap: p[0]!,
      allowAddLiquidity: p[1]!,
      allowRemoveLiquidity: p[2]!,
      allowIncreasePosition: p[3]!,
      allowDecreasePosition: p[4]!,
      allowCollateralWithdrawal: p[5]!,
      allowLiquidatePosition: p[6]!,
    },
    assets,
    hourlyFundingDbps,
    increasePositionBps,
    decreasePositionBps,
    maxPositionSizeUsd,
    jumpRate,
    debt,
  };
}

/** utilization = (locked + debt) / (owned + debt), per Jupiter docs. */
export function custodyUtilization(c: Custody): Dec {
  const owned = c.assets.owned + c.debt;
  const locked = c.assets.locked + c.debt;
  if (owned === 0n || locked === 0n) return Dec.ZERO;
  return Dec.from(locked).div(Dec.from(owned));
}

/**
 * Hourly borrow rate as a FRACTION (0.000015 = 0.0015%/h) from the jump-rate
 * curve (docs.jup.ag "Jupiter Perps Fees" → Borrow Fee):
 *   u ≤ target: yearly = min + (target − min) · u / targetU
 *   u > target: yearly = target + (max − target) · (u − targetU) / (1 − targetU)
 *   hourly = yearly / 8760
 */
export function hourlyBorrowRate(c: Custody): Dec {
  const u = custodyUtilization(c);
  const tu = Dec.from(c.jumpRate.targetUtilizationRate).div("1000000000");
  const min = Dec.from(c.jumpRate.minRateBps);
  const tgt = Dec.from(c.jumpRate.targetRateBps);
  const max = Dec.from(c.jumpRate.maxRateBps);
  const yearlyBps = u.lte(tu) ? min.add(tgt.sub(min).mul(u).div(tu)) : tgt.add(max.sub(tgt).mul(u.sub(tu)).div(Dec.ONE.sub(tu)));
  return yearlyBps.div("10000").div("8760");
}
