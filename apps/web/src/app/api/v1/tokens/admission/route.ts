import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isReviewedMint, byMint } from "@axior/asset-registry";
import { admitMint, AdmissionError } from "@/server/unreviewed";
import { badRequest } from "@/server/respond";

export const dynamic = "force-dynamic";

/**
 * Read-only: can this mint be swapped in AXIOR, and with which warnings? Reviewed registry mints answer "reviewed";
 * any other mint is checked on-chain (mint account) and against Jupiter Tokens V2 search. Routability itself is
 * proven only by a Jupiter quote/build and the pre-sign simulation.
 */
export async function GET(req: NextRequest) {
  const mint = req.nextUrl.searchParams.get("mint") ?? "";
  if (!mint) return badRequest("mint is required");
  if (isReviewedMint(mint)) { const a = byMint(mint)!; return NextResponse.json({ ok: true, data: { mint, reviewed: true, record: a, warnings: [] } }); }
  try {
    return NextResponse.json({ ok: true, data: await admitMint(mint) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof AdmissionError) return NextResponse.json({ ok: false, error: { code: "NOT_TRADABLE", message: e.message } }, { status: 422, headers: { "cache-control": "no-store" } });
    return NextResponse.json({ ok: false, error: { code: "UPSTREAM", message: (e as Error).message.slice(0, 200) } }, { status: 502, headers: { "cache-control": "no-store" } });
  }
}
