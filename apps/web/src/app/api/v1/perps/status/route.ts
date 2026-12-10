import { NextResponse } from "next/server";
import { perpRequestStatus } from "@/server/perps";
import { badRequest, fail } from "@/server/respond";

export const dynamic = "force-dynamic";

/** Read-only: on-chain status of a submitted perps request (FILLED only once the keeper-signed transaction is confirmed). */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const txid = sp.get("txid") ?? "";
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(txid)) return badRequest("txid must be a base58 signature");
  try {
    return NextResponse.json({ ok: true, data: await perpRequestStatus(txid, Number(sp.get("submittedAt") ?? NaN)) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return fail(e);
  }
}
