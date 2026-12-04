import feeds from "./pyth-feeds.json" with { type: "json" };

/** Issuer profiles. Every statement is sourced; nothing is inferred. Reviewed 2026-12-04. */
export interface IssuerProfile {
  id: string;
  brand: string;
  legalName: string;
  jurisdiction: string;
  regulator: string;
  instrument: string;
  holderRights: string;
  distribution: string;
  ownership: string;
  sources: { label: string; url: string }[];
}

export const ISSUERS: Record<string, IssuerProfile> = {
  "backed-finance": {
    id: "backed-finance",
    brand: "xStocks (Backed)",
    legalName: "Backed Assets (JE) Limited",
    jurisdiction: "Jersey (special purpose vehicle for issuing and redeeming xStocks)",
    regulator: "Registered with the Jersey Financial Services Commission; EU base prospectus approved by the Liechtenstein FMA (8 May 2026)",
    instrument: "Tracker certificate (bearer debt instrument), stated by the issuer to be collateralised 1:1 by the underlying held with regulated custodians",
    holderRights: "Economic exposure only: no shareholder voting rights and no legal claim on the underlying shares",
    distribution: "Not offered to U.S. persons; transfers only to non-U.S. persons per the xStocks terms",
    ownership: "Parent Backed Finance AG, acquired by a Payward (Kraken) subsidiary around 5 January 2026 per the base prospectus; Payward does not guarantee the issuer's obligations",
    sources: [
      { label: "xStocks product legal overview", url: "https://docs.xstocks.fi/docs/product-legal-overview" },
      { label: "Base prospectus, 8 May 2026", url: "https://www.mfsa.mt/wp-content/uploads/2026/05/Backed-Assets-JE-Limited-Base-Prospectus-Document-dated-08-May-2026.pdf" },
      { label: "Kraken xStocks risk disclosure", url: "https://www.kraken.com/legal/xstocks" },
    ],
  },
};

export interface PythFeedRef { symbol: string; id: string; account: string; verifiedOnChain: boolean }
export interface AssetPythFeeds { equity?: PythFeedRef; redemptionRate?: PythFeedRef; tokenUsd?: PythFeedRef }
/** Pyth feeds discovered and verified by scripts/discover-pyth-feeds.ts. */
export function pythFeedsFor(assetId: string): AssetPythFeeds | null {
  const a = (feeds.assets as Record<string, { feeds: AssetPythFeeds }>)[assetId];
  return a?.feeds ?? null;
}
export const PYTH_FEEDS_GENERATED_AT = feeds.generatedAt;
