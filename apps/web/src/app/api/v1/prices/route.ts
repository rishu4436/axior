import type { NextRequest } from "next/server";
import { ctx } from "@/server/context";
import { badRequest, fail, fromCg } from "@/server/respond";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ids = req.nextUrl.searchParams.get("ids") ?? "";
  if (!/^[a-z0-9-]+(,[a-z0-9-]+){0,49}$/.test(ids)) return badRequest("ids must be 1–50 CoinGecko ids");
  try {
    const env = await ctx().cg.simplePrice(ids.split(",").sort());
    return fromCg(env, (d) => Object.fromEntries(Object.entries(d).map(([id, v]) => [id, { usd: v.usd ?? null, change24h: v.usd_24h_change ?? null, lastUpdatedAt: v.last_updated_at ? v.last_updated_at * 1000 : null }])), "CoinGecko simple/price cached 30s");
  } catch (e) {
    return fail(e);
  }
}
