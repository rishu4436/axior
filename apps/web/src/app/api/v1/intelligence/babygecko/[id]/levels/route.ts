import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { intradayLevels } from "@/server/intel/babygecko";
import { badRequest, fail } from "@/server/respond";

export const dynamic = "force-dynamic";

/** BabyGecko intraday support/resistance (read-only). `tf` = 1h | 2h | 3h | 4h. Not user-specific, so it is CDN-cached. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[a-z0-9-]{1,40}$/.test(id)) return badRequest("invalid asset id");
  const tf = req.nextUrl.searchParams.get("tf") ?? "";
  if (!/^[1-4]h$/.test(tf)) return badRequest("tf must be one of 1h, 2h, 3h, 4h");
  try {
    const data = await intradayLevels(id, tf);
    return NextResponse.json({ ok: true, data }, { headers: { "cache-control": data.finding.value ? "public, max-age=120, s-maxage=600, stale-while-revalidate=1800" : "public, max-age=15, s-maxage=30" } });
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status) return NextResponse.json({ ok: false, error: { code: status === 404 ? "NOT_FOUND" : "BAD_REQUEST", message: (e as Error).message } }, { status });
    return fail(e);
  }
}
