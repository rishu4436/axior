import { NextResponse } from "next/server";
import { z } from "zod";
import { PerpsApiError } from "@axior/perps";
import { preparePerpClose } from "@/server/perps";
import { badRequest, fail } from "@/server/respond";

export const dynamic = "force-dynamic";

const body = z.object({
  walletAddress: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  positionPubkey: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  maxSlippageBps: z.string().regex(/^\d{1,4}$/).default("200"),
});

/** Prepare closing an entire Jupiter Perps position (USDC proceeds): build, inspect, simulate, ticket. Never signs or submits. */
export async function POST(req: Request) {
  const p = body.safeParse(await req.json().catch(() => null));
  if (!p.success) return badRequest(p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  try {
    return NextResponse.json({ ok: true, data: await preparePerpClose(p.data) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if ((e as { status?: number }).status === 404) return NextResponse.json({ ok: false, error: { code: "NOT_FOUND", message: (e as Error).message } }, { status: 404 });
    if (e instanceof PerpsApiError) return NextResponse.json({ ok: false, error: { code: e.code, message: e.message, source: "perps-api" } }, { status: e.status >= 500 ? 502 : 422, headers: { "cache-control": "no-store" } });
    return fail(e);
  }
}
