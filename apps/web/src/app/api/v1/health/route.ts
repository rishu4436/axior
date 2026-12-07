import { NextResponse } from "next/server";
import { assertMainnet } from "@axior/solana";
import { resolveLive } from "@axior/config";
import { ctx } from "@/server/context";

export const dynamic = "force-dynamic";

let rpcCheck: { at: number; ok: boolean; error?: string; latencyMs?: number } | null = null;

export async function GET() {
  const c = ctx();
  const started = Date.now();
  let cg: { ok: boolean; latencyMs: number; cacheStatus?: string; error?: string };
  try {
    const r = await c.cg.ping();
    cg = { ok: true, latencyMs: Date.now() - started, cacheStatus: r.cacheStatus };
  } catch (e) {
    cg = { ok: false, latencyMs: Date.now() - started, error: (e as Error).message };
  }
  if (!rpcCheck || Date.now() - rpcCheck.at > 60_000) {
    const t = Date.now();
    try {
      await assertMainnet(c.rpcUrl);
      rpcCheck = { at: Date.now(), ok: true, latencyMs: Date.now() - t };
    } catch (e) {
      rpcCheck = { at: Date.now(), ok: false, error: (e as Error).message };
    }
  }
  return NextResponse.json(
    {
      ok: true,
      data: {
        flags: c.flags,
        coingecko: { ...cg, plan: c.flags.coingeckoPlan, restricted: c.cg.client.usage().restrictedEndpoints },
        solanaRpc: { cluster: "mainnet-beta", publicEndpoint: c.rpcIsPublic, ...rpcCheck },
        broadcast: (() => { const l = resolveLive(c.env); return { enabled: l.enabled, reason: l.reason, userSignedOnly: true, maxTxUsd: l.maxTxUsd, maxSlippageBps: l.maxSlippageBps }; })(),
        checkedAt: Date.now(),
      },
    },
    { headers: { "cache-control": "no-store" } },
  );
}
