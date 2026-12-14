import { NextResponse } from "next/server";
import { assertForkTarget } from "@axior/solana";
import { resolveLive } from "@axior/config";
import { ctx } from "@/server/context";
import { perpReadiness } from "@/server/live/perps-policy";

export const dynamic = "force-dynamic";

/** Which execution targets this server offers. Mainnet signing is user-signed only and switchable (MAINNET_BROADCAST_ENABLED). */
export async function GET() {
  const c = ctx();
  const live = resolveLive(c.env);
  let fork: { available: boolean; reason: string; slot?: number } = { available: false, reason: "FORK_RPC_URL is not configured (fork execution runs only locally next to a Surfpool node)" };
  if (c.env.FORK_RPC_URL) {
    try {
      const r = await assertForkTarget(c.env.FORK_RPC_URL);
      fork = { available: true, reason: "Local Surfpool fork of mainnet-beta detected (loopback + surfnet_getSurfnetInfo)", slot: r.slot };
    } catch (e) {
      fork = { available: false, reason: (e as Error).message };
    }
  }
  const perps = perpReadiness(live);
  const flows = live.enabled ? ["jupiter-spot", "jupiter-lend-earn", "jupiter-lend-borrow", "jupiter-perps-close"] : [];
  if (perps.open) flows.push("jupiter-perps-open");
  const mainnet = { simulate: true, sign: live.enabled, broadcast: live.enabled, reason: live.reason, maxTxUsd: live.maxTxUsd, maxSlippageBps: live.maxSlippageBps, flows, perps };
  return NextResponse.json({ ok: true, data: { mainnet, fork } }, { headers: { "cache-control": "no-store" } });
}
