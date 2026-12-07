import { describe, expect, it } from "vitest";
import { fixture } from "./fixtures";
import { coingeckoInsights, latestInsight } from "./analytics";
import { unavailable, type SourceRef } from "./envelope";

const S: SourceRef = { provider: "coingecko", endpoint: "/insights", fetchedAt: "2026-12-05T08:37:00.000Z" };
const d = (n: string) => (fixture(n) as { data: any }).data;

describe("latest CoinGecko insight (Overview card, t26u)", () => {
  it("picks the newest insight and keeps title, related coins and attribution verbatim", () => {
    const raw = d("insights-solana") as any[];
    const newest = raw.slice().sort((a, b) => Date.parse(b.posted_at) - Date.parse(a.posted_at))[0];
    const li = latestInsight(coingeckoInsights("sol", raw.slice().reverse(), S));
    expect(li.availability).toBe("AVAILABLE");
    expect(li.attribution).toBe("CoinGecko");
    expect(li.item!.title).toBe(newest.title);
    expect(li.item!.postedAt).toBe(newest.posted_at);
    expect(li.item!.relatedCoinIds).toEqual(newest.related_coin_ids);
    expect(newest.description.startsWith(li.item!.excerpt)).toBe(true); // verbatim prefix, never generated
    expect(li.source?.endpoint).toBe("/insights");
  });
  it("excerpt is cut at a word boundary and marked truncated", () => {
    const long = "word ".repeat(100).trim();
    const li = latestInsight(coingeckoInsights("x", [{ title: "T", description: long, related_coin_ids: [], posted_at: "2026-12-06T10:00:00Z" }], S), 50);
    expect(li.item!.truncated).toBe(true);
    expect(li.item!.excerpt.length).toBeLessThanOrEqual(50);
    expect(long.startsWith(li.item!.excerpt)).toBe(true);
    expect(li.item!.excerpt.endsWith("word")).toBe(true);
  });
  it("empty, unsupported and entitlement-denied states are explicit, never hidden", () => {
    const empty = latestInsight(coingeckoInsights("x", [], S));
    expect(empty).toMatchObject({ availability: "EMPTY", item: null });
    expect(empty.reason).toMatch(/No CoinGecko insights/);
    expect(latestInsight(unavailable("context.insights", "x", "CoinGecko Insights", "ASSET_UNSUPPORTED", "id", "no coin id")).availability).toBe("ASSET_UNSUPPORTED");
    const denied = latestInsight(unavailable("context.insights", "x", "CoinGecko Insights", "ENTITLEMENT_DENIED", "/insights", "Plan does not include /insights"));
    expect(denied).toMatchObject({ availability: "ENTITLEMENT_DENIED", item: null, reason: "Plan does not include /insights" });
    expect(latestInsight(undefined).availability).toBe("NOT_COLLECTED");
  });
});
