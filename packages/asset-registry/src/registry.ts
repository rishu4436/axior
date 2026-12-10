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

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const SOL_MINT = "So11111111111111111111111111111111111111112";

/** True only for mints in AXIOR's reviewed registry with VERIFIED status. */
export function isReviewedMint(mint: string, list: AssetRecord[] = ALL): boolean {
  return byMint(mint, list)?.verification === "VERIFIED";
}

/**
 * Trading resolution. Reviewed (VERIFIED) registry mints resolve directly. Any other mint resolves ONLY from
 * `admitted`: records the SERVER built after reading the mint account on-chain and finding it in Jupiter's token
 * search (see apps/web/src/server/unreviewed.ts). Client input never populates `admitted`.
 * Registry entries AXIOR found to be MISMATCH or FAILED stay blocked even if admitted.
 */
export function resolveTradableMint(mint: string, admitted: AssetRecord[] = [], list: AssetRecord[] = ALL): AssetRecord {
  const a = byMint(mint, list);
  if (a?.verification === "VERIFIED") return a;
  if (a && (a.verification === "MISMATCH" || a.verification === "FAILED")) throw new Error(`Mint ${mint} (${a.symbol}) is ${a.verification} in the AXIOR registry`);
  const x = admitted.find((r) => r.mint === mint);
  if (x) return x;
  throw new Error(`Mint ${mint} is not in the AXIOR verified registry and was not admitted by the on-chain check`);
}

/** Symbol search returns candidates for display only — callers must pick by mint. */
export function searchBySymbol(symbol: string, list: AssetRecord[] = ALL): AssetRecord[] {
  const s = symbol.toLowerCase();
  return list.filter((a) => a.symbol.toLowerCase() === s);
}
