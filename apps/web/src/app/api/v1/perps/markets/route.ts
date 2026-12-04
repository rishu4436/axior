import { NextResponse } from "next/server";
import { getPerpMarkets } from "@/server/perps";
import { fail } from "@/server/respond";

export const dynamic = "force-dynamic";

/** LIVE_DATA: Jupiter Perps JLP markets — on-chain custody parameters + perps-api pool/market stats (cross-checked). */
export async function GET() {
  try {
    const { custodies: _c, ...d } = await getPerpMarkets();
    return NextResponse.json(
      { ok: true, data: d, meta: { source: "solana-rpc custody accounts (PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu) + perps-api.jup.ag /v1/pool-info,/v1/market-stats", fetchedAt: d.fetchedAt, freshnessPolicy: "server cache 20 s", notes: ["Borrow rates are fractions per hour derived from each custody's jump-rate curve; API %/h shown as cross-check."] } },
      { headers: { "cache-control": "public, s-maxage=15, stale-while-revalidate=30" } },
    );
  } catch (e) {
    return fail(e);
  }
}
