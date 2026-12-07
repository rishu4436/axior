import type { AssetRecord } from "@axior/asset-registry";

export const RESEARCH_TABS = ["overview", "fundamentals", "technicals", "onchain", "holders", "derivatives", "risk", "venues", "news"] as const;
export type ResearchTab = (typeof RESEARCH_TABS)[number];
export type ResearchCategory = "stablecoin" | "tokenized_equity" | "crypto";

export function categoryOf(a: Pick<AssetRecord, "categories">): ResearchCategory {
  if (a.categories.includes("STABLECOIN")) return "stablecoin";
  if (a.categories.includes("TOKENIZED_SECURITY")) return "tokenized_equity";
  return "crypto";
}
/** Only the research tabs relevant to the asset category (owner brief §3): no speculative indicators for stablecoins. */
export function tabsFor(a: Pick<AssetRecord, "categories" | "coingeckoRwaId">): ResearchTab[] {
  const c = categoryOf(a);
  if (c === "stablecoin") return ["overview", "venues", "holders", "onchain", "risk", "news"];
  if (c === "tokenized_equity") return ["overview", "venues", "technicals", "holders", "onchain", "risk", ...(a.coingeckoRwaId ? (["derivatives"] as ResearchTab[]) : []), "news"];
  return [...RESEARCH_TABS];
}
