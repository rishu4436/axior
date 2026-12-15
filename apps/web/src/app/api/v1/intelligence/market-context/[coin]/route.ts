import { ctx } from "@/server/context";
import { publisherFallback } from "@/server/intel/publisher-feed";
import { badRequest, ok } from "@/server/respond";
import { sourcedNews, type MarketContext } from "@/lib/market-context";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ coin: string }> }) {
  const { coin } = await params;
  if (!/^[a-z0-9-]{1,80}$/.test(coin)) return badRequest("Invalid CoinGecko ID");
  const { cg, cgi } = ctx();
  const ids = coin === "bitcoin" ? ["bitcoin", "ethereum"] : [coin, "bitcoin"];
  const [articles, quotes] = await Promise.allSettled([
    cg.client.config.plan === "keyless" ? null : cgi.news({ coin_id: coin, per_page: 15 }, { priority: "P1" }),
    cg.coinsMarkets({ ids: ids.join(","), per_page: 2, price_change_percentage: "24h" }),
  ]);
  const now = Date.now();
  const stories = articles.status === "fulfilled" && articles.value?.cacheStatus !== "STALE" ? articles.value : null;
  const news = stories ? sourcedNews(stories.data, coin, now) : null;
  const fallback = news?.length ? null : await publisherFallback(coin).catch(() => null);
  const rows = quotes.status === "fulfilled" && quotes.value.cacheStatus !== "STALE" ? quotes.value.data : [];
  const data: MarketContext = {
    news: fallback ?? news,
    via: fallback ? "CoinDesk RSS" : "CoinGecko",
    newsAt: fallback ? Date.now() : (stories?.fetchedAt ?? null),
    market: rows
      .filter((r) => ids.includes(r.id))
      .map((r) => ({
        id: r.id,
        change: r.price_change_percentage_24h,
        price: r.current_price,
        cap: r.market_cap,
        volume: r.total_volume,
        at: r.last_updated,
      })),
  };
  return ok(data, { source: "CoinGecko /news + /coins/markets", fetchedAt: now }, { sMaxAge: 120 });
}
