import { byMint } from "@axior/asset-registry";
import type { BalanceDiff } from "@axior/solana";
import type { ValuedLeg } from "./gate";

export const WSOL = "So11111111111111111111111111111111111111112";

/** Which CoinGecko ids are needed to value a set of simulated balance diffs. */
export function priceIdsFor(diffs: BalanceDiff[]): string[] {
  const ids = new Set<string>(["solana"]);
  for (const d of diffs) if (d.kind === "token" && d.mint) { const cg = byMint(d.mint)?.coingeckoId; if (cg) ids.add(cg); }
  return [...ids];
}

/** Build valued legs from simulated diffs. Any token the registry cannot verify, or without a price, gets priceUsd=null (fail closed). */
export function legsFromDiffs(diffs: BalanceDiff[], prices: Record<string, number | undefined>): ValuedLeg[] {
  const fixed = (n: number | undefined) => (n !== undefined && Number.isFinite(n) && n > 0 ? n.toFixed(12) : null);
  const legs: ValuedLeg[] = [];
  for (const d of diffs) {
    const delta = BigInt(d.delta);
    if (d.kind === "lamports") legs.push({ asset: "SOL", deltaAtomic: delta, decimals: 9, priceUsd: fixed(prices["solana"]) });
    else if (d.mint) {
      const a = byMint(d.mint);
      legs.push({ asset: d.mint, deltaAtomic: delta, decimals: a?.decimals ?? 0, priceUsd: a?.coingeckoId ? fixed(prices[a.coingeckoId]) : null });
    }
  }
  return legs;
}
