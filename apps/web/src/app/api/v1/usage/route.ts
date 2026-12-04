import { NextResponse } from "next/server";
import { ctx } from "@/server/context";
export const dynamic = "force-dynamic";
export async function GET() {
  return NextResponse.json({ ok: true, data: { coingecko: ctx().cg.client.usage() } }, { headers: { "cache-control": "no-store" } });
}
