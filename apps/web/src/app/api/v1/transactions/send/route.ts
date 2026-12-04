import { NextResponse } from "next/server";

/** Emergency kill switch: broadcasting is not implemented and is always refused. */
export async function POST() {
  return NextResponse.json(
    { ok: false, error: { code: "BROADCAST_DISABLED", message: "Live transaction broadcasting is disabled. It requires a security review and explicit owner authorization (spec §25, §26.5)." } },
    { status: 403, headers: { "cache-control": "no-store" } },
  );
}
export const GET = POST;
