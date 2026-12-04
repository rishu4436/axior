import { NextResponse } from "next/server";
import { z } from "zod";
import { PerpsApiError } from "@axior/perps";
import { preparePerpIncrease } from "@/server/perps";
import { badRequest, fail } from "@/server/respond";

export const dynamic = "force-dynamic";

const body = z.object({
  walletAddress: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  asset: z.enum(["SOL", "ETH", "BTC"]),
  inputToken: z.enum(["USDC", "SOL", "ETH", "BTC"]),
  inputTokenAmount: z.string().regex(/^[1-9]\d{0,20}$/),
  side: z.enum(["long", "short"]),
  leverage: z.string().regex(/^\d{1,3}(\.\d)?$/),
  maxSlippageBps: z.string().regex(/^\d{1,4}$/).default("100"),
});

/**
 * Prepare-only: builds the increase request through Jupiter's v2 API, inspects and simulates it.
 * Never submitted. Jupiter requires the wallet to hold the input on mainnet.
 */
export async function POST(req: Request) {
  const p = body.safeParse(await req.json().catch(() => null));
  if (!p.success) return badRequest(p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  try {
    return NextResponse.json({ ok: true, data: await preparePerpIncrease(p.data) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof PerpsApiError) return NextResponse.json({ ok: false, error: { code: e.code, message: e.message, source: "perps-api" } }, { status: e.status >= 500 ? 502 : 422, headers: { "cache-control": "no-store" } });
    return fail(e);
  }
}
