import { NextResponse } from "next/server";
import { getPerpPositions } from "@/server/perps";
import { badRequest, fail } from "@/server/respond";

export const dynamic = "force-dynamic";

/** LIVE_DATA: a wallet's open Jupiter Perps positions (perps-api /v1/positions). Read-only. */
export async function GET(req: Request) {
  const w = new URL(req.url).searchParams.get("wallet") ?? "";
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(w)) return badRequest("wallet must be a base58 address");
  try {
    return NextResponse.json({ ok: true, data: { positions: await getPerpPositions(w), fetchedAt: Date.now() } }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return fail(e);
  }
}
