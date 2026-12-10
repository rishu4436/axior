import type { NextRequest } from "next/server";
import { byMint } from "@axior/asset-registry";
import { jupiterSearch } from "@/server/discovery";
import { badRequest, ok } from "@/server/respond";

export const dynamic = "force-dynamic";

/** Solana token discovery via Jupiter Tokens V2 (metadata/routing, not a safety verdict). Registry mints are flagged; nothing becomes tradable here. */
export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (q.length < 2 || q.length > 64) return badRequest("query must be 2–64 characters");
  const r = await jupiterSearch(q);
  const rows = r.rows.slice(0, 12).map((t) => { const reg = byMint(t.mint); return { ...t, registryId: reg?.verification === "VERIFIED" ? reg.id : null }; });
  return ok(rows, { source: "jupiter:/tokens/v2/search", fetchedAt: r.fetchedAt, cacheStatus: "MEMORY_5M", plan: "keyless", freshnessPolicy: "Jupiter Tokens V2 search, cached 5 min per query", notes: [r.error ?? "Jupiter metadata is routing evidence, not proof of safety. Research only unless the mint is in AXIOR's reviewed registry."] }, { sMaxAge: 120 });
}
