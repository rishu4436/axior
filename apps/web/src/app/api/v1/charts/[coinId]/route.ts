import type { NextRequest } from "next/server";
import { ctx } from "@/server/context";
import { badRequest, fail, ok } from "@/server/respond";
import { availabilityFromError, validClosedCandles } from "@axior/intelligence";

export const dynamic = "force-dynamic";
const DAYS = [1, 7, 14, 30, 90, 180, 365] as const;

export async function GET(req: NextRequest, { params }: { params: Promise<{ coinId: string }> }) {
  const { coinId } = await params;
  if (!/^[a-z0-9-]{1,80}$/.test(coinId)) return badRequest("invalid coin id");
  const interval = req.nextUrl.searchParams.get("interval");
  if (interval != null && interval !== "1h") return badRequest("interval must be 1h (other granularities come from days=)");
  if (interval === "1h") return hourly(coinId);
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

/**
 * 1h candles over the last 7 days from CoinGecko `/coins/{id}/ohlc/range?interval=hourly` (paid plans only).
 * Only closed, validated candles; nothing is aggregated or interpolated. Keyless/entitlement-denied → empty candles with the reason.
 */
async function hourly(coinId: string) {
  const H = 3600, now = Date.now();
  const to = Math.floor(now / 1000 / H) * H, from = to - 7 * 86400;
  const { cgi, flags } = ctx();
  const meta = (fetchedAt: number, cacheStatus: string, plan: string, notes: string[]) => ({
    source: "coingecko:/coins/{id}/ohlc/range?interval=hourly", fetchedAt, cacheStatus, plan,
    freshnessPolicy: "Closed hourly candles only; the open hour is excluded", notes,
  });
  const empty = (reason: string) => ok({ coinId, days: 7, granularity: "1h", candles: [], volume24hSeries: [], prices: [], unavailable: reason }, meta(now, "NONE", flags.coingeckoPlan, [reason]), { sMaxAge: 60 });
  if (flags.coingeckoPlan === "keyless") return empty("1h candles need CoinGecko hourly OHLC, which this deployment's CoinGecko plan does not include. 30m (1D) and 4h (7D/1M) candles are available.");
  try {
    const e = await cgi.coinOhlcRange(coinId, from, to, "hourly", { priority: "P1" as const });
    const chk = validClosedCandles(e.data as number[][], now, H * 1000);
    const candles = chk.rows.map(([t, o, h, l, c]) => ({ time: Math.floor(t! / 1000), open: o!, high: h!, low: l!, close: c! }));
    const notes = ["CoinGecko OHLC does not include per-candle volume.", chk.invalid ? `${chk.invalid} invalid candle(s) dropped` : "", chk.incomplete ? "Open hour excluded" : ""].filter(Boolean);
    return ok({ coinId, days: 7, granularity: "1h", candles, volume24hSeries: [], prices: [] }, meta(e.fetchedAt, e.cacheStatus, e.plan, notes), { sMaxAge: 120 });
  } catch (err) {
    const av = availabilityFromError(err);
    if (av.availability === "ASSET_UNSUPPORTED" || av.availability === "INVALID_PARAM") return fail(err);
    return empty(`1h candles unavailable (${av.availability}): ${av.reason}`);
  }
}
