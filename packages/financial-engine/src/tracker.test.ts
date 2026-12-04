import { describe, expect, it } from "vitest";
import { Dec } from "./decimal";
import { assessTrackerPremium } from "./rwa";

const now = 1_800_000_000_000;
const base = { underlyingId: "NASDAQ:NVDA", now, maxAgeMs: 15 * 60_000, maxGapMs: 5 * 60_000 };
describe("tracker certificate premium", () => {
  it("uses underlying × shares-per-token as the per-token reference", () => {
    const r = assessTrackerPremium({ ...base, token: { price: Dec.from("202"), timestamp: now - 1000 }, underlying: { price: Dec.from("200"), timestamp: now - 2000, underlyingId: "NASDAQ:NVDA" }, sharesPerToken: { value: Dec.from("1.005"), timestamp: now - 2000 } });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.referencePerToken.toString()).toBe("201");
      expect(r.premiumPct.toString(6)).toBe("0.497512");
    }
  });
  it("refuses a stale underlying (market closed) instead of using the last close", () => {
    const r = assessTrackerPremium({ ...base, token: { price: Dec.from("175"), timestamp: now }, underlying: { price: Dec.from("211"), timestamp: now - 100 * 86_400_000, underlyingId: "NASDAQ:NVDA" }, sharesPerToken: { value: Dec.from("1.0009"), timestamp: now } });
    expect(r).toMatchObject({ ok: false, reason: "STALE_REFERENCE" });
  });
  it("refuses missing ratio, stale token and mismatched underlying", () => {
    const u = { price: Dec.from("200"), timestamp: now, underlyingId: "NASDAQ:NVDA" };
    expect(assessTrackerPremium({ ...base, token: { price: Dec.from("1"), timestamp: now }, underlying: u, sharesPerToken: null })).toMatchObject({ ok: false, reason: "MISSING_PRICE" });
    expect(assessTrackerPremium({ ...base, token: { price: Dec.from("1"), timestamp: now - 3_600_000 }, underlying: u, sharesPerToken: { value: Dec.ONE, timestamp: now } })).toMatchObject({ ok: false, reason: "STALE_TOKEN_PRICE" });
    expect(assessTrackerPremium({ ...base, token: { price: Dec.from("1"), timestamp: now }, underlying: { ...u, underlyingId: "NASDAQ:TSLA" }, sharesPerToken: { value: Dec.ONE, timestamp: now } })).toMatchObject({ ok: false, reason: "UNDERLYING_MISMATCH" });
  });
});
