import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { fetchTransactionMeta, forkSendTransaction, reconcile, validateSignedAgainstPrepared, waitForConfirmation, walletDeltas } from "@axior/solana";
import { resolveLive } from "@axior/config";
import { markForkDirty } from "@/server/lending";
import { getPrepared, targetRpc } from "@/server/execution";
import { badRequest } from "@/server/respond";
import { ctx } from "@/server/context";
import { liveBroadcastMainnet, LiveRefused } from "@/server/live/send";
import { RateLimiter } from "@/server/live/ratelimit";
import { TicketError } from "@/server/live/ticket";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const rl = globalThis as unknown as { __axiorLiveRl?: { ip: RateLimiter; wallet: RateLimiter } };
const limiters = (perMin: number) => (rl.__axiorLiveRl ??= { ip: new RateLimiter(perMin), wallet: new RateLimiter(perMin) });
const noStore = { "cache-control": "no-store" };

/**
 * PUBLIC MAINNET: submit a transaction the user signed in their own wallet. Stateless: the prepare step's HMAC ticket
 * binds the signed bytes to the exact inspected, simulated and guardrail-checked message (see server/live/send.ts).
 * MAINNET_BROADCAST_ENABLED=false refuses everything here immediately (kill switch).
 */
async function submitMainnet(req: NextRequest, b: { ticket: string; signedTx?: string }) {
  const c = ctx();
  const cfg = resolveLive(c.env);
  if (!cfg.enabled) return NextResponse.json({ ok: false, error: { code: "BROADCAST_DISABLED", message: cfg.reason } }, { status: 403, headers: noStore });
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
  const lim = limiters(cfg.submitPerMin);
  const byIp = lim.ip.take(`ip:${ip}`);
  if (!byIp.ok) return NextResponse.json({ ok: false, error: { code: "RATE_LIMITED", message: `Too many submissions; retry in ${byIp.retryAfterS} s` } }, { status: 429, headers: { ...noStore, "retry-after": String(byIp.retryAfterS) } });
  if (!b.signedTx) return badRequest("signedTx is required");
  const timeline: { stage: string; at: number; note?: string }[] = [];
  let signature: string;
  let t;
  try {
    const r = await liveBroadcastMainnet({ cfg, secret: c.env.EXECUTION_TICKET_SECRET, ticket: b.ticket, signedBase64: b.signedTx, rpcUrl: c.rpcUrl, beforeSend: (wallet) => {
      const w = lim.wallet.take(`w:${wallet}`);
      if (!w.ok) throw new LiveRefused(`Too many submissions for this wallet; retry in ${w.retryAfterS} s`);
    } });
    signature = r.signature;
    t = r.ticket;
  } catch (e) {
    const msg = (e as Error).message;
    const code = e instanceof TicketError || e instanceof LiveRefused || /message hash mismatch|Signature verification failed/.test(msg) ? "REFUSED" : "SEND_REJECTED";
    return NextResponse.json({ ok: false, error: { code, message: msg.slice(0, 500) }, data: { timeline: [{ stage: "FAILED", at: Date.now(), note: msg.slice(0, 200) }] } }, { status: code === "REFUSED" ? 422 : 502, headers: noStore });
  }
  timeline.push({ stage: "SIGNED", at: Date.now(), note: "signature verified over the inspected message" }, { stage: "SUBMITTED", at: Date.now(), note: signature });
  // A failure to look up a broadcast is ambiguous. Keep the public signature available for reconciliation.
  const conf = await waitForConfirmation(c.rpcUrl, signature, { timeoutMs: 45_000 })
    .catch(() => ({ status: "unknown" as const, slot: null, err: "RPC confirmation unavailable" }));
  timeline.push({ stage: conf.status === "failed" ? "FAILED" : conf.status === "confirmed" || conf.status === "finalized" ? "CONFIRMED" : "UNKNOWN", at: Date.now(), note: conf.err ? JSON.stringify(conf.err) : undefined });
  if (conf.status !== "confirmed" && conf.status !== "finalized") return NextResponse.json({ ok: true, data: { signature, cluster: "mainnet-beta", confirmation: conf, timeline, receipt: null } }, { headers: noStore });
  let meta = null;
  for (let i = 0; i < 5 && !meta; i++) {
    meta = await fetchTransactionMeta(c.rpcUrl, signature).catch(() => null);
    if (!meta) await new Promise((r) => setTimeout(r, 1500));
  }
  if (!meta) {
    timeline.push({ stage: "RECONCILIATION_REQUIRED", at: Date.now(), note: "confirmed; transaction metadata not yet available" });
    return NextResponse.json({ ok: true, data: { signature, cluster: "mainnet-beta", confirmation: conf, timeline, receipt: null } }, { headers: noStore });
  }
  if (t.kind === "lending" && t.lending) {
    const deltas = walletDeltas(meta, t.wallet);
    const settled = !meta.meta.err;
    const receipt = { classification: settled ? ("MAINNET_SETTLED" as const) : ("FAILED_ONCHAIN" as const), cluster: "mainnet-beta", signature, slot: meta.slot, blockTime: meta.blockTime, messageHash: t.messageHash, description: t.lending.description, vaultId: t.lending.vaultId, nftId: t.lending.nftId, wallet: t.wallet, err: meta.meta.err, feeLamports: deltas.feeLamports, lamportsDelta: deltas.lamports, tokenDeltas: deltas.tokens, notionalUsd: t.notionalUsd, settledAt: Date.now() };
    timeline.push({ stage: settled ? "SETTLED" : "FAILED", at: Date.now() });
    return NextResponse.json({ ok: true, data: { signature, cluster: "mainnet-beta", confirmation: conf, timeline, receipt } }, { headers: noStore });
  }
  const s = t.swap!;
  const receipt = reconcile(meta, { classification: "MAINNET_SETTLED", cluster: "mainnet-beta", signature, wallet: t.wallet, inputMint: s.inputMint, outputMint: s.outputMint, quotedInAtomic: s.inAmount, quotedOutAtomic: s.outAmount, minimumOutAtomic: s.minimumOut, messageHash: t.messageHash, now: Date.now() });
  if (meta.meta.err) timeline.push({ stage: "FAILED", at: Date.now(), note: JSON.stringify(meta.meta.err) });
  else timeline.push({ stage: receipt.minimumRespected ? "SETTLED" : "RECONCILIATION_REQUIRED", at: Date.now() });
  return NextResponse.json({ ok: true, data: { signature, cluster: "mainnet-beta", confirmation: conf, timeline, receipt: meta.meta.err ? { ...receipt, classification: "FAILED_ONCHAIN" } : receipt } }, { headers: noStore });
}

/**
 * Submit a wallet-signed transaction to the LOCAL SURFPOOL FORK, then confirm and reconcile.
 * A mainnet submission without an execution ticket is refused with 403 (mainnet goes through submitMainnet only).
 * The signed bytes must hash to exactly the message that was inspected and simulated.
 */
export async function POST(req: NextRequest) {
  let b: { id?: string; signedTx?: string; ticket?: string };
  try {
    b = await req.json();
  } catch {
    return badRequest("invalid JSON");
  }
  if (typeof b.ticket === "string") return submitMainnet(req, { ticket: b.ticket, signedTx: b.signedTx });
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
      markForkDirty(p.inspection.accounts.filter((a) => a.writable).map((a) => a.pubkey));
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
