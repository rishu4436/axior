import { NextResponse } from "next/server";
import { marketContext } from "@/server/intel/market";
import { fail } from "@/server/respond";

export const dynamic = "force-dynamic";

/** Market context: breadth, Fear & Greed, sector rotation, trending, on-chain categories, movers. */
export async function GET() {
  try { return NextResponse.json({ ok: true, data: { findings: await marketContext(), generatedAt: new Date().toISOString() } }, { headers: { "cache-control": "public, s-maxage=300, stale-while-revalidate=600" } }); }
  catch (e) { return fail(e); }
}
