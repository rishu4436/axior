import { Dec, assessTrackerPremium } from "@axior/financial-engine";
import { usEquitySessionOpen } from "@axior/alerts";
import { acceptConfidence, MAX_CONF_BPS, type HermesPrice } from "@axior/solana/hermes";

export { usEquitySessionOpen };

export interface Quote {
  price: Dec;
  timestamp: number;
  source: string;
  confBps?: number;
  account?: string;
}

export interface ReferenceView {
  source: string;
  underlying: { price: number; publishTime: number; account: string; source: string; confBps: number | null } | null;
  sharesPerToken: { value: number; publishTime: number; account: string } | null;
  tokenPrice: { price: number; publishTime: number; source: string } | null;
  multiplierCheck: { onChain: number; oracle: number; diffBps: number } | null;
  status: "AVAILABLE" | "BLOCKED";
  premiumPct: string | null;
  referencePerToken: string | null;
  reason: string | null;
  sessionOpen: boolean;
}

export const MAX_AGE_MS = 15 * 60_000;
export const MAX_GAP_MS = 5 * 60_000;

function asQuote(p: HermesPrice | undefined, source: string): Quote | null {
  if (!p) return null;
  if (!acceptConfidence(p)) return null;
  return { price: Dec.from(p.price), timestamp: p.publishTime, source, confBps: p.confBps };
}

/**
 * Prefer the newest acceptable quote. Source preference breaks timestamp ties.
 */
export function pickQuote(...cands: (Quote | null | undefined)[]): Quote | null {
  let best: Quote | null = null;
  for (const c of cands) {
    if (!c || !c.price.isPositive() || !Number.isFinite(c.timestamp) || c.timestamp <= 0) continue;
    if (c.confBps != null && !(c.confBps >= 0 && c.confBps <= MAX_CONF_BPS)) continue;
    if (!best || c.timestamp > best.timestamp) best = c;
  }
  return best;
}

export function hermesQuote(p: HermesPrice | undefined, label: string): Quote | null {
  return asQuote(p, label);
}

export function buildReference(input: {
  underlyingId: string;
  now: number;
  hermesConfigured: boolean;
  hermesError: string | null;
  hermesNotEntitled?: boolean;
  equity: Quote | null;
  token: Quote | null;
  shares: { value: Dec; timestamp: number } | null;
  redemption: { value: number; publishTime: number; account: string } | null;
  equityAccount?: string;
}): ReferenceView {
  const sessionOpen = usEquitySessionOpen(input.now);
  const assess = assessTrackerPremium({
    underlyingId: input.underlyingId,
    token: input.token ? { price: input.token.price, timestamp: input.token.timestamp } : null,
    underlying: input.equity ? { price: input.equity.price, timestamp: input.equity.timestamp, underlyingId: input.underlyingId } : null,
    sharesPerToken: input.shares, now: input.now, maxAgeMs: MAX_AGE_MS, maxGapMs: MAX_GAP_MS,
  });
  const sources = [input.equity?.source, input.token?.source, "Token-2022 ScaledUiAmount (mint)"].filter(Boolean);
  let reason: string | null = assess.ok ? null : `${assess.reason}: ${assess.detail}`;
  if (!assess.ok) {
    if (!input.hermesConfigured && !input.equity) {
      reason = "MISSING_PRICE: no underlying price (Pyth Hermes API key not configured; on-chain push account unavailable)";
    } else if (input.hermesError && !input.equity) {
      reason = `MISSING_PRICE: Hermes unavailable (${input.hermesError}); no usable on-chain fallback`;
    } else if (input.hermesNotEntitled) {
      reason = "NOT_ENTITLED: the configured Pyth Hermes API key is not granted access to this equity feed. Crypto feeds work; TSLA and QQQ are the entitled US equity feeds today. Any on-chain push quote is shown only as context and is not used as a reference when stale.";
    } else if (input.equity === null && input.hermesConfigured) {
      reason = assess.reason === "MISSING_PRICE"
        ? "MISSING_PRICE: no acceptable Pyth equity quote (missing or confidence wider than 2%)"
        : reason;
    }
  }
  // Freshness alone cannot authorize a premium immediately after the close.
  // A premarket print must also wait for an in-session equity observation.
  if (!sessionOpen && (assess.ok || (assess.reason === "STALE_REFERENCE" && !input.hermesNotEntitled))) {
    reason = "MARKET_CLOSED: Outside the scheduled US equity session. The last close is not used as a reference.";
  } else if (assess.ok && input.equity && !usEquitySessionOpen(input.equity.timestamp)) {
    reason = "STALE_REFERENCE: Waiting for the first equity quote of the regular session.";
  }
  const available = assess.ok && sessionOpen && reason === null;
  const eq = input.equity;
  return {
    source: sources.join(" + "),
    underlying: eq ? { price: Number(eq.price.toString()), publishTime: eq.timestamp, account: input.equityAccount ?? eq.source, source: eq.source, confBps: eq.confBps ?? null } : null,
    sharesPerToken: input.redemption,
    tokenPrice: input.token ? { price: Number(input.token.price.toString()), publishTime: input.token.timestamp, source: input.token.source } : null,
    multiplierCheck: input.shares && input.redemption
      ? { onChain: Number(input.shares.value.toString()), oracle: input.redemption.value, diffBps: Math.round(((input.redemption.value - Number(input.shares.value.toString())) / Number(input.shares.value.toString())) * 10_000) }
      : null,
    status: available ? "AVAILABLE" : "BLOCKED",
    premiumPct: available ? assess.premiumPct.toString(4) : null,
    referencePerToken: available ? assess.referencePerToken.toString(4) : null,
    reason,
    sessionOpen,
  };
}

export { MAX_CONF_BPS };
