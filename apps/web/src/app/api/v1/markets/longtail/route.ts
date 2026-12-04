import type { NextRequest } from "next/server";
import { assessPool } from "@axior/coingecko";
import { ctx } from "@/server/context";
import { fail, fromCg } from "@/server/respond";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const source = req.nextUrl.searchParams.get("source") === "new" ? "new" : "trending";
  const c = ctx();
  const notes: string[] = [];
  if (c.cg.client.isRestricted("/onchain/pools/megafilter") || c.flags.coingeckoPlan === "keyless") {
    notes.push("Pool Megafilter requires a CoinGecko API key (keyless returns 401). Showing GeckoTerminal trending/new pools with AXIOR market-quality flags instead.");
  }
  try {
    const env = source === "new" ? await c.cg.onchainNewPools("solana") : await c.cg.onchainTrendingPools("solana");
    const tokens = new Map<string, { symbol: string; name: string }>();
    for (const inc of (env.data.included ?? []) as { id: string; type: string; attributes: { symbol: string; name: string } }[]) {
      if (inc.type === "token") tokens.set(inc.id.replace(/^solana_/, ""), { symbol: inc.attributes.symbol, name: inc.attributes.name });
    }
    return fromCg(env, (d) => d.data.map((p) => {
      const a = assessPool(p);
      return { ...a, baseSymbol: tokens.get(a.baseTokenAddress)?.symbol ?? null, quoteSymbol: tokens.get(a.quoteTokenAddress)?.symbol ?? null };
    }), "GeckoTerminal pools refresh ~60s", notes);
  } catch (e) {
    return fail(e);
  }
}
