import { describe, expect, it } from "vitest";
import { issuerItems, projectItems, supplyWindow } from "../server/intel/catalyst-feed";
import { verifiedDates } from "./catalysts";
import { unusualMove, nearMove } from "./move-evidence";

const now = Date.parse("2026-12-15T16:00:00Z");

describe("primary calendars", () => {
  it("retains date precision and removes expired projections", () => {
    expect(verifiedDates("pyth-network", now)[0]?.date).toBe("2027-05");
    expect(verifiedDates("arbitrum", now).map((x) => x.date)).toEqual(["2026-12-16", "2027-01-16"]);
    expect(verifiedDates("arbitrum", Date.parse("2027-04-01"))).toEqual([]);
    expect(verifiedDates("pyth", now)).toEqual([]);
  });
  it("uses the issuer's US date and never extrapolates the last earnings release", () => {
    expect(verifiedDates("micron-technology-xstock", Date.parse("2026-12-18T01:00Z"))[0]?.date).toBe("2026-12-17");
    expect(verifiedDates("micron-technology-xstock", Date.parse("2026-12-18T06:00Z"))).toEqual([]);
    expect(verifiedDates("tesla-xstock", now)).toEqual([]);
  });
  it("requires consecutive unique monthly supply observations across year end", () => {
    const rows = [
      { year: 2026, month: 12, circulatingSupplyValue: 9 },
      { year: 2027, month: 1, circulatingSupplyValue: 16 },
    ];
    expect(supplyWindow(rows, now)).toEqual({ month: "2027-01", delta: 7, amount: 16 });
    expect(supplyWindow(rows.slice(1), now)).toBeUndefined();
    expect(supplyWindow([...rows, rows[0]], now)).toBeUndefined();
  });
  it("matches the exact issuer domain and repository and drops drafts", () => {
    const origin = "https://investor.example";
    const item = (host: string) =>
      "<item><title>News</title><link>" + host + "/release</link><pubDate>Mon, 14 Dec 2026 14:00:00 GMT</pubDate></item>";
    expect(
      issuerItems(
        "<rss>" + item(origin) + item(origin + ".example") + item(origin + "@example.com") + "</rss>",
        "Test",
        origin,
      ),
    ).toHaveLength(1);
    const atom =
      '<feed><entry><title>Update</title><updated>2026-12-14T18:17:32Z</updated><link href="https://investor.example/notice"/></entry></feed>';
    expect(issuerItems(atom, "Test", origin)[0]).toMatchObject({ dateOnly: true, source: "Test newsroom · updated" });
    const r = {
      draft: false,
      prerelease: false,
      tag_name: "testnet-v3",
      published_at: "2026-12-14T14:00:00Z",
      html_url: "https://github.com/owner/repo/releases/tag/testnet-v3",
    };
    const items = projectItems(
      [r, { ...r, draft: true }, { ...r, prerelease: true }, { ...r, html_url: r.html_url.replace("repo", "repo-other") }],
      "owner/repo",
    );
    expect(items.map((x) => x.title)).toEqual(["Test network release · testnet-v3"]);
  });
});

describe("move attribution", () => {
  const bars = Array.from({ length: 22 }, (_, i) => ({
    time: now / 1000 - (22 - i) * 900,
    open: 100,
    high: 104,
    low: 99,
    close: i === 21 ? 103 : 100,
    volume: i === 21 ? 240 : 100,
  }));
  it("uses the prior 20 bars and excludes still-forming candles, missing buckets and stale observations", () => {
    expect(unusualMove(bars, 900, now)).toMatchObject({ priceSpike: true, volumeSpike: true, volumeRatio: 2.4, average: 0 });
    expect(unusualMove(bars, 900, now - 1)).toBeNull();
    expect(unusualMove(bars, 900, now + 900000)).toBeNull();
    expect(unusualMove([...bars.slice(0, 8), ...bars.slice(9)], 900, now)).toBeNull();
    expect(
      unusualMove(
        bars.map((b) => ({ ...b, volume: null })),
        900,
        now,
      )?.volumeRatio,
    ).toBeNull();
  });
  it("labels before/during, deduplicates and omits reports published later", () => {
    const move = unusualMove(bars, 900, now)!;
    const items = [-1, -1, 5000, -2000000, 900000].map((t) => ({
      title: "update",
      url: "https://issuer.example/" + t,
      source: "Issuer",
      time: move.start + t,
    }));
    expect(nearMove(move, items).map((x) => x.timing)).toEqual(["Before the candle", "During the candle"]);
    expect(
      nearMove(
        move,
        items.map((x) => ({ ...x, dateOnly: true })),
      ),
    ).toEqual([]);
    expect(nearMove({ ...move, volumeSpike: false, priceSpike: false }, items)).toEqual([]);
  });
});
