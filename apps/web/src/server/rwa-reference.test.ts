import { describe, expect, it } from "vitest";
import { Dec } from "@axior/financial-engine";
import { buildReference, pickQuote, usEquitySessionOpen, type Quote } from "./rwa-reference";

const T_OPEN = Date.UTC(2026, 11, 4, 15, 0); // Fri 10:00 America/New_York (EST)
const T_CLOSED = Date.UTC(2026, 11, 5, 15, 0); // Sat 10:00 America/New_York
const equity = (t: number, src = "Pyth Hermes Equity.US.NVDA/USD"): Quote => ({ price: Dec.from("180"), timestamp: t, source: src, confBps: 1 });
const token = (t: number, src = "coingecko:simple/price"): Quote => ({ price: Dec.from("181.80"), timestamp: t, source: src });
const shares = { value: Dec.from("1.001"), timestamp: T_OPEN };

describe("RWA reference policy", () => {
  it("selects the freshest acceptable observation, preserving source preference for ties", () => {
    const first = equity(T_OPEN, "primary");
    const newer = equity(T_OPEN + 1000, "fallback");
    expect(pickQuote(first, newer)).toBe(newer);
    expect(pickQuote(first, { ...newer, confBps: 201 })).toBe(first);
    expect(pickQuote(first, equity(T_OPEN, "fallback"))).toBe(first);
  });
  it.each(["2026-12-04T21:00Z", "2026-12-04T21:02Z", "2026-12-04T21:14Z", "2026-11-27T18:02Z", "2026-12-25T15:00Z"])("withholds a premium even when every feed is fresh outside the session at %s", (iso) => {
    const now = Date.parse(iso);
    const r = buildReference({ underlyingId: "NASDAQ:NVDA", now, hermesConfigured: true, hermesError: null, equity: equity(now - 120_000), token: token(now), shares: { ...shares, timestamp: now }, redemption: null });
    expect(r).toMatchObject({ sessionOpen: false, status: "BLOCKED", premiumPct: null, referencePerToken: null });
    expect(r.reason).toMatch(/^MARKET_CLOSED:/);
  });
  it("waits for an in-session equity observation after the opening bell", () => {
    const now = Date.parse("2026-12-04T14:30Z");
    const r = buildReference({ underlyingId: "NASDAQ:NVDA", now, hermesConfigured: true, hermesError: null, equity: equity(now - 10_000), token: token(now), shares: { ...shares, timestamp: now }, redemption: null });
    expect(r).toMatchObject({ sessionOpen: true, status: "BLOCKED", premiumPct: null });
    expect(r.reason).toMatch(/^STALE_REFERENCE:/);
  });
  it("computes premium from CoinGecko token vs Pyth equity × mint multiplier when all are fresh", () => {
    const r = buildReference({ underlyingId: "NASDAQ:NVDA", now: T_OPEN, hermesConfigured: true, hermesError: null, equity: equity(T_OPEN - 30_000), token: token(T_OPEN - 20_000), shares, redemption: null });
    expect(r.status).toBe("AVAILABLE");
    expect(r.sessionOpen).toBe(true);
    expect(r.premiumPct).toBe("0.8991"); // (181.80 - 180.18) / 180.18
    expect(r.referencePerToken).toBe("180.1800");
    expect(r.tokenPrice?.source).toBe("coingecko:simple/price");
    expect(r.source).toContain("Hermes");
  });
  it("labels a stale equity quote as MARKET_CLOSED outside the US session and never uses the last close", () => {
    expect(usEquitySessionOpen(T_CLOSED)).toBe(false);
    const r = buildReference({ underlyingId: "NASDAQ:NVDA", now: T_CLOSED, hermesConfigured: true, hermesError: null, equity: equity(T_CLOSED - 20 * 60 * 60_000), token: token(T_CLOSED - 20_000), shares, redemption: null });
    expect(r.status).toBe("BLOCKED");
    expect(r.premiumPct).toBeNull();
    expect(r.reason).toMatch(/^MARKET_CLOSED:/);
    expect(r.reason).toMatch(/last close is not used/i);
    expect(r.underlying?.price).toBe(180); // shown for context, not used as a premium input
  });
  it("stays STALE_REFERENCE (not MARKET_CLOSED) when the session is open but the feed is old", () => {
    const r = buildReference({ underlyingId: "NASDAQ:NVDA", now: T_OPEN, hermesConfigured: true, hermesError: null, equity: equity(T_OPEN - 2 * 60 * 60_000), token: token(T_OPEN), shares, redemption: null });
    expect(r.status).toBe("BLOCKED");
    expect(r.reason).toMatch(/^STALE_REFERENCE:/);
    expect(r.reason).not.toMatch(/MARKET_CLOSED/);
  });
  it("falls back to the blocked missing-price state when the key is absent and there is no on-chain quote", () => {
    const r = buildReference({ underlyingId: "NASDAQ:NVDA", now: T_OPEN, hermesConfigured: false, hermesError: null, equity: null, token: token(T_OPEN), shares, redemption: null });
    expect(r.status).toBe("BLOCKED");
    expect(r.premiumPct).toBeNull();
    expect(r.reason).toMatch(/Hermes API key not configured/);
  });
  it("falls back when Hermes errors and no on-chain quote is usable", () => {
    const r = buildReference({ underlyingId: "NASDAQ:NVDA", now: T_OPEN, hermesConfigured: true, hermesError: "Hermes HTTP 502", equity: null, token: token(T_OPEN), shares, redemption: null });
    expect(r.reason).toMatch(/Hermes unavailable \(Hermes HTTP 502\)/);
  });
  it("explains when the Hermes key is not entitled to a feed", () => {
    const stale = equity(T_OPEN - 100 * 86_400_000, "Pyth on-chain Equity.US.NVDA/USD");
    const r = buildReference({ underlyingId: "NASDAQ:NVDA", now: T_OPEN, hermesConfigured: true, hermesError: null, hermesNotEntitled: true, equity: stale, token: token(T_OPEN), shares, redemption: null });
    expect(r.underlying?.price).toBe(180);
    expect(r.status).toBe("BLOCKED");
    expect(r.premiumPct).toBeNull();
    expect(r.reason).toMatch(/^NOT_ENTITLED:/);
  });
  it("does not treat a wide-confidence equity quote as a price (caller drops it)", () => {
    const r = buildReference({ underlyingId: "NASDAQ:NVDA", now: T_OPEN, hermesConfigured: true, hermesError: null, equity: null, token: token(T_OPEN), shares, redemption: null });
    expect(r.reason).toMatch(/no acceptable Pyth equity quote/);
  });
});
