import { Dec } from "./decimal";

export interface PriceObservation {
  price: Dec;
  currency: string;
  /** Unix ms of the observation. */
  timestamp: number;
  /** Canonical underlying identifier, e.g. "NASDAQ:NVDA". */
  underlyingId: string;
}

export type PremiumResult =
  | { ok: true; premiumPct: Dec; ageGapMs: number }
  | { ok: false; reason: "MISSING_PRICE" | "UNDERLYING_MISMATCH" | "CURRENCY_MISMATCH" | "STALE_TIMESTAMPS" | "INVALID_REFERENCE" };

/**
 * Premium/discount (%) = ((tokenized − reference) / reference) × 100.
 * Only computed when both prices exist, refer to the same underlying, use the
 * same currency, and were observed within `maxGapMs` of each other.
 */
export function rwaPremium(
  tokenized: PriceObservation | null,
  reference: PriceObservation | null,
  maxGapMs: number,
): PremiumResult {
  if (!tokenized || !reference) return { ok: false, reason: "MISSING_PRICE" };
  if (tokenized.underlyingId !== reference.underlyingId) return { ok: false, reason: "UNDERLYING_MISMATCH" };
  if (tokenized.currency !== reference.currency) return { ok: false, reason: "CURRENCY_MISMATCH" };
  if (!reference.price.isPositive()) return { ok: false, reason: "INVALID_REFERENCE" };
  const gap = Math.abs(tokenized.timestamp - reference.timestamp);
  if (gap > maxGapMs) return { ok: false, reason: "STALE_TIMESTAMPS" };
  const premiumPct = tokenized.price.sub(reference.price).div(reference.price).mul("100");
  return { ok: true, premiumPct, ageGapMs: gap };
}
