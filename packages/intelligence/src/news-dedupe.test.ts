import { describe, expect, it } from "vitest";
import { canonicalUrl, dedupeNews, normalizeTitle } from "./analytics/news-dedupe";

const it0 = (title: string, publisher: string, url: string, postedAt: string, assetIds?: string[]) => ({ title, publisher, url, postedAt, ...(assetIds ? { assetIds } : {}) });

describe("news dedupe (§8)", () => {
  it("canonical URLs drop tracking, www, fragments, amp and trailing slashes", () => {
    expect(canonicalUrl("http://www.Example.com/a/b/?utm_source=x&id=2#top")).toBe("https://example.com/a/b?id=2");
    expect(canonicalUrl("https://example.com/a/b/amp")).toBe("https://example.com/a/b");
    expect(canonicalUrl("javascript:alert(1)")).toBeNull();
  });
  it("normalizes headline punctuation and a trailing publisher name", () => {
    expect(normalizeTitle("Solana’s ETF Gets Approved! - CoinDesk", "CoinDesk")).toBe("solanas etf gets approved");
    expect(normalizeTitle("THE BLOCK: Solana ETF gets approved")).toBe("solana etf gets approved");
    expect(normalizeTitle("Bitcoin: what next?")).toBe("bitcoin what next?".replace("?", "").trim());
  });
  it("same URL, same headline, and syndicated near-duplicates collapse into one story; unrelated stories stay apart", () => {
    const c = dedupeNews([
      it0("Solana ETF approved by SEC in landmark decision", "Outlet A", "https://a.com/sol-etf?utm_source=tw", "2026-12-08T10:00:00Z", ["sol"]),
      it0("Solana ETF approved by SEC in landmark decision", "Outlet B", "https://b.com/news/123", "2026-12-08T09:30:00Z"),
      it0("SEC approves Solana ETF in landmark decision", "Outlet C", "https://c.com/x", "2026-12-08T11:00:00Z", ["sol", "jup"]),
      it0("Solana ETF approved by SEC in landmark decision", "Outlet A", "https://www.a.com/sol-etf/", "2026-12-08T10:05:00Z"),
      it0("Jupiter launches new perps market", "Outlet D", "https://d.com/jup", "2026-12-08T12:00:00Z"),
    ]);
    expect(c).toHaveLength(2);
    const sol = c.find((x) => /solana/i.test(x.lead.title))!;
    expect(sol.size).toBe(4);
    expect(sol.lead.publisher).toBe("Outlet B"); // earliest posted leads
    expect(sol.alsoReportedBy.map((x) => x.publisher).sort()).toEqual(["Outlet A", "Outlet C"]);
    expect(sol.assetIds.sort()).toEqual(["jup", "sol"]);
  });
  it("the same headline far apart in time is not merged", () => {
    const c = dedupeNews([it0("Bitcoin rises above $100k", "A", "https://a.com/1", "2026-01-01T00:00:00Z"), it0("Bitcoin rises above $100k", "B", "https://b.com/2", "2026-12-01T00:00:00Z")]);
    expect(c).toHaveLength(2);
  });
});
