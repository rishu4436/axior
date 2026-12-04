import type { NextRequest } from "next/server";
import { dailyClosesFromMarketChart, missingDays } from "@axior/strategy";
import { ctx } from "@/server/context";
import { TRADABLE } from "@/lib/assets";
import { badRequest, fail, ok } from "@/server/respond";

export const dynamic = "force-dynamic";
const DAYS = [90, 180, 365] as const;

/** Daily closes for backtesting, from CoinGecko market_chart. Only verified-registry assets; at most 4 per request. */
export async function GET(req: NextRequest) {
  const ids = (req.nextUrl.searchParams.get("ids") ?? "").split(",").filter(Boolean);
  const allowed = new Set(TRADABLE.map((a) => a.coingeckoId).filter(Boolean));
  if (!ids.length || ids.length > 4 || ids.some((i) => !allowed.has(i))) return badRequest("ids must be 1–4 CoinGecko ids of verified tradable assets");
  const d = Number(req.nextUrl.searchParams.get("days") ?? 365);
  const days = (DAYS as readonly number[]).includes(d) ? (d as (typeof DAYS)[number]) : 365;
  try {
    const c = ctx().cg;
    const charts = await Promise.all(ids.map((id) => c.coinMarketChart(id, days)));
    const now = Date.now();
    const series = Object.fromEntries(ids.map((id, k) => {
      const bars = dailyClosesFromMarketChart(charts[k]!.data.prices, now);
      return [id, { bars, missingDays: missingDays(bars).length }];
    }));
    return ok({ days, series }, {
      source: "coingecko:/coins/{id}/market_chart",
      fetchedAt: Math.min(...charts.map((x) => x.fetchedAt)),
      cacheStatus: charts.map((x) => x.cacheStatus).join("/"),
      plan: charts[0]!.plan,
      freshnessPolicy: "Daily closes = CoinGecko's 00:00 UTC daily price, assigned to the previous day; the unfinished current day is dropped. Missing days are counted, never interpolated.",
      notes: ["No historical funding-rate series is available from CoinGecko (derivatives endpoints are current snapshots), so funding strategies cannot be backtested."],
    }, { sMaxAge: 600 });
  } catch (e) {
    return fail(e);
  }
}
