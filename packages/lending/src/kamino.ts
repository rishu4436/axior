import { z } from "zod";
import type { BorrowMarket, EarnMarket } from "./types";

/**
 * Kamino Lend public API (docs.kamino.com, api.kamino.finance; no key). Verified live 2026-12-04:
 *   GET /v2/kamino-market                         → markets
 *   GET /kamino-market/{market}/reserves/metrics  → per reserve: maxLtv, supplyApy, borrowApy, totals (fractions)
 *   GET /markets/collateral-reserves              → collateral→borrow terms: maxLtv, liquidationLtv, borrowFactor
 * Rates are APY fractions (0.0749 = 7.49%).
 */
export const KAMINO = "https://api.kamino.finance";
export const KAMINO_MARKETS = {
  main: "7u3HeHxYDLhnCoErrtycNokbQYbWGzLs6JSDqGAv5PfF",
  xstocks: "5wJeMrUYECGq41fxRESKALVcHnNX26TAWy4W98yULsua",
} as const;

const reserve = z.object({ reserve: z.string(), liquidityToken: z.string(), liquidityTokenMint: z.string(), maxLtv: z.string(), borrowApy: z.string(), supplyApy: z.string(), totalSupply: z.string(), totalBorrow: z.string(), totalSupplyUsd: z.string(), totalBorrowUsd: z.string() });
const term = z.object({ reserve: z.string(), maxLtv: z.string(), liquidationLtv: z.string(), borrowFactor: z.string().optional(), elevationGroup: z.number().optional() });
const collateral = z.object({ lendingMarket: z.string(), lendingMarketName: z.string().nullable().optional(), collateralReserve: z.string(), collateralMint: z.string(), borrowReserveTerms: z.array(term) });

export type KaminoReserve = z.infer<typeof reserve>;

export function normalizeKamino(market: string, reservesRaw: unknown, termsRaw: unknown, fetchedAt: number): { borrow: BorrowMarket[]; earn: EarnMarket[]; reserves: KaminoReserve[] } {
  const reserves = z.array(reserve).parse(reservesRaw);
  const byReserve = new Map(reserves.map((r) => [r.reserve, r]));
  const priceOf = (r: KaminoReserve) => (Number(r.totalSupply) > 0 ? Number(r.totalSupplyUsd) / Number(r.totalSupply) : null);
  const terms = z.object({ collateralReserves: z.array(collateral) }).parse(termsRaw).collateralReserves.filter((c) => c.lendingMarket === market);
  const borrow: BorrowMarket[] = [];
  const seen = new Set<string>();
  for (const c of terms) {
    const col = byReserve.get(c.collateralReserve);
    if (!col) continue;
    for (const t of c.borrowReserveTerms) {
      const debt = byReserve.get(t.reserve);
      const key = `${c.collateralReserve}:${t.reserve}:${t.elevationGroup ?? 0}`;
      if (!debt || seen.has(key)) continue;
      seen.add(key);
      borrow.push({
        venue: "kamino",
        id: key,
        market,
        collateral: { mint: col.liquidityTokenMint, symbol: col.liquidityToken, decimals: null, priceUsd: priceOf(col) },
        debt: { mint: debt.liquidityTokenMint, symbol: debt.liquidityToken, decimals: null, priceUsd: priceOf(debt) },
        maxLtv: Number(t.maxLtv),
        liquidationThreshold: Number(t.liquidationLtv),
        collateralSupplyApr: Number(col.supplyApy),
        borrowRate: Number(debt.borrowApy),
        rateKind: "APY",
        borrowableAtomic: null,
        minimumBorrowAtomic: null,
        totalCollateralUsd: Number(col.totalSupplyUsd),
        totalDebtUsd: Number(debt.totalBorrowUsd),
        source: `${KAMINO}/markets/collateral-reserves + /kamino-market/${market}/reserves/metrics`,
        fetchedAt,
      });
    }
  }
  const earn: EarnMarket[] = reserves.map((r) => ({
    venue: "kamino",
    id: r.reserve,
    asset: { mint: r.liquidityTokenMint, symbol: r.liquidityToken, decimals: null, priceUsd: priceOf(r) },
    shareToken: null,
    supplyRate: Number(r.supplyApy),
    rewardsRate: null,
    totalRate: Number(r.supplyApy),
    rateKind: "APY",
    totalAssetsAtomic: null,
    withdrawableAtomic: null,
    source: `${KAMINO}/kamino-market/${market}/reserves/metrics`,
    fetchedAt,
  }));
  return { borrow, earn, reserves };
}

export async function fetchKamino(market: string, fetchImpl: typeof fetch = fetch) {
  const [r, t] = await Promise.all([fetchImpl(`${KAMINO}/kamino-market/${market}/reserves/metrics`), fetchImpl(`${KAMINO}/markets/collateral-reserves`)]);
  if (!r.ok) throw new Error(`Kamino reserves ${r.status}`);
  if (!t.ok) throw new Error(`Kamino collateral-reserves ${t.status}`);
  return normalizeKamino(market, await r.json(), await t.json(), Date.now());
}
