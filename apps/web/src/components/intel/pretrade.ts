import { Dec } from "@axior/financial-engine";

export type SpotSide = "buy" | "sell";
export interface SpotDraft {
  side: SpotSide;
  sizeUsd: number | null;
  quotePriceUsd?: number | null;
}

/** USD estimate for a USDC pair. Use the actual USDC leg for a current quote, or the
 * current ticket and market mark when Jupiter is still loading, unavailable or expired. */
export function liveSpotDraft(
  side: SpotSide,
  input: Dec,
  markUsd: number | null,
  output: Dec | null,
): SpotDraft {
  if (!input.isPositive()) return { side, sizeUsd: null };
  if (output?.isPositive()) {
    const [usdc, base] = side === "buy" ? [input, output] : [output, input];
    return { side, sizeUsd: usdc.toNumber(), quotePriceUsd: usdc.div(base).toNumber() };
  }
  const sizeUsd = side === "buy" ? input.toNumber() : markUsd != null && markUsd > 0 ? input.mul(Dec.fromNumberUnsafe(markUsd)).toNumber() : null;
  return { side, sizeUsd };
}

/** Matches the read-only pretrade route's input limits. Every market, side, size and quote gets its own query key. */
export function preTradeQuery(asset: string, draft: SpotDraft): string | null {
  const { side, sizeUsd, quotePriceUsd } = draft;
  if (sizeUsd == null || !Number.isFinite(sizeUsd) || sizeUsd <= 0 || sizeUsd > 1e9) return null;
  if (quotePriceUsd != null && (!Number.isFinite(quotePriceUsd) || quotePriceUsd <= 0)) return null;
  const params = new URLSearchParams({ asset, side, sizeUsd: String(sizeUsd) });
  if (quotePriceUsd != null) params.set("quotePriceUsd", String(quotePriceUsd));
  return params.toString();
}
