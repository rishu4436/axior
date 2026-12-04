import { NextResponse } from "next/server";
import { reconcilePerpFill } from "@/server/perps";
import { badRequest, fail } from "@/server/respond";

export const dynamic = "force-dynamic";

/** LIVE_DATA: reconcile an executed Jupiter Perps fill (API fill vs on-chain tx vs AXIOR fee model). */
export async function GET(req: Request) {
  const u = new URL(req.url).searchParams;
  const w = u.get("wallet") ?? "";
  const tx = u.get("tx") ?? "";
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(w) || !/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(tx)) return badRequest("wallet and tx must be base58");
  try {
    const d = await reconcilePerpFill(w, tx);
    if (!d.found) return NextResponse.json({ ok: false, error: { code: "NOT_FOUND", message: "No Jupiter Perps fill for that wallet/tx" } }, { status: 404 });
    return NextResponse.json({ ok: true, data: d }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return fail(e);
  }
}
