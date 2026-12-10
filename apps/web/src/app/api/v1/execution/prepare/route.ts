import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { QuoteValidationError } from "@axior/solana";
import { prepareSwap, type ExecTarget } from "@/server/execution";
import { badRequest } from "@/server/respond";
import { AdmissionError } from "@/server/unreviewed";

export const dynamic = "force-dynamic";

const ser = (v: unknown) => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x)));

/**
 * Quote → prepare → inspect → simulate for the connected wallet. The transaction is
 * assembled server-side from Jupiter `/build` instructions with on-chain-verified lookup
 * tables and the TARGET cluster's blockhash. Client-supplied transaction bytes are never accepted.
 */
export async function POST(req: NextRequest) {
  let b: { target?: ExecTarget; inputMint?: string; outputMint?: string; amount?: string; slippageBps?: number; wallet?: string };
  try {
    b = await req.json();
  } catch {
    return badRequest("invalid JSON");
  }
  const target: ExecTarget = b.target === "fork" ? "fork" : "mainnet";
  if (!b.wallet || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(b.wallet)) return badRequest("wallet (base58 public key) is required");
  try {
    const p = await prepareSwap({ target, inputMint: b.inputMint ?? "", outputMint: b.outputMint ?? "", amount: b.amount ?? "", slippageBps: b.slippageBps ?? 50, wallet: b.wallet });
    return NextResponse.json({ ok: true, data: ser(p) }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 403) return NextResponse.json({ ok: false, error: { code: "FORK_UNAVAILABLE", message: (e as Error).message } }, { status: 403 });
    if (e instanceof QuoteValidationError || e instanceof AdmissionError || /registry|VERIFIED/.test((e as Error).message)) return badRequest((e as Error).message);
    return NextResponse.json({ ok: false, error: { code: "UPSTREAM", message: (e as Error).message } }, { status: 502, headers: { "cache-control": "no-store" } });
  }
}
