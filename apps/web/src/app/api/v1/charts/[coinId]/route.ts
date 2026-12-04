import type { NextRequest } from "next/server";
import { ctx } from "@/server/context";
import { badRequest, fail, ok } from "@/server/respond";

export const dynamic = "force-dynamic";
const DAYS = [1, 7, 14, 30, 90, 180, 365] as const;

export async function GET(req: NextRequest, { params }: { params: Promise<{ coinId: string }> }) {
  const { coinId } = await params;
  if (!/^[a-z0-9-]{1,80}$/.test(coinId)) return badRequest("invalid coin id");
  const d = Number(req.nextUrl.searchParams.get("days") ?? 1);
  const days = (DAYS as readonly number[]).includes(d) ? (d as (typeof DAYS)[number]) : 1;
  try {
    const c = ctx().cg;
    const [ohlc, chart] = await Promise.all([c.coinOhlc(coinId, days), c.coinMarketChart(coinId, days)]);
    const vols = chart.data.total_volumes;
    // CoinGecko OHLC has no volume; attach the 24h rolling volume sample nearest at/before each candle (documented as 24h rolling, not per-candle).
    const candles = ohlc.data.map(([t, o, h, l, cl]) => ({ time: Math.floor(t / 1000), open: o, high: h, low: l, close: cl }));
    const volume24hSeries = vols.map(([t, v]) => ({ time: Math.floor(t / 1000), value: v }));
    const granularity = days <= 2 ? "30m" : days <= 30 ? "4h" : "4d";
    return ok({ coinId, days, granularity, candles, volume24hSeries, prices: chart.data.prices.map(([t, p]) => ({ time: Math.floor(t / 1000), value: p })) }, {
      source: "coingecko:/coins/{id}/ohlc + /coins/{id}/market_chart",
      fetchedAt: Math.min(ohlc.fetchedAt, chart.fetchedAt),
      cacheStatus: `${ohlc.cacheStatus}/${chart.cacheStatus}`,
      plan: ohlc.plan,
      freshnessPolicy: "OHLC cached 5 min; candle granularity set by CoinGecko (1–2d: 30m, 3–30d: 4h, 31d+: 4d)",
      notes: ["CoinGecko OHLC does not include per-candle volume. Volume shown is CoinGecko's rolling 24h volume series."],
    }, { sMaxAge: 120 });
  } catch (e) {
    return fail(e);
  }
}
