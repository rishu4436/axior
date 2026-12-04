import type { AssetRecord } from "./types";
import generated from "./registry.generated.json";

const ALL = generated.assets as AssetRecord[];

export const REGISTRY_GENERATED_AT: string = generated.generatedAt;

export function allAssets(): AssetRecord[] {
  return ALL;
}

export function verifiedAssets(): AssetRecord[] {
  return ALL.filter((a) => a.verification === "VERIFIED");
}

/** Lookup by mint — the ONLY settlement identifier. */
export function byMint(mint: string, list: AssetRecord[] = ALL): AssetRecord | undefined {
  return list.find((a) => a.mint === mint);
}

export function byId(id: string, list: AssetRecord[] = ALL): AssetRecord | undefined {
  return list.find((a) => a.id === id);
}

export function byCoingeckoId(cg: string, list: AssetRecord[] = ALL): AssetRecord | undefined {
  return list.find((a) => a.coingeckoId === cg);
}

/**
 * Returns the asset only if the mint is in the registry AND verified.
 * A token that merely shares a symbol never resolves.
 */
export function requireVerifiedMint(mint: string, list: AssetRecord[] = ALL): AssetRecord {
  const a = byMint(mint, list);
  if (!a) throw new Error(`Mint ${mint} is not in the AXIOR verified registry`);
  if (a.verification !== "VERIFIED") throw new Error(`Mint ${mint} (${a.symbol}) is ${a.verification}, not VERIFIED`);
  return a;
}

/** Symbol search returns candidates for display only — callers must pick by mint. */
export function searchBySymbol(symbol: string, list: AssetRecord[] = ALL): AssetRecord[] {
  const s = symbol.toLowerCase();
  return list.filter((a) => a.symbol.toLowerCase() === s);
}
