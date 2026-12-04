import { NextResponse } from "next/server";
import { getLendingMarkets } from "@/server/lending";
import { fail } from "@/server/respond";

export const dynamic = "force-dynamic";

/** LIVE_DATA: Jupiter Lend vaults + Earn, Kamino main and xStocks markets. Units are normalized and documented in @axior/lending. */
export async function GET() {
  try {
    const d = await getLendingMarkets();
    if (!d.sources.some((s) => s.ok)) return NextResponse.json({ ok: false, error: { code: "UPSTREAM", message: "All lending sources failed", sources: d.sources } }, { status: 502, headers: { "cache-control": "no-store" } });
    return NextResponse.json(
      {
        ok: true,
        data: d,
        meta: {
          source: "jupiter-lend:/lend/v1/borrow/vaults,/lend/v1/earn/tokens; kamino:/kamino-market/{market}/reserves/metrics,/markets/collateral-reserves",
          fetchedAt: Math.max(...d.sources.map((s) => s.fetchedAt)),
          freshnessPolicy: "server cache 60 s",
          notes: [
            "Jupiter Lend rates are APR (bps/year → fraction); collateral factor and liquidation threshold are per-mille → fraction.",
            "Kamino rates are APY fractions as published; compare via the APR conversion shown in the UI.",
            "Kamino token decimals are not exposed by this endpoint and are left unknown rather than assumed.",
          ],
        },
      },
      { headers: { "cache-control": "public, s-maxage=30, stale-while-revalidate=60" } },
    );
  } catch (e) {
    return fail(e);
  }
}
