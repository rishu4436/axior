import { z } from "zod";
import type { BorrowMarket, EarnMarket } from "./types";

/**
 * Jupiter Lend REST API (developers.jup.ag/docs/lend). Verified live 2026-12-04, keyless:
 *   GET  /lend/v1/borrow/vaults                → vaults (collateral=supplyToken, debt=borrowToken)
 *   GET  /lend/v1/earn/tokens                  → Earn (jlToken) markets
 *   POST /lend/v1/borrow/operate-instructions  → create/deposit/borrow/repay/withdraw instructions
 *   POST /lend/v1/earn/{deposit,withdraw}-instructions
 * Units (documented):
 *   collateralFactor / liquidationThreshold: per-mille (Borrow API doc: "800 corresponds to 80%").
 *   supplyRate / borrowRate / rewardsRate: basis points per year (Liquidity analytics doc: rate / 100 = APR %).
 */
export const JUP_LEND = "https://api.jup.ag/lend/v1";

const token = z.object({ address: z.string(), symbol: z.string(), uiSymbol: z.string().optional(), decimals: z.number(), price: z.string().nullable().optional(), coingeckoId: z.string().nullable().optional() });
const vault = z.object({
  id: z.number(),
  address: z.string(),
  supplyToken: token,
  borrowToken: token,
  totalSupply: z.string(),
  totalBorrow: z.string(),
  collateralFactor: z.string(),
  liquidationThreshold: z.string(),
  supplyRate: z.string(),
  borrowRate: z.string(),
  borrowable: z.string(),
  minimumBorrowing: z.string(),
});
const earn = z.object({
  id: z.number(),
  address: z.string(),
  symbol: z.string(),
  uiSymbol: z.string().optional(),
  asset: token,
  totalAssets: z.string(),
  supplyRate: z.string(),
  rewardsRate: z.string(),
  totalRate: z.string(),
  liquiditySupplyData: z.object({ withdrawable: z.string() }).partial().optional(),
});

const permille = (s: string) => Number(s) / 1000;
const bpsToFrac = (s: string) => Number(s) / 10_000;
const px = (s: string | null | undefined) => (s != null && Number.isFinite(Number(s)) ? Number(s) : null);
const usd = (atomic: string, dec: number, price: number | null) => (price === null ? null : (Number(atomic) / 10 ** dec) * price);

export function normalizeVaults(raw: unknown, fetchedAt: number): BorrowMarket[] {
  return z.array(vault).parse(raw).map((v) => {
    const cp = px(v.supplyToken.price), dp = px(v.borrowToken.price);
    return {
      venue: "jupiter-lend",
      id: String(v.id),
      market: "main",
      collateral: { mint: v.supplyToken.address, symbol: v.supplyToken.uiSymbol ?? v.supplyToken.symbol, decimals: v.supplyToken.decimals, priceUsd: cp, coingeckoId: v.supplyToken.coingeckoId ?? null },
      debt: { mint: v.borrowToken.address, symbol: v.borrowToken.uiSymbol ?? v.borrowToken.symbol, decimals: v.borrowToken.decimals, priceUsd: dp, coingeckoId: v.borrowToken.coingeckoId ?? null },
      maxLtv: permille(v.collateralFactor),
      liquidationThreshold: permille(v.liquidationThreshold),
      collateralSupplyApr: bpsToFrac(v.supplyRate),
      borrowRate: bpsToFrac(v.borrowRate),
      rateKind: "APR",
      borrowableAtomic: v.borrowable,
      minimumBorrowAtomic: v.minimumBorrowing,
      totalCollateralUsd: usd(v.totalSupply, v.supplyToken.decimals, cp),
      totalDebtUsd: usd(v.totalBorrow, v.borrowToken.decimals, dp),
      source: `${JUP_LEND}/borrow/vaults`,
      fetchedAt,
    } satisfies BorrowMarket;
  });
}

export function normalizeEarn(raw: unknown, fetchedAt: number): EarnMarket[] {
  return z.array(earn).parse(raw).map((e) => ({
    venue: "jupiter-lend",
    id: String(e.id),
    asset: { mint: e.asset.address, symbol: e.asset.uiSymbol ?? e.asset.symbol, decimals: e.asset.decimals, priceUsd: px(e.asset.price), coingeckoId: e.asset.coingeckoId ?? null },
    shareToken: { mint: e.address, symbol: e.uiSymbol ?? e.symbol },
    supplyRate: bpsToFrac(e.supplyRate),
    rewardsRate: bpsToFrac(e.rewardsRate),
    totalRate: bpsToFrac(e.totalRate),
    rateKind: "APR",
    totalAssetsAtomic: e.totalAssets,
    withdrawableAtomic: e.liquiditySupplyData?.withdrawable ?? null,
    source: `${JUP_LEND}/earn/tokens`,
    fetchedAt,
  }));
}

export async function fetchJupiterLend(fetchImpl: typeof fetch = fetch, apiKey?: string) {
  const headers: Record<string, string> = { accept: "application/json" };
  if (apiKey) headers["x-api-key"] = apiKey;
  const [v, e] = await Promise.all([fetchImpl(`${JUP_LEND}/borrow/vaults`, { headers }), fetchImpl(`${JUP_LEND}/earn/tokens`, { headers })]);
  if (!v.ok) throw new Error(`Jupiter Lend vaults ${v.status}`);
  if (!e.ok) throw new Error(`Jupiter Lend earn ${e.status}`);
  const now = Date.now();
  return { borrow: normalizeVaults(await v.json(), now), earn: normalizeEarn(await e.json(), now) };
}

/** Operate payload (signed amounts). MIN_I128 = repay-all / withdraw-all sentinel (Borrow API doc). */
export const MIN_I128 = "-170141183460469231731687303715884105728";
export interface OperateRequest { vaultId: number; positionId: number; signer: string; colAmount: string; debtAmount: string }

export function validateOperate(r: OperateRequest) {
  const signed = /^-?\d+$/;
  if (!Number.isInteger(r.vaultId) || r.vaultId <= 0) throw new Error("vaultId must be a positive integer");
  if (!Number.isInteger(r.positionId) || r.positionId < 0) throw new Error("positionId must be >= 0 (0 creates a position)");
  if (!signed.test(r.colAmount) || !signed.test(r.debtAmount)) throw new Error("colAmount/debtAmount must be signed integer strings");
  if (r.colAmount === "0" && r.debtAmount === "0") throw new Error("Nothing to do: both amounts are zero");
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(r.signer)) throw new Error("signer must be a base58 address");
}
