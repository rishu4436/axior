import { tradable } from "@/lib/assets";
import type { NextRequest } from "next/server";
import { byMint } from "@axior/asset-registry";
import { assessPool } from "@axior/coingecko";
import { ctx } from "@/server/context";
import { badRequest, fail, fromCg, ok } from "@/server/respond";

export const dynamic = "force-dynamic";

/** Read-only pool search (CoinGecko onchain). A pool opens a trade only when its base token is a verified AXIOR asset. */
export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (q.length < 2 || q.length > 64) return badRequest("query must be 2–64 characters");
  const c = ctx();
  if (c.flags.coingeckoPlan === "keyless") {
    return ok([], { source: "coingecko:/onchain/search/pools", fetchedAt: Date.now(), cacheStatus: "MISS", plan: "keyless", freshnessPolicy: "n/a", notes: ["Pool search needs a CoinGecko paid key (keyless returns 401). Token search still works."] });
  }
  try {
    const env = await c.cg.onchainSearchPools(q, "solana");
    const tokens = new Map<string, string>();
    const dexes = new Map<string, string>();
    for (const inc of (env.data.included ?? []) as { id: string; type: string; attributes: { symbol?: string; name?: string } }[]) {
      if (inc.type === "token" && inc.attributes.symbol) tokens.set(inc.id.replace(/^solana_/, ""), inc.attributes.symbol);
      if (inc.type === "dex" && inc.attributes.name) dexes.set(inc.id, inc.attributes.name);
    }
    return fromCg(env, (d) => d.data.slice(0, 12).map((p) => {
      const a = assessPool(p);
      const reg = byMint(a.baseTokenAddress);
      return {
        poolAddress: a.poolAddress, name: a.name, dex: dexes.get(a.dex) ?? a.dex,
        baseMint: a.baseTokenAddress, baseSymbol: tokens.get(a.baseTokenAddress) ?? null, quoteSymbol: tokens.get(a.quoteTokenAddress) ?? null,
        liquidityUsd: a.liquidityUsd, volume24hUsd: a.volume24hUsd, flags: a.flags,
        tradable: reg && tradable(reg.id) ? { assetId: reg.id } : null,
      };
    }), "CoinGecko onchain pool search cached 10 min", ["Liquidity and volume are CoinGecko onchain figures; flags are AXIOR heuristics, not a safety rating."]);
  } catch (e) {
    return fail(e);
  }
}
