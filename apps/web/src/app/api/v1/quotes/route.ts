import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { QuoteValidationError } from "@axior/solana";
import { jupiterOrder } from "@/server/jupiter";
import { badRequest } from "@/server/respond";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const inputMint = sp.get("inputMint") ?? "";
  const outputMint = sp.get("outputMint") ?? "";
  const amount = sp.get("amount") ?? "";
  const slippageBps = Number(sp.get("slippageBps") ?? 50);
  try {
    const q = await jupiterOrder({ inputMint, outputMint, amount, slippageBps });
    return NextResponse.json({ ok: true, data: { ...q, transaction: null }, meta: { source: "jupiter:/swap/v2/order", fetchedAt: q.quotedAt, freshnessPolicy: "Executable quote; AXIOR treats it as expired after 30s" } }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof QuoteValidationError || /registry|VERIFIED/.test((e as Error).message)) return badRequest((e as Error).message);
    return NextResponse.json({ ok: false, error: { code: "UPSTREAM", message: (e as Error).message, source: "jupiter" } }, { status: 502 });
  }
}
