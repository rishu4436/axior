import { NextResponse } from "next/server";
import { engageKill, qaEnabled } from "@/server/qa/service";

export const dynamic = "force-dynamic";

/** Engage the QA kill switch. Can only make the system safer: there is no endpoint that releases it. 404 when QA is off. */
export async function POST() {
  if (!qaEnabled()) return NextResponse.json({ ok: false, error: { code: "NOT_FOUND", message: "QA mode is off" } }, { status: 404, headers: { "cache-control": "no-store" } });
  engageKill("engaged via /api/v1/qa/kill");
  return NextResponse.json({ ok: true, data: { killed: true } }, { headers: { "cache-control": "no-store" } });
}
