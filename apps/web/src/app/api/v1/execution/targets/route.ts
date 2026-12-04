import { NextResponse } from "next/server";
import { assertForkTarget } from "@axior/solana";
import { ctx } from "@/server/context";

export const dynamic = "force-dynamic";

/** Which execution targets this server offers. Mainnet is always simulate-only. */
export async function GET() {
  const c = ctx();
  let fork: { available: boolean; reason: string; slot?: number } = { available: false, reason: "FORK_RPC_URL is not configured (fork execution runs only locally next to a Surfpool node)" };
  if (c.env.FORK_RPC_URL) {
    try {
      const r = await assertForkTarget(c.env.FORK_RPC_URL);
      fork = { available: true, reason: "Local Surfpool fork of mainnet-beta detected (loopback + surfnet_getSurfnetInfo)", slot: r.slot };
    } catch (e) {
      fork = { available: false, reason: (e as Error).message };
    }
  }
  return NextResponse.json({ ok: true, data: { mainnet: { simulate: true, sign: false, broadcast: false, reason: "Mainnet broadcast is disabled by the security release gate" }, fork } }, { headers: { "cache-control": "no-store" } });
}
