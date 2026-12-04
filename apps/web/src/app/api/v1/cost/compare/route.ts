import { NextResponse } from "next/server";
import { z } from "zod";
import { Dec } from "@axior/financial-engine";
import { buildCostComparison } from "@/server/cost";
import { badRequest, fail } from "@/server/respond";

export const dynamic = "force-dynamic";

const q = z.object({
  asset: z.enum(["SOL", "ETH", "BTC"]),
  side: z.enum(["long", "short"]).default("long"),
  notionalUsd: z.string().regex(/^\d+(\.\d{1,2})?$/),
  leverage: z.string().regex(/^\d+(\.\d{1,2})?$/).default("2"),
  bufferBps: z.string().regex(/^\d{1,4}$/).default("10"),
});

/** ESTIMATE over LIVE_DATA: spot vs Jupiter Lend leveraged spot vs Jupiter Perps, 1/7/30/90-day projections. */
export async function GET(req: Request) {
  const p = q.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!p.success) return badRequest(p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  const N = Dec.from(p.data.notionalUsd);
  const L = Dec.from(p.data.leverage);
  if (!N.isPositive() || N.gt("10000000")) return badRequest("notionalUsd must be > 0 and ≤ 10,000,000");
  if (L.lt("1")) return badRequest("leverage must be ≥ 1");
  try {
    const d = await buildCostComparison({ asset: p.data.asset, side: p.data.side, notionalUsd: N, leverage: L, bufferBps: Dec.from(p.data.bufferBps) });
    return NextResponse.json(
      {
        ok: true,
        data: d,
        meta: {
          source: "perps-api.jup.ag + Jupiter Perps custody accounts (RPC) + Jupiter Lend + Jupiter Swap /order",
          fetchedAt: d.fetchedAt,
          notes: ["All projections are ESTIMATES; actual costs come only from settled receipts and are reported separately."],
        },
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (e) {
    return fail(e);
  }
}
