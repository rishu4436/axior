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

const ago = (ms: number) => (ms < 7_200_000 ? `${Math.round(ms / 60_000)} min` : ms < 259_200_000 ? `${Math.round(ms / 3_600_000)} h` : `${Math.round(ms / 86_400_000)} days`);

export type ReferenceAssessment =
  | { ok: true; referencePerToken: Dec; premiumPct: Dec; ageGapMs: number }
  | { ok: false; reason: "MISSING_PRICE" | "STALE_REFERENCE" | "STALE_TOKEN_PRICE" | "STALE_TIMESTAMPS" | "INVALID_REFERENCE" | "UNDERLYING_MISMATCH" | "CURRENCY_MISMATCH"; detail: string };

/**
 * Tracker-certificate premium. A token can represent more than one underlying share (dividends reinvested:
 * xStocks expose a shares-per-token ratio), so the per-token reference is `underlying × sharesPerToken`.
 * Every input must be fresh relative to `now` (maxAgeMs) and the token/reference observations close to each
 * other (maxGapMs). Outside the underlying's trading session the reference goes stale and NO premium is produced.
 */
export function assessTrackerPremium(input: {
  underlyingId: string;
  token: { price: Dec; timestamp: number } | null;
  underlying: { price: Dec; timestamp: number; underlyingId: string } | null;
  sharesPerToken: { value: Dec; timestamp: number } | null;
  now: number;
  maxAgeMs: number;
  maxGapMs: number;
}): ReferenceAssessment {
  const { token, underlying, sharesPerToken: r, now } = input;
  if (!token || !underlying || !r) return { ok: false, reason: "MISSING_PRICE", detail: !token ? "no token price" : !underlying ? "no underlying price" : "no shares-per-token ratio" };
  if (underlying.underlyingId !== input.underlyingId) return { ok: false, reason: "UNDERLYING_MISMATCH", detail: `${underlying.underlyingId} ≠ ${input.underlyingId}` };
  if (now - underlying.timestamp > input.maxAgeMs) return { ok: false, reason: "STALE_REFERENCE", detail: `underlying price is ${ago(now - underlying.timestamp)} old` };
  if (now - r.timestamp > input.maxAgeMs) return { ok: false, reason: "STALE_REFERENCE", detail: `shares-per-token ratio is ${ago(now - r.timestamp)} old` };
  if (now - token.timestamp > input.maxAgeMs) return { ok: false, reason: "STALE_TOKEN_PRICE", detail: `token price is ${ago(now - token.timestamp)} old` };
  if (!r.value.isPositive()) return { ok: false, reason: "INVALID_REFERENCE", detail: "non-positive ratio" };
  const ref = underlying.price.mul(r.value);
  const res = rwaPremium({ price: token.price, currency: "USD", timestamp: token.timestamp, underlyingId: input.underlyingId }, { price: ref, currency: "USD", timestamp: underlying.timestamp, underlyingId: input.underlyingId }, input.maxGapMs);
  if (!res.ok) return { ok: false, reason: res.reason, detail: res.reason === "STALE_TIMESTAMPS" ? "token and reference observed too far apart" : res.reason };
  return { ok: true, referencePerToken: ref, premiumPct: res.premiumPct, ageGapMs: res.ageGapMs };
}
