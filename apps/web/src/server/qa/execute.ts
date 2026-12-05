/**
 * Orchestrates one QA transaction after the wallet has signed: reserve cap -> broadcast -> confirm -> reconcile -> ledger.
 * A transaction is labelled MAINNET_SETTLED only when it is confirmed/finalized on mainnet-beta, its metadata shows no
 * error, and the wallet's balance changes were read back from the confirmed transaction. Anything else is reported
 * as what it is (FAILED_ONCHAIN, UNKNOWN, ...). Never claims a prepared or requested position as a completed trade.
 */
import { fetchTransactionMeta, reconcile, waitForConfirmation, walletDeltas } from "@axior/solana";
import { QaDenied, type QaGate } from "./gate";
import { qaBroadcastMainnet } from "./send";

export interface QaPreparedView {
  kind: "swap" | "lending";
  wallet: string;
  messageHash: string;
  notionalMicro: bigint;
  simulatedOk: boolean;
  inputMint?: string;
  outputMint?: string;
  quote?: { inAmount: string; outAmount: string; minimumOut: string };
  description?: string;
}

export type QaOutcome =
  | { status: "REFUSED"; codes: string[]; reasons: string[] }
  | { status: "BROADCAST_REJECTED"; reason: string; releasedCap: boolean }
  | { status: "UNKNOWN"; signature: string | null; note: string }
  | { status: "FAILED_ONCHAIN"; signature: string; err: unknown; slot: number | null }
  | { status: "MAINNET_SETTLED"; signature: string; slot: number; receipt: unknown };

export async function qaExecute(gate: QaGate, p: QaPreparedView, signedBase64: string, rpcUrl: string, fetchImpl?: typeof fetch, confirmTimeoutMs = 60_000): Promise<QaOutcome> {
  let auth;
  try {
    auth = gate.authorize({ wallet: p.wallet, messageHash: p.messageHash, notionalMicro: p.notionalMicro, simulatedOk: p.simulatedOk });
  } catch (e) {
    if (e instanceof QaDenied) return { status: "REFUSED", codes: e.evaluation.codes, reasons: e.evaluation.reasons };
    throw e;
  }
  let signature: string;
  try {
    signature = await qaBroadcastMainnet({ auth, rpcUrl, signedBase64, fetchImpl });
  } catch (e) {
    const msg = (e as Error).message;
    // Refusals before the network send, and RPC preflight rejections, mean nothing landed: free the reserved cap.
    const notSent = /^QA broadcast refused|message hash mismatch|Signature verification failed|not mainnet-beta|preflight|Transaction simulation failed|Blockhash not found|custom program error/i.test(msg);
    if (notSent) {
      gate.record({ type: "release", id: auth.id, at: Date.now(), reason: `broadcast rejected before landing: ${msg.slice(0, 200)}` });
      return { status: "BROADCAST_REJECTED", reason: msg, releasedCap: true };
    }
    gate.record({ type: "unknown", id: auth.id, at: Date.now(), signature: null, note: `send failed with an indeterminate error: ${msg.slice(0, 200)}` });
    return { status: "UNKNOWN", signature: null, note: msg };
  }
  gate.record({ type: "submitted", id: auth.id, at: Date.now(), signature });
  const conf = await waitForConfirmation(rpcUrl, signature, { timeoutMs: confirmTimeoutMs, fetchImpl });
  if (conf.status === "timeout") {
    gate.record({ type: "unknown", id: auth.id, at: Date.now(), signature, note: `no confirmation within ${Math.round(confirmTimeoutMs / 1000)} s` });
    return { status: "UNKNOWN", signature, note: "no confirmation in time; check the signature on a block explorer, then reconcile with `pnpm qa:ledger`" };
  }
  if (conf.status === "failed") {
    gate.record({ type: "settle", id: auth.id, at: Date.now(), signature, slot: conf.slot, outcome: "FAILED_ONCHAIN" });
    return { status: "FAILED_ONCHAIN", signature, err: conf.err, slot: conf.slot };
  }
  const meta = await fetchTransactionMeta(rpcUrl, signature, fetchImpl);
  if (!meta || meta.meta.err) {
    // Confirmed but not readable (or errored): do not label it settled.
    gate.record({ type: "unknown", id: auth.id, at: Date.now(), signature, note: meta ? "confirmed with an on-chain error" : "confirmed but metadata not yet available" });
    return meta ? { status: "FAILED_ONCHAIN", signature, err: meta.meta.err, slot: meta.slot } : { status: "UNKNOWN", signature, note: "confirmed; metadata not yet available, reconcile before the next step" };
  }
  gate.record({ type: "settle", id: auth.id, at: Date.now(), signature, slot: meta.slot, outcome: "MAINNET_SETTLED" });
  const receipt = p.kind === "swap" && p.inputMint && p.outputMint && p.quote
    ? reconcile(meta, { classification: "MAINNET_SETTLED", cluster: "mainnet-beta", signature, wallet: p.wallet, inputMint: p.inputMint, outputMint: p.outputMint, quotedInAtomic: p.quote.inAmount, quotedOutAtomic: p.quote.outAmount, minimumOutAtomic: p.quote.minimumOut, messageHash: p.messageHash, now: Date.now() })
    : { classification: "MAINNET_SETTLED", cluster: "mainnet-beta", signature, slot: meta.slot, description: p.description, wallet: p.wallet, messageHash: p.messageHash, ...walletDeltas(meta, p.wallet), blockTime: meta.blockTime };
  return { status: "MAINNET_SETTLED", signature, slot: meta.slot, receipt };
}
