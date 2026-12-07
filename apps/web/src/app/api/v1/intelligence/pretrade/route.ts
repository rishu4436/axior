import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { preTrade } from "@/server/intel/portfolio";
import { badRequest, fail } from "@/server/respond";

export const dynamic = "force-dynamic";

/** Advisory pre-trade liquidity and risk check. Query: asset, side=buy|sell, sizeUsd, optional quotePriceUsd. Never blocks or executes anything. */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const asset = (q.get("asset") ?? "").toLowerCase();
  const side = q.get("side") === "sell" ? "sell" : "buy";
  const sizeUsd = Number(q.get("sizeUsd"));
  const qp = q.get("quotePriceUsd"); const quotePriceUsd = qp != null && qp !== "" ? Number(qp) : null;
  if (!/^[a-z0-9-]{1,40}$/.test(asset)) return badRequest("asset is required");
  if (!Number.isFinite(sizeUsd) || sizeUsd <= 0 || sizeUsd > 1e9) return badRequest("sizeUsd must be a positive number");
  if (quotePriceUsd != null && !(Number.isFinite(quotePriceUsd) && quotePriceUsd > 0)) return badRequest("quotePriceUsd must be a positive number");
  try { return NextResponse.json({ ok: true, data: { finding: await preTrade(asset, side, sizeUsd, quotePriceUsd), generatedAt: new Date().toISOString() } }, { headers: { "cache-control": "private, max-age=30" } }); }
  catch (e) { const st = (e as { status?: unknown })?.status; return fail(e, typeof st === "number" ? st : 502); }
}
