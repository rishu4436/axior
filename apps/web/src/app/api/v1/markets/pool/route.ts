import type { NextRequest } from "next/server";
import { ctx } from "@/server/context";
import { validMint } from "@/server/discovery";
import { poolActivity, researchFeeds, researchPool } from "@/server/pool-research";
import { badRequest, fail, fromCg, ok } from "@/server/respond";

export const dynamic = "force-dynamic";

/** User-requested activity only. Verify the pool independently of browser-supplied labels or venues. */
export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const mint = params.get("mint") ?? "", address = params.get("pool") ?? "", feed = params.get("feed");
  if (!validMint(mint) || !validMint(address) || (feed !== "trades" && feed !== "liquidity")) return badRequest("Choose a Solana mint, pool and activity type.");
  const { cg, cgi } = researchFeeds(ctx());
  try {
    const pool = await researchPool(cg, cgi, mint, address);
    if (!pool) return badRequest("Could not verify this pool’s base mint.");
    if (feed === "liquidity" && pool.eventsUnavailable) return badRequest(pool.eventsUnavailable);
    if (feed === "liquidity") {
      const events = await cgi.liquidityEvents("solana", address, { priority: "P1" });
      return fromCg(events, (d) => poolActivity(d.data, pool, feed), "Latest page of liquidity changes, cached 5 min");
    }
    const trades = await cgi.poolTrades("solana", address, { priority: "P1" });
    return ok(poolActivity(trades.data.data, pool, feed), {
      source: `${pool.provider} · Solana pool swaps`, fetchedAt: trades.fetchedAt,
      cacheStatus: trades.cacheStatus, plan: trades.plan, freshnessPolicy: "Recent pool trades, cached 30s",
    });
  } catch (e) {
    return fail(e);
  }
}
