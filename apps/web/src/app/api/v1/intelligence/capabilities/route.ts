import { NextResponse } from "next/server";
import { detectCapabilities, resolveAiConfig, USER_AI_HOSTS } from "@axior/intelligence";
import { ctx } from "@/server/context";

export const dynamic = "force-dynamic";

/** Which intelligence data families are usable right now, and why (docs tier, audit result, runtime restriction). */
export async function GET() {
  const c = ctx();
  const plan = c.cg.client.config.plan;
  return NextResponse.json({
    ok: true,
    data: {
      plan,
      capabilities: detectCapabilities(plan, (k) => c.cg.client.isRestricted(k)),
      stores: c.stores.info,
      ai: { serverConfigured: !!resolveAiConfig(c.env, null).config, userKeysSupported: true, userHosts: USER_AI_HOSTS },
    },
    meta: { source: "axior:capabilities", fetchedAt: Date.now(), notes: ["Audit: docs/COINGECKO_CAPABILITY_AUDIT.md (2026-12-05)"] },
  }, { headers: { "cache-control": "no-store" } });
}
