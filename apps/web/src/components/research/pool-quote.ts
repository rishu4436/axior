import { USDC_MINT } from "@axior/asset-registry";
import type { ResearchPool } from "../../server/pool-research";

/** Display only. Compare a routed quote to one observed pool, without treating pool TVL as executable liquidity. */
export function poolQuote(pool: ResearchPool, args: {
  side: "buy" | "sell"; counterMint: string; input: number; output: number; quotedAt: number;
}) {
  if (pool.stale || Math.abs(args.quotedAt - pool.fetchedAt) > 300_000) return null;
  const [tokens, counter] = args.side === "buy" ? [args.output, args.input] : [args.input, args.output];
  if (![tokens, counter].every((n) => n > 0 && Number.isFinite(n))) return null;
  const quoteMark = args.counterMint === pool.quoteMint ? pool.quotePrice : null;
  const assumesPeg = quoteMark == null && args.counterMint === USDC_MINT;
  const counterUsd = quoteMark ?? (assumesPeg ? 1 : null);
  const size = counterUsd ? counter * counterUsd : pool.price ? tokens * pool.price : null;
  const gap = counterUsd && pool.price ? ((counter * counterUsd) / (tokens * pool.price) - 1) * (args.side === "buy" ? 100 : -100) : null;
  const share = (total: number | null) => total && total > 0 && size ? size / total * 100 : null;
  return { assumesPeg, size, gap, reservePct: share(pool.reserve), volumePct: share(pool.volume) };
}
