/** Normalized lending data. Every number keeps its source unit documented. */
export type Venue = "jupiter-lend" | "kamino";

export interface TokenRef { mint: string; symbol: string; decimals: number | null; priceUsd: number | null; coingeckoId?: string | null }

/** A collateral → debt borrowing pair (Jupiter Lend vault, or a Kamino collateral/borrow reserve pair). */
export interface BorrowMarket {
  venue: Venue;
  id: string;
  market: string;
  collateral: TokenRef;
  debt: TokenRef;
  /** Max loan-to-value as a fraction (0.8 = 80%). */
  maxLtv: number;
  /** Liquidation LTV threshold as a fraction, null when the venue's public API does not expose it. */
  liquidationThreshold: number | null;
  /** APR on the collateral side (fraction / year), null if not reported. */
  collateralSupplyApr: number | null;
  /** Borrow APR (fraction / year). Kamino reports APY; see rateKind. */
  borrowRate: number | null;
  rateKind: "APR" | "APY";
  /** Debt-token liquidity currently borrowable (atomic), null if unknown. */
  borrowableAtomic: string | null;
  minimumBorrowAtomic: string | null;
  totalCollateralUsd: number | null;
  totalDebtUsd: number | null;
  source: string;
  fetchedAt: number;
}

export interface EarnMarket {
  venue: Venue;
  id: string;
  asset: TokenRef;
  shareToken: { mint: string; symbol: string } | null;
  supplyRate: number | null;
  rewardsRate: number | null;
  totalRate: number | null;
  rateKind: "APR" | "APY";
  totalAssetsAtomic: string | null;
  withdrawableAtomic: string | null;
  source: string;
  fetchedAt: number;
}
