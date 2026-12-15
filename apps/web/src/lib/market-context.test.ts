import { describe, expect, it } from "vitest";
import { calendar, sourcedNews, publisher } from "./market-context";
import { deskStories } from "../server/intel/publisher-feed";
import { interpret, type MarketRead } from "../components/babygecko/market-read";

const now = Date.parse("2026-12-15T12:00:00Z");
describe("BabyGecko market evidence", () => {
  it("requires exact tags, recent dates and reviewed HTTPS destinations", () => {
    const a = {
      title: "Article",
      url: "https://www.coindesk.com/markets/one",
      posted_at: "2026-12-14T00:00:00Z",
      related_coin_ids: ["solana"],
    };
    for (const url of [
      "javascript:alert(1)",
      "https://coindesk.com.fake.net/story",
      "http://coindesk.com/story",
      "https://user@coindesk.com/a",
      "https://coindesk.com:123/x",
    ])
      expect(publisher(url)).toBeNull();
    expect(
      sourcedNews(
        [
          a,
          { ...a, url: a.url + "?copy" },
          { ...a, title: "Wrong", url: a.url + "2", related_coin_ids: ["wrapped-solana"] },
          { ...a, title: "Future", url: a.url + "3", posted_at: "2027-01-01" },
          { ...a, title: "Old", url: a.url + "4", posted_at: "2025-01-01" },
        ],
        "solana",
        now,
      ),
    ).toEqual([{ title: a.title, url: a.url, source: "CoinDesk", time: Date.parse(a.posted_at) }]);
  });
  it("matches only an explicit publisher category on the fallback feed", () => {
    const feed =
      '<rss version="2.0"><item><title><![CDATA[Solana and bitcoin]]></title><link>https://www.coindesk.com/a</link><pubDate>2026-12-15T10:00:00Z</pubDate><category domain="news"><![CDATA[Solana News]]></category></item></rss>';
    expect(deskStories(feed, "solana", now)).toHaveLength(1);
    expect(deskStories(feed, "bitcoin", now)).toHaveLength(0);
    expect(deskStories(feed, "unknown", now)).toBeNull();
  });
  it("keeps macro dates separate, skips the October strategy session and retires past dates", () => {
    expect(calendar("solana", now).project).toHaveLength(1);
    expect(calendar("other", now).project).toEqual([]);
    const late = calendar("solana", Date.parse("2027-09-23T12:00Z"));
    expect(late.macro[0]).toEqual("2027-11-17");
    expect(late.project).toEqual([]);
    expect(calendar(null, Date.parse("2029-01-01")).reports).toEqual([]);
  });
  it("no forecast on stale history, a peg or a gapped market", () => {
    const read: MarketRead = { interval: "4h", source: "CoinGecko", levels: null };
    expect(interpret({ ...read, stable: true }, now).title).toBe("Watch the peg");
    expect(interpret({ ...read, problem: "Gaps" }, now).levels).toBeUndefined();
    const levels = { close: 100, to: "2026-12-15T00:00Z", supports: [], resistances: [] } as unknown as MarketRead["levels"];
    expect(interpret({ ...read, levels }, now).levels).toBeUndefined();
    expect(interpret({ ...read, levels, interval: "1D" }, now).levels).toBe(levels);
  });
});
