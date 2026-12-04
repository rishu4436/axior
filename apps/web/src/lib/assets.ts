import { verifiedAssets, type AssetRecord } from "@axior/asset-registry";

/** Assets tradable in the terminal: verified registry entries (quote = USDC). */
export const TRADABLE: AssetRecord[] = verifiedAssets().filter((a) => a.id !== "usdc" && a.id !== "usdt");
export const USDC = verifiedAssets().find((a) => a.id === "usdc")!;
export function tradable(id: string): AssetRecord | undefined {
  return TRADABLE.find((a) => a.id === id);
}
export const isRwa = (a: AssetRecord) => a.categories.includes("TOKENIZED_SECURITY");

/** Demo perpetual simulation markets. Modeled on Jupiter Perps custody assets present in the verified registry. */
export const DEMO_PERP_ASSETS = new Set(["sol"]);
export const DEMO_ASSUMPTIONS = {
  spotFeeBps: 10,
  spotSlippageBps: 10,
  perpFeeBps: 6,
  perpSlippageBps: 5,
  maintenanceMarginRate: "0.005",
  maxLeverage: "20",
} as const;
