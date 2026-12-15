import { tradable } from "@/lib/assets";
import type { NextRequest } from "next/server";
import { byCoingeckoId } from "@axior/asset-registry";
import { ctx } from "@/server/context";
import { badRequest, fail, fromCg } from "@/server/respond";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (q.length < 2 || q.length > 40) return badRequest("query must be 2–40 characters");
  try {
    const env = await ctx().cg.search(q);
    return fromCg(env, (d) => d.coins.slice(0, 15).map((c) => {
      const reg = byCoingeckoId(c.id);
      return { id: c.id, name: c.name, symbol: c.symbol.toUpperCase(), rank: c.market_cap_rank, thumb: c.thumb, solana: reg && tradable(reg.id) ? { assetId: reg.id, mint: reg.mint } : null };
    }), "CoinGecko search cached 10 min");
  } catch (e) {
    return fail(e);
  }
}
