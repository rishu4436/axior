import { byMint } from "@axior/asset-registry";
import type { CgEnvelope } from "@axior/coingecko";
import type { BalanceDiff } from "@axior/solana";
import { notionalMicro, type ValuedLeg } from "./gate";

export const WSOL = "So11111111111111111111111111111111111111112";
// The endpoint caches for 30 seconds. Allow two one-minute public price updates at most,
// including time spent reviewing the ticket in a wallet.
export const MAX_REFERENCE_AGE_MS = 120_000;
const MAX_FETCH_AGE_MS = 30_000;

type SimplePrices = Pick<CgEnvelope<Record<string, { usd?: number; last_updated_at?: number }>>, "data" | "cacheStatus" | "fetchedAt">;

/** Market pages can show labelled stale data. A signing decision needs a current price for every moving, valued leg. */
export function executionValue(diffs: BalanceDiff[], quote: SimplePrices, now = Date.now()) {
  if (quote.cacheStatus !== "HIT" && quote.cacheStatus !== "MISS") return null;
  if (!Number.isSafeInteger(quote.fetchedAt) || quote.fetchedAt > now || now - quote.fetchedAt > MAX_FETCH_AGE_MS) return null;
  let expiresAt = now + MAX_REFERENCE_AGE_MS;
  const prices: Record<string, number> = {};
  for (const d of diffs) {
    if (d.delta === "0") continue;
    const id = d.kind === "lamports" ? "solana" : d.mint && byMint(d.mint)?.coingeckoId;
    if (!id) return null;
    const { usd, last_updated_at: seconds } = quote.data[id] ?? {};
    if (typeof usd !== "number" || !Number.isFinite(usd) || usd <= 0) return null;
    if (typeof seconds !== "number" || !Number.isSafeInteger(seconds) || seconds <= 0) return null;
    const observedAt = seconds * 1000;
    if (observedAt > now || now - observedAt >= MAX_REFERENCE_AGE_MS) return null;
    expiresAt = Math.min(expiresAt, observedAt + MAX_REFERENCE_AGE_MS);
    prices[id] = usd;
  }
  const value = notionalMicro(legsFromDiffs(diffs, prices));
  return value.ok && value.micro > 0n ? { micro: value.micro, expiresAt } : null;
}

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
