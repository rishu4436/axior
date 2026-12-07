import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { collectSnapshots } from "@/server/intel/collect";
import { ctx } from "@/server/context";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Daily snapshot collection (vercel.json cron). Requires CRON_SECRET (Vercel sends `Authorization: Bearer <CRON_SECRET>`)
 * and persistent storage; without either it refuses rather than spending credits on data that would be lost.
 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ ok: false, error: { code: "NOT_CONFIGURED", message: "CRON_SECRET is not configured" } }, { status: 503 });
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ ok: false, error: { code: "UNAUTHORIZED", message: "bad cron secret" } }, { status: 401 });
  if (!ctx().stores.obs.persistent) return NextResponse.json({ ok: false, error: { code: "NOT_CONFIGURED", message: "No persistent observation store (POSTGRES_URL / DATABASE_URL)" } }, { status: 503 });
  const report = await collectSnapshots();
  return NextResponse.json({ ok: report.jobs.every((j) => j.ok), data: report }, { headers: { "cache-control": "no-store" } });
}
