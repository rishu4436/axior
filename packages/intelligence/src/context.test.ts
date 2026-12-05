import { describe, expect, it } from "vitest";
import { fixture } from "./fixtures";
import { baselineFromChart, coingeckoInsights, evaluateRadar, fearGreed, gainersLosers, newsFeed, onchainCategories, RADAR_RULES, sectorRotation, trendingAssets, type RadarInputs } from "./analytics";
import type { SourceRef } from "./envelope";

const S: SourceRef = { provider: "coingecko", endpoint: "/test", fetchedAt: "2026-12-05T08:37:00.000Z" };
const d = (n: string) => (fixture(n) as { data: any }).data;

describe("narratives and context", () => {
  it("news keeps publisher attribution and links", () => {
    const f = newsFeed("sol", d("news-solana"), S);
    expect(f.table!.rows.length).toBeGreaterThan(0);
    expect(f.table!.rows[0]![3]).toMatch(/^https?:\/\//);
    expect(f.caveats[0]).toMatch(/third-party/);
  });
  it("insights are attributed to CoinGecko", () => {
    const f = coingeckoInsights("sol", d("insights-solana"), S);
    expect((f.value as any).attribution).toBe("CoinGecko");
    expect(f.table!.columns[1]).toMatch(/by CoinGecko/);
  });
  it("fear & greed history with comparisons", () => {
    const f = fearGreed(d("fear-greed-90"), S);
    const v = f.value as any;
    expect(v.latest).toBeGreaterThanOrEqual(0); expect(v.latest).toBeLessThanOrEqual(100);
    expect(f.series![0]!.points.length).toBe(v.points);
  });
  it("sector rotation ranks ≥ $1B categories relative to the median", () => {
    const f = sectorRotation(d("categories"), S);
    const v = f.value as any;
    expect(v.leaders[0].change24hPct).toBeGreaterThanOrEqual(v.laggards[0].change24hPct);
  });
  it("trending marks AXIOR-tradable coins", () => {
    const f = trendingAssets(d("trending"), S, new Set(["solana"]));
    expect((f.value as any).coins.length).toBeGreaterThan(0);
  });
  it("on-chain categories omit FDV sums", () => {
    const f = onchainCategories(d("onchain-categories"), S);
    expect(f.table!.columns).not.toContain("FDV");
  });
  it("movers apply a volume floor", () => {
    const f = gainersLosers(d("gainers-losers"), S, 1_000_000);
    expect((f.value as any).gainers.every((g: any) => g.volume24hUsd >= 1_000_000)).toBe(true);
  });
});

const base = (): RadarInputs => ({ at: "2026-12-05T09:00:00.000Z", markets: [], baselines: {}, holders: {}, pools: {}, liquidity: {}, oi: {}, fundingVenues: {}, hlFunding: {}, rwa: {}, borrow: {}, sources: {}, persistent: false });
describe("market radar", () => {
  it("baseline from the captured SOL market chart", () => {
    const chart = d("market-chart-solana-90");
    const last = chart.prices[chart.prices.length - 1][0];
    const b = baselineFromChart(chart, last);
    expect(b.medianDailyVolumeUsd).toBeGreaterThan(0);
    expect(b.dailyReturnStdPct).toBeGreaterThan(0);
  });
  it("fires on threshold crossings and never claims manipulation", () => {
    const inp = base();
    inp.markets = [{ assetId: "bonk", symbol: "BONK", category: "crypto", priceUsd: 1, change24hPct: -18, volume24hUsd: 3e8 }, { assetId: "usdc", symbol: "USDC", category: "stablecoin", priceUsd: 0.9952, change24hPct: 0, volume24hUsd: 1 }];
    inp.baselines = { bonk: { medianDailyVolumeUsd: 1e8, dailyReturnStdPct: 4, days: 30 } };
    inp.oi = { sol: { change24hPct: -17.3, openInterestUsd: 3e9 } };
    inp.fundingVenues = { sol: [{ venue: "A", rate: 0.0001, oiUsd: 60 }, { venue: "B", rate: -0.0002, oiUsd: 40 }] };
    inp.hlFunding = { sol: { apr24h: 30, apr7d: 5 } };
    const r = evaluateRadar(inp);
    const kinds = r.alerts.map((a) => a.kind).sort();
    expect(kinds).toEqual(["radar.abnormal_volume", "radar.funding_divergence", "radar.funding_shift", "radar.oi_change", "radar.price_move", "radar.stablecoin_deviation"]);
    for (const a of r.alerts) expect(a.caveats[0]).toMatch(/not evidence of manipulation or insider activity, and not a trading opportunity/);
    expect(r.coverage.find((c) => c.rule === "liquidity_drop")!.note).toMatch(/persistent storage/);
  });
  it("respects config (disable + threshold) and is deterministic", () => {
    const inp = base();
    inp.oi = { sol: { change24hPct: -17.3, openInterestUsd: 3e9 } };
    expect(evaluateRadar(inp, { oi_change: { enabled: false } }).alerts).toHaveLength(0);
    expect(evaluateRadar(inp, { oi_change: { threshold: 20 } }).alerts).toHaveLength(0);
    expect(evaluateRadar(inp).alerts[0]!.id).toBe(evaluateRadar(inp).alerts[0]!.id);
    expect(RADAR_RULES).toHaveLength(11);
  });
});

describe("radar per-subject sources", () => {
  it("cites the subject's own request, not the last asset fetched", async () => {
    const { evaluateRadar } = await import("./analytics/radar");
    const at = "2026-12-05T00:00:00.000Z";
    const r = evaluateRadar({
      at, markets: [], baselines: {}, pools: {}, liquidity: {}, oi: {}, fundingVenues: {}, hlFunding: {}, rwa: {}, borrow: {}, persistent: false,
      holders: { bonk: { change7dPct: 12 }, nvdax: { change7dPct: 1 } },
      sources: { holder_change: [{ provider: "geckoterminal", endpoint: "/nvdax", fetchedAt: at }] },
      subjectSources: { bonk: { holder_change: [{ provider: "geckoterminal", endpoint: "/bonk", fetchedAt: at }] } },
    });
    const a = r.alerts.find((x) => x.subject === "bonk")!;
    expect(a.sources[0]!.endpoint).toBe("/bonk");
  });
});
