import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { inspectTransaction, simulateTransaction, assertMainnet, QuoteValidationError } from "@axior/solana";
import { jupiterOrder } from "@/server/jupiter";
import { ctx } from "@/server/context";
import { badRequest } from "@/server/respond";

export const dynamic = "force-dynamic";

/**
 * Prepare + inspect + simulate a Jupiter swap for the connected wallet.
 * The transaction is fetched server-side directly from Jupiter (a client can
 * never inject transaction bytes), inspected against the program allowlist and
 * fee-payer rules, then simulated on Solana mainnet with sigVerify disabled.
 * Nothing is signed or sent. Broadcasting does not exist in this milestone.
 */
export async function POST(req: NextRequest) {
  let body: { inputMint?: string; outputMint?: string; amount?: string; slippageBps?: number; taker?: string };
  try {
    body = await req.json();
  } catch {
    return badRequest("invalid JSON");
  }
  const { inputMint = "", outputMint = "", amount = "", slippageBps = 50, taker } = body;
  if (!taker) return badRequest("taker (connected wallet public key) is required");
  const c = ctx();
  try {
    const q = await jupiterOrder({ inputMint, outputMint, amount, slippageBps, taker });
    if (!q.transaction) {
      return NextResponse.json({ ok: true, data: { quote: { ...q, transaction: null }, prepared: false, reason: q.transactionUnavailableReason } }, { headers: { "cache-control": "no-store" } });
    }
    const inspection = inspectTransaction(q.transaction, { expectedFeePayer: taker });
    await assertMainnet(c.rpcUrl);
    const sim = inspection.ok ? await simulateTransaction(c.rpcUrl, q.transaction) : null;
    return NextResponse.json({
      ok: true,
      data: {
        quote: { ...q, transaction: null },
        prepared: true,
        inspection: { ...inspection, computeUnitPriceMicroLamports: inspection.computeUnitPriceMicroLamports?.toString() ?? null, maxPriorityFeeLamports: inspection.maxPriorityFeeLamports?.toString() ?? null, baseFeeLamports: inspection.baseFeeLamports.toString() },
        simulation: sim,
        simulatedAt: Date.now(),
        rpc: { cluster: "mainnet-beta", publicEndpoint: c.rpcIsPublic },
        signing: "DISABLED — AXIOR never requests a signature or broadcasts at this milestone",
      },
    }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof QuoteValidationError || /registry|VERIFIED/.test((e as Error).message)) return badRequest((e as Error).message);
    return NextResponse.json({ ok: false, error: { code: "UPSTREAM", message: (e as Error).message } }, { status: 502 });
  }
}
