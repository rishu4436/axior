import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { BG_TABS, type BgTab } from "@axior/intelligence";
import { babyGecko } from "@/server/intel/babygecko";
import { badRequest, fail } from "@/server/respond";

export const dynamic = "force-dynamic";

/**
 * BabyGecko (read-only): one tab of asset intelligence with deterministic plain-English statements and detected alerts.
 * Not user-specific, so the CDN caches it for everyone: credits scale with assets × TTL, not with users.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[a-z0-9-]{1,40}$/.test(id)) return badRequest("invalid asset id");
  const tab = (req.nextUrl.searchParams.get("tab") ?? "brief") as BgTab;
  if (!(BG_TABS as readonly string[]).includes(tab)) return badRequest(`tab must be one of ${BG_TABS.join(", ")}`);
  try {
    const data = await babyGecko(id, tab);
    const retrySoon = data.findings.some(f => ["BUDGET_DEFERRED","TEMPORARY_UNAVAILABLE","STALE"].includes(f.availability));
    const cache = retrySoon ? "public, max-age=0, s-maxage=30" : "public, max-age=120, s-maxage=900, stale-while-revalidate=3600";
    return NextResponse.json({ ok: true, data }, { headers: { "cache-control": cache } });
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status) return NextResponse.json({ ok: false, error: { code: status === 404 ? "NOT_FOUND" : "BAD_REQUEST", message: (e as Error).message } }, { status });
    return fail(e);
  }
}
