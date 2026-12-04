import type { NextRequest } from "next/server";
import { assessPool } from "@axior/coingecko";
import { ctx } from "@/server/context";
import { fail, fromCg } from "@/server/respond";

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
  if (source === "megafilter" && !keyed) {
    notes.push("Pool Megafilter requires a CoinGecko paid key (keyless returns 401). Request trending or new pools instead.");
  }
  if (source === "megafilter") {
    notes.push("Honeypot / GT-score checks on Megafilter are not supported for Solana (CoinGecko docs). Quality flags below are AXIOR heuristics, not a safety rating.");
  }
  try {
    const env =
      source === "megafilter"
        ? await c.cg.onchainMegafilter({ networks: "solana", include: "base_token,quote_token,dex", sort: "h6_trending", page: 1 })
        : source === "new"
          ? await c.cg.onchainNewPools("solana", 1, keyed)
          : await c.cg.onchainTrendingPools("solana", 1, keyed);
    const tokens = new Map<string, { symbol: string; name: string }>();
    for (const inc of (env.data.included ?? []) as { id: string; type: string; attributes: { symbol: string; name: string } }[]) {
      if (inc.type === "token") tokens.set(inc.id.replace(/^solana_/, ""), { symbol: inc.attributes.symbol, name: inc.attributes.name });
    }
    const label =
      source === "megafilter"
        ? "CoinGecko Megafilter (Solana, sort=h6_trending) ~2 min"
        : "GeckoTerminal pools refresh ~60s";
    return fromCg(env, (d) => d.data.map((p) => {
      const a = assessPool(p);
      // When `include` is omitted (keyless), fall back to the pool name ("BASE / QUOTE") — display only.
      const [nb, nq] = a.name.split(" / ").map((x) => x.trim().split(" ")[0] ?? null);
      return { ...a, baseSymbol: tokens.get(a.baseTokenAddress)?.symbol ?? nb ?? null, quoteSymbol: tokens.get(a.quoteTokenAddress)?.symbol ?? nq ?? null };
    }), label, notes);
  } catch (e) {
    return fail(e);
  }
}
