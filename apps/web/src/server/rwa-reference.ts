import { Dec, assessTrackerPremium } from "@axior/financial-engine";
import { usEquitySessionOpen } from "@axior/alerts";
import { acceptConfidence, MAX_CONF_BPS, type HermesPrice } from "@axior/solana";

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
 * Pick the freshest acceptable quote from preferred sources (first wins if present and not wide-conf).
 * A wide-confidence Hermes quote is dropped, not used.
 */
export function pickQuote(...cands: (Quote | null | undefined)[]): Quote | null {
  return cands.find((c): c is Quote => !!c && c.price.isPositive() && c.timestamp > 0 && (c.confBps == null || c.confBps <= MAX_CONF_BPS)) ?? null;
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
    } else if (assess.reason === "STALE_REFERENCE" && !sessionOpen) {
      reason = `MARKET_CLOSED: ${assess.detail}. US regular session is Mon–Fri 09:30–16:00 America/New_York (holidays not modeled). The last close is not used as a reference.`;
    } else if (input.hermesNotEntitled && !input.equity) {
      reason = "NOT_ENTITLED: the configured Pyth Hermes API key is not granted access to this equity feed. Crypto feeds work; TSLA and QQQ are the entitled US equity feeds today. The last on-chain push (if any) is shown only as context and is not used as a reference when stale.";
    } else if (input.equity === null && input.hermesConfigured) {
      reason = assess.reason === "MISSING_PRICE"
        ? "MISSING_PRICE: no acceptable Pyth equity quote (missing or confidence wider than 2%)"
        : reason;
    }
  }
  const eq = input.equity;
  return {
    source: sources.join(" + "),
    underlying: eq ? { price: Number(eq.price.toString()), publishTime: eq.timestamp, account: input.equityAccount ?? eq.source, source: eq.source, confBps: eq.confBps ?? null } : null,
    sharesPerToken: input.redemption,
    tokenPrice: input.token ? { price: Number(input.token.price.toString()), publishTime: input.token.timestamp, source: input.token.source } : null,
    multiplierCheck: input.shares && input.redemption
      ? { onChain: Number(input.shares.value.toString()), oracle: input.redemption.value, diffBps: Math.round(((input.redemption.value - Number(input.shares.value.toString())) / Number(input.shares.value.toString())) * 10_000) }
      : null,
    status: assess.ok ? "AVAILABLE" : "BLOCKED",
    premiumPct: assess.ok ? assess.premiumPct.toString(4) : null,
    referencePerToken: assess.ok ? assess.referencePerToken.toString(4) : null,
    reason,
    sessionOpen,
  };
}

export { MAX_CONF_BPS };
