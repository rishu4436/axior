import type { NextRequest } from "next/server";
import { verifiedAssets } from "@axior/asset-registry";
import { ctx } from "@/server/context";
import { fail, fromCg } from "@/server/respond";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const t = req.nextUrl.searchParams.get("asset_type");
  const assetType = t === "stock" || t === "etf" || t === "commodity" ? t : undefined;
  try {
    const env = await ctx().cg.rwaMarkets({ asset_type: assetType, per_page: 100 });
    const reg = verifiedAssets().filter((a) => a.categories.includes("TOKENIZED_SECURITY"));
    return fromCg(env, (rows) => rows.map((r) => {
      const sol = reg.filter((a) => a.coingeckoRwaId === r.id);
      return {
        id: r.id, symbol: r.symbol.toUpperCase(), name: r.name, assetType: r.asset_type, image: r.image,
        price: r.tokenized_market_data.current_price, marketCap: r.tokenized_market_data.market_cap, volume24h: r.tokenized_market_data.total_volume,
        change24h: r.tokenized_market_data.price_change_percentage_24h, change7d: r.tokenized_market_data.price_change_percentage_7d_in_currency ?? null,
        sparkline: r.tokenized_market_data.sparkline_in_7d?.price ?? null, lastUpdated: r.tokenized_market_data.last_updated,
        solanaInstruments: sol.map((a) => ({ assetId: a.id, symbol: a.symbol, mint: a.mint, issuerId: a.issuerId, underlying: a.underlying, coingeckoId: a.coingeckoId })),
      };
    }), "CoinGecko RWA aggregate (tokenized market, not the underlying listing)", ["tokenized_market_data aggregates on-chain tokenized markets across issuers and chains; it is not the underlying exchange price."]);
  } catch (e) {
    return fail(e);
  }
}
