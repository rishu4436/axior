import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { fetchTransactionMeta, forkSendTransaction, reconcile, validateSignedAgainstPrepared, waitForConfirmation, walletDeltas } from "@axior/solana";
import { forkDirty } from "@/server/lending";
import { getPrepared, targetRpc } from "@/server/execution";
import { badRequest } from "@/server/respond";

export const dynamic = "force-dynamic";

/**
 * Submit a wallet-signed transaction to the LOCAL SURFPOOL FORK, then confirm and reconcile.
 * Mainnet submission does not exist: a prepared mainnet execution is refused with 403.
 * The signed bytes must hash to exactly the message that was inspected and simulated.
 */
export async function POST(req: NextRequest) {
  let b: { id?: string; signedTx?: string };
  try {
    b = await req.json();
  } catch {
    return badRequest("invalid JSON");
  }
  const p = b.id ? getPrepared(b.id) : undefined;
  if (!p) return NextResponse.json({ ok: false, error: { code: "EXPIRED", message: "Prepared transaction not found or expired; prepare again" } }, { status: 410 });
  if (p.target !== "fork") return NextResponse.json({ ok: false, error: { code: "BROADCAST_DISABLED", message: "Mainnet broadcast is disabled by the security release gate" } }, { status: 403 });
  if (!p.policy.canSign) return NextResponse.json({ ok: false, error: { code: "POLICY_BLOCKED", message: p.policy.reasons.join("; ") } }, { status: 422 });
  if (!b.signedTx) return badRequest("signedTx is required");
  const timeline: { stage: string; at: number; note?: string }[] = [];
  try {
    await validateSignedAgainstPrepared(b.signedTx, p.messageHash);
    timeline.push({ stage: "SIGNED", at: Date.now(), note: "signature verified over the inspected message" });
    const url = targetRpc("fork");
    const signature = await forkSendTransaction(url, b.signedTx);
    timeline.push({ stage: "SUBMITTED", at: Date.now(), note: signature });
    const conf = await waitForConfirmation(url, signature, { timeoutMs: 30_000 });
    timeline.push({ stage: conf.status === "failed" ? "FAILED" : conf.status === "timeout" ? "UNKNOWN" : "CONFIRMED", at: Date.now(), note: conf.err ? JSON.stringify(conf.err) : undefined });
    if (conf.status !== "confirmed" && conf.status !== "finalized") return NextResponse.json({ ok: true, data: { signature, confirmation: conf, timeline, receipt: null } });
    if (p.kind === "lending") {
      // Accounts written on the fork must not be re-synced from mainnet in follow-up operations.
      const dirty = forkDirty();
      for (const a of p.inspection.accounts) if (a.writable) dirty.add(a.pubkey);
    }
    const meta = await fetchTransactionMeta(url, signature);
    if (!meta) {
      timeline.push({ stage: "RECONCILIATION_REQUIRED", at: Date.now(), note: "transaction metadata not yet available" });
      return NextResponse.json({ ok: true, data: { signature, confirmation: conf, timeline, receipt: null } });
    }
    if (p.kind === "lending") {
      const deltas = walletDeltas(meta, p.wallet);
      const receipt = { classification: "FORK" as const, cluster: "surfpool-fork-of-mainnet-beta (local)", signature, slot: meta.slot, messageHash: p.messageHash, description: p.description, vaultId: p.action.kind === "borrow-operate" ? p.action.vaultId : null, nftId: p.nftId, wallet: p.wallet, err: meta.meta.err, feeLamports: deltas.feeLamports, lamportsDelta: deltas.lamports, tokenDeltas: deltas.tokens, settledAt: Date.now() };
      timeline.push({ stage: meta.meta.err ? "FAILED" : "SETTLED", at: Date.now() });
      return NextResponse.json({ ok: true, data: { signature, confirmation: conf, timeline, receipt } }, { headers: { "cache-control": "no-store" } });
    }
    const receipt = reconcile(meta, { classification: "FORK", cluster: "surfpool-fork-of-mainnet-beta (local)", signature, wallet: p.wallet, inputMint: p.inputMint, outputMint: p.outputMint, quotedInAtomic: p.quote.inAmount, quotedOutAtomic: p.quote.outAmount, minimumOutAtomic: p.quote.minimumOut, messageHash: p.messageHash, now: Date.now() });
    timeline.push({ stage: receipt.minimumRespected ? "SETTLED" : "RECONCILIATION_REQUIRED", at: Date.now() });
    return NextResponse.json({ ok: true, data: { signature, confirmation: conf, timeline, receipt } }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    timeline.push({ stage: "FAILED", at: Date.now(), note: (e as Error).message });
    return NextResponse.json({ ok: false, error: { code: "SUBMIT_FAILED", message: (e as Error).message }, data: { timeline } }, { status: 422 });
  }
}
