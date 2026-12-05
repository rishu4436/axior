import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getPrepared } from "@/server/execution";
import { ctx } from "@/server/context";
import { qaGate } from "@/server/qa/service";
import { qaExecute } from "@/server/qa/execute";
import { badRequest } from "@/server/respond";

export const dynamic = "force-dynamic";

/**
 * Restricted mainnet QA submission. The ONLY route that can broadcast to mainnet, and it answers 404 unless the
 * server was started in QA mode (APP_ENV=qa, QA_MODE=true, local process, owner wallet allowlist). A wallet-signed
 * transaction is accepted only for a transaction AXIOR itself prepared, inspected and simulated, whose bytes hash to the
 * inspected message, within the server-enforced USD caps and with a single-use owner authorization. See docs/MAINNET_QA_PLAN.md.
 */
export async function POST(req: NextRequest) {
  const gate = qaGate();
  if (!gate.cfg.enabled) return NextResponse.json({ ok: false, error: { code: "NOT_FOUND", message: "QA mode is off" } }, { status: 404, headers: { "cache-control": "no-store" } });
  let b: { id?: string; signedTx?: string };
  try {
    b = await req.json();
  } catch {
    return badRequest("invalid JSON");
  }
  const p = b.id ? getPrepared(b.id) : undefined;
  if (!p) return NextResponse.json({ ok: false, error: { code: "EXPIRED", message: "Prepared transaction not found or expired; prepare again" } }, { status: 410, headers: { "cache-control": "no-store" } });
  if (p.target !== "mainnet" || !p.qa?.enabled || !p.qa.notionalMicro) return NextResponse.json({ ok: false, error: { code: "NOT_QA_ELIGIBLE", message: "This prepared transaction is not a QA-eligible mainnet transaction" } }, { status: 403, headers: { "cache-control": "no-store" } });
  if (!p.policy.canSign) return NextResponse.json({ ok: false, error: { code: "POLICY_BLOCKED", message: p.policy.reasons.join("; ") } }, { status: 422, headers: { "cache-control": "no-store" } });
  if (!b.signedTx) return badRequest("signedTx is required");
  const outcome = await qaExecute(
    gate,
    {
      wallet: p.wallet,
      messageHash: p.messageHash,
      notionalMicro: BigInt(p.qa.notionalMicro),
      simulatedOk: p.inspection.ok && p.simulation.ok,
      ...(p.kind === "lending" ? { kind: "lending" as const, description: p.description } : { kind: "swap" as const, inputMint: p.inputMint, outputMint: p.outputMint, quote: p.quote }),
    },
    b.signedTx,
    ctx().rpcUrl,
  );
  const status = outcome.status === "REFUSED" ? 403 : outcome.status === "MAINNET_SETTLED" ? 200 : outcome.status === "UNKNOWN" ? 202 : 422;
  return NextResponse.json({ ok: outcome.status === "MAINNET_SETTLED", data: outcome }, { status, headers: { "cache-control": "no-store" } });
}
