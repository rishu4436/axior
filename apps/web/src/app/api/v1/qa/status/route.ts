import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { qaGate } from "@/server/qa/service";

export const dynamic = "force-dynamic";

/** Restricted mainnet QA status. `enabled:false` on every normal deployment. Never reveals the allowlist. */
export async function GET(req: NextRequest) {
  const gate = qaGate();
  const wallet = req.nextUrl.searchParams.get("wallet");
  const base = gate.cfg.enabled ? gate.status() : { enabled: false };
  return NextResponse.json({ ok: true, data: { ...base, walletAllowed: gate.cfg.enabled && wallet ? gate.walletAllowed(wallet) : null } }, { headers: { "cache-control": "no-store" } });
}
