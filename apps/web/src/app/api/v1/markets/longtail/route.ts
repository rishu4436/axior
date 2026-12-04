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
    const keyed = c.flags.coingeckoPlan !== "keyless";
    const env = source === "new" ? await c.cg.onchainNewPools("solana", 1, keyed) : await c.cg.onchainTrendingPools("solana", 1, keyed);
    const tokens = new Map<string, { symbol: string; name: string }>();
    for (const inc of (env.data.included ?? []) as { id: string; type: string; attributes: { symbol: string; name: string } }[]) {
      if (inc.type === "token") tokens.set(inc.id.replace(/^solana_/, ""), { symbol: inc.attributes.symbol, name: inc.attributes.name });
    }
    return fromCg(env, (d) => d.data.map((p) => {
      const a = assessPool(p);
      // Keyless responses omit `included`; fall back to the pool name ("BASE / QUOTE"), which is a display label only.
      const [nb, nq] = a.name.split(" / ").map((x) => x.trim().split(" ")[0] ?? null);
      return { ...a, baseSymbol: tokens.get(a.baseTokenAddress)?.symbol ?? nb ?? null, quoteSymbol: tokens.get(a.quoteTokenAddress)?.symbol ?? nq ?? null };
    }), "GeckoTerminal pools refresh ~60s", notes);
  } catch (e) {
    return fail(e);
  }
}
