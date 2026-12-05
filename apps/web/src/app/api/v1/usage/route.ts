import { NextResponse } from "next/server";
import { ctx } from "@/server/context";
export const dynamic = "force-dynamic";

const g = globalThis as unknown as { __axiorKeySync?: number };

/** Process stats + credit ledger (endpoint, daily, monthly, forecast, alerts, gate). Reconciles with CoinGecko /key at most every 10 min. */
export async function GET() {
  const c = ctx();
  let providerError: string | null = null;
  if (c.cg.client.config.plan === "pro" && (!g.__axiorKeySync || Date.now() - g.__axiorKeySync > 10 * 60_000)) {
    g.__axiorKeySync = Date.now();
    try {
      const k = (await c.cgi.keyUsage()).data;
      await c.ledger.syncProvider({ plan: k.plan ?? null, monthlyCredit: k.monthly_call_credit ?? null, usedThisMonth: k.current_total_monthly_calls ?? null, remaining: k.current_remaining_monthly_calls ?? null });
    } catch (e) { providerError = e instanceof Error ? e.message : "key sync failed"; }
  }
  const credits = await c.ledger.snapshot().catch((e) => ({ error: e instanceof Error ? e.message : "ledger unavailable" }));
  return NextResponse.json({ ok: true, data: { coingecko: c.cg.client.usage(), credits, stores: c.stores.info, providerError } }, { headers: { "cache-control": "no-store" } });
}
