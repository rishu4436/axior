import { researchFeeds, researchPool } from "@/server/pool-research";
import type { NextRequest } from "next/server";
import { tradable } from "@/lib/assets";
import { benchmark, flowForMint } from "@/lib/market-flow";
import { ctx } from "@/server/context";
import { badRequest, fail, fromCg, ok } from "@/server/respond";

export const dynamic = "force-dynamic";
export async function GET(req: NextRequest) {
  const asset = tradable(req.nextUrl.searchParams.get("asset") ?? "");
  if (!asset?.coingeckoId) return badRequest("Choose a supported market");
  const c = ctx();
  const { cg } = c;
  try {
    if (req.nextUrl.searchParams.get("view") === "compare") {
      const benchmarks = ["bitcoin", "solana", "ethereum"].filter((id) => id !== asset.coingeckoId).slice(0, 2);
      const [own, ...peers] = await Promise.all([asset.coingeckoId, ...benchmarks].map((id) => cg.coinMarketChart(id, 7)));
      if (!own) return badRequest("No asset history");
      const now = Date.now();
      return ok(
        peers.map((p, i) => ({ id: benchmarks[i], ...benchmark(own.data.prices, p.data.prices, now) })),
        {
          source: "CoinGecko market chart",
          fetchedAt: Math.min(own.fetchedAt, ...peers.map((x) => x.fetchedAt)),
          cacheStatus: [own, ...peers].map((x) => x.cacheStatus).join("/"),
          plan: own.plan,
        },
        { sMaxAge: 300 },
      );
    }
    const { cgi, cg: pools } = researchFeeds(c);
    if (c.flags.coingeckoPlan === "keyless") {
      const pool = await researchPool(pools, cgi, asset.mint, "top");
      if (!pool) return badRequest("No matching base-token pool for this market");
      const r = await cgi.poolTrades("solana", pool.address, { priority: "P1" });
      return ok(
        { ...flowForMint(r.data, asset.mint), pool: pool.name, dex: pool.dex },
        { source: "GeckoTerminal", fetchedAt: r.fetchedAt, plan: r.plan, cacheStatus: r.cacheStatus },
      );
    }
    const trades = await cgi.tokenTrades("solana", asset.mint, undefined, { priority: "P1" });
    return fromCg(trades, (raw) => flowForMint(raw, asset.mint), "Recent token swaps · 30s cache");
  } catch (e) {
    return fail(e);
  }
}
