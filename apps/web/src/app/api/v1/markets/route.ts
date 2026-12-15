import type { NextRequest } from "next/server";
import { byCoingeckoId } from "@axior/asset-registry";
import { ctx } from "@/server/context";
import { fail, fromCg } from "@/server/respond";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const view = req.nextUrl.searchParams.get("view") ?? "crypto";
  const page = Math.max(1, Math.min(10, Number(req.nextUrl.searchParams.get("page") ?? 1) || 1));
  const ids = req.nextUrl.searchParams.get("ids") ?? undefined;
  if (ids && !/^[a-z0-9-]+(,[a-z0-9-]+){0,99}$/.test(ids)) return fail(new Error("invalid ids"), 400);
  try {
    const env = await ctx().cg.coinsMarkets({ page, per_page: 100, sparkline: true, price_change_percentage: "1h,24h,7d", ids, category: view === "solana" ? "solana-ecosystem" : undefined });
    return fromCg(env, (rows) =>
      rows.map((r) => {
        const reg = byCoingeckoId(r.id);
        return {
          id: r.id, symbol: r.symbol.toUpperCase(), name: r.name, image: r.image, price: r.current_price, marketCap: r.market_cap, rank: r.market_cap_rank,
          fdv: r.fully_diluted_valuation ?? null, ath: r.ath ?? null, athChange: r.ath_change_percentage ?? null,
          volume24h: r.total_volume, high24h: r.high_24h, low24h: r.low_24h, change1h: r.price_change_percentage_1h_in_currency ?? null,
          change24h: r.price_change_percentage_24h, change7d: r.price_change_percentage_7d_in_currency ?? null, sparkline: r.sparkline_in_7d?.price ?? null,
          lastUpdated: r.last_updated, solana: reg && reg.verification === "VERIFIED" ? { assetId: reg.id, mint: reg.mint } : null,
        };
      }), "CoinGecko cache ~60s; AXIOR cache 60s; stale served on outage (flagged)");
  } catch (e) {
    return fail(e);
  }
}
