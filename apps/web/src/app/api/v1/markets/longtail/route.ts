import type { NextRequest } from "next/server";
import { assessPool, CoinGeckoError } from "@axior/coingecko";
import { ctx } from "@/server/context";
import { researchFeeds } from "@/server/pool-research";
import { fail, ok } from "@/server/respond";

export const dynamic = "force-dynamic";

function sourceOf(raw: string | null): "megafilter" | "trending" | "new" {
  if (raw === "megafilter" || raw === "trending" || raw === "new") return raw;
  return "trending";
}

export async function GET(req: NextRequest) {
  const source = sourceOf(req.nextUrl.searchParams.get("source"));
  const c = ctx();
  const notes: string[] = [];
  const keyed = c.flags.coingeckoPlan !== "keyless";
  if (source === "megafilter" && c.flags.coingeckoPlan !== "pro") {
    return fail(new CoinGeckoError("Megafilter is not available on the current plan. Choose Trending or New pools.", 401, "PLAN_RESTRICTED", "/onchain/pools/megafilter"));
  }
  if (source === "megafilter") {
    notes.push("CoinGecko ranks pools by six-hour trends. Solana pools lack a honeypot exclusion filter.");
  }
  try {
    const { cg } = researchFeeds(c);
    const env =
      source === "megafilter"
        ? await c.cg.onchainMegafilter({ networks: "solana", include: "base_token,quote_token,dex", sort: "h6_trending", page: 1 })
        : source === "new"
          ? await cg.onchainNewPools("solana", 1, keyed)
          : await cg.onchainTrendingPools("solana", 1, keyed);
    const tokens = new Map<string, { symbol: string; name: string }>();
    for (const inc of (env.data.included ?? []) as { id: string; type: string; attributes: { symbol: string; name: string } }[]) {
      if (inc.type === "token") tokens.set(inc.id.replace(/^solana_/, ""), { symbol: inc.attributes.symbol, name: inc.attributes.name });
    }
    const label =
      source === "megafilter"
        ? "CoinGecko Megafilter (Solana, sort=h6_trending) ~2 min"
        : "GeckoTerminal pools refresh ~60s";
    const rows = env.data.data.map((p) => {
      const a = assessPool(p);
      // When `include` is omitted (keyless), fall back to the pool name ("BASE / QUOTE") — display only.
      const [nb, nq] = a.name.split(" / ").map((x) => x.trim().split(" ")[0] ?? null);
      return { ...a, baseSymbol: tokens.get(a.baseTokenAddress)?.symbol ?? nb ?? null, quoteSymbol: tokens.get(a.quoteTokenAddress)?.symbol ?? nq ?? null };
    });
    return ok(rows, {
      source: keyed ? `coingecko:${env.endpoint}` : `GeckoTerminal · Solana ${source} pools`,
      plan: env.plan, fetchedAt: env.fetchedAt, cacheStatus: env.cacheStatus, freshnessPolicy: label, notes,
    });
  } catch (e) {
    if (!keyed && e instanceof CoinGeckoError) {
      const { status } = fail(e);
      const message = status === 429 ? "GeckoTerminal’s public feed is busy. Try again in a minute." : "GeckoTerminal pool data is temporarily unavailable.";
      return Response.json({ ok: false, error: { code: e.code, message, source: "geckoterminal" } }, { status, headers: { "cache-control": "no-store" } });
    }
    return fail(e);
  }
}
