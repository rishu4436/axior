import { z } from "zod";
import { NextResponse } from "next/server";
import { perpRequestStatus } from "@/server/perps";
import { badRequest, fail } from "@/server/respond";

export const dynamic = "force-dynamic";

const key = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
const request = z.object({
  txid: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,90}$/),
  wallet: key, positionPubkey: key,
  submittedAt: z.coerce.number().int().positive(),
  action: z.enum(["increase-position", "decrease-position"]),
});

/** Read-only. Require matching wallet, transaction, position and action before reporting an indexed fill. */
export async function GET(req: Request) {
  const parsed = request.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!parsed.success) return badRequest("Provide a valid txid, wallet, positionPubkey, action and submittedAt.");
  try {
    return NextResponse.json({ ok: true, data: await perpRequestStatus(parsed.data) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    return fail(e);
  }
}
