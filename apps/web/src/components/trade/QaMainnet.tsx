"use client";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { VersionedTransaction } from "@solana/web3.js";
import { AlertTriangle, CheckCircle2, OctagonX } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useSigningGuard } from "./ExecutionGuard";
import { Badge } from "@/components/ui";

/**
 * Restricted mainnet QA step (real funds). Renders NOTHING unless the server runs in QA mode (APP_ENV=qa on the owner's
 * machine); on public production the server answers qa.enabled=false and this panel never appears. The wallet signs in the
 * owner's own extension via the `signTx` callback supplied by the execution panel; AXIOR never sees a key. The server
 * enforces allowlist, USD caps, the kill switch and the single-use owner authorization (docs/MAINNET_QA_PLAN.md).
 */
export interface QaPreparedInfo {
  enabled: boolean;
  eligible: boolean;
  notionalUsd: string | null;
  remainingUsd: string;
  perTxCapUsd: string;
  codes: string[];
  reasons: string[];
}
interface QaStatus { enabled: boolean; killed?: boolean; totalCapUsd?: string; remainingUsd?: string; committedUsd?: string; txCount?: number; maxTxCount?: number; inFlight?: number; unresolved?: number }
type Outcome =
  | { status: "REFUSED"; reasons: string[] }
  | { status: "BROADCAST_REJECTED"; reason: string }
  | { status: "UNKNOWN"; signature: string | null; note: string }
  | { status: "FAILED_ONCHAIN"; signature: string; err: unknown }
  | { status: "MAINNET_SETTLED"; signature: string; slot: number };

const b64ToBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const bytesToB64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };

export function QaMainnet({ prepared, signTx, walletName, expired }: { prepared: { id: string; expiresAt: number; unsignedTx: string; wallet: string; policy: { canSign: boolean }; qa?: QaPreparedInfo }; signTx?: (tx: VersionedTransaction) => Promise<VersionedTransaction>; walletName?: string; expired: boolean }) {
  const [ack, setAck] = useState(false);
  const checkSigning = useSigningGuard(ack ? prepared.id : undefined);
  const status = useQuery({ queryKey: ["qa-status", prepared.wallet], queryFn: () => api<QaStatus>(`/api/v1/qa/status?wallet=${prepared.wallet}`), refetchInterval: 10_000 });
  const send = useMutation({
    mutationFn: async () => {
      if (!ack || !prepared.policy.canSign || !prepared.qa?.eligible) throw new Error("Review this transaction again.");
      checkSigning(prepared.wallet, prepared.expiresAt);
      if (!signTx) throw new Error("This wallet cannot sign transactions");
      const signed = await signTx(VersionedTransaction.deserialize(b64ToBytes(prepared.unsignedTx)));
      checkSigning(prepared.wallet, prepared.expiresAt);
      const res = await fetch("/api/v1/qa/submit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: prepared.id, signedTx: bytesToB64(signed.serialize()) }) });
      const j = (await res.json()) as { data?: Outcome; error?: { message: string } };
      if (!j.data) throw new Error(j.error?.message ?? `QA submit failed (${res.status})`);
      return j.data;
    },
  });
  const kill = useMutation({ mutationFn: () => fetch("/api/v1/qa/kill", { method: "POST" }).then((r) => r.json()), onSuccess: () => status.refetch() });
  const s = status.data?.data;
  const q = prepared.qa;
  if (!q?.enabled || !s?.enabled) return null;
  const out = send.data;
  return (
    <div className="space-y-2 rounded-md border border-neg/50 bg-neg-soft p-2.5 text-[12px]" data-testid="qa-mainnet">
      <div className="flex flex-wrap items-center gap-2 font-medium text-neg"><AlertTriangle size={14} /> MAINNET QA · real funds <Badge tone="neg">RESTRICTED</Badge>
        <span className="ml-auto text-[11px] font-normal text-fg-2">${s.remainingUsd} of ${s.totalCapUsd} left · {s.txCount}/{s.maxTxCount} tx</span></div>
      {s.killed && <p className="text-neg"><OctagonX size={12} className="mr-1 inline" />Kill switch engaged. No transaction can be sent.</p>}
      <p className="text-fg-2">This transaction moves about <b>${q.notionalUsd ?? "?"}</b> (cap ${q.perTxCapUsd} per transaction, includes a 5% margin). The wallet signs in your own extension.</p>
      {!q.eligible && <ul className="list-disc pl-4 text-fg-2" data-testid="qa-reasons">{q.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      {q.eligible && !out && (
        <>
          <label className="flex items-start gap-2 text-fg-2"><input type="checkbox" className="mt-0.5" checked={ack} onChange={(e) => setAck(e.target.checked)} data-testid="qa-ack" /><span>I authorize this one real-funds transaction (about ${q.notionalUsd}) for wallet {prepared.wallet.slice(0, 4)}…{prepared.wallet.slice(-4)}.</span></label>
          <button disabled={!ack || send.isPending || expired || !prepared.policy.canSign || s.killed} onClick={() => send.mutate()} className="h-10 w-full rounded-md bg-neg text-[13px] font-semibold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40" data-testid="qa-send">
            {send.isPending ? "Waiting for wallet / confirming on mainnet…" : expired ? "Prepared transaction expired: prepare again" : `Sign with ${walletName ?? "wallet"} & broadcast (MAINNET QA)`}
          </button>
        </>
      )}
      {send.error && <p className="text-neg">{(send.error as ApiError).message}</p>}
      {out && (
        <div className="space-y-0.5" data-testid="qa-outcome">
          <div className="flex items-center gap-1.5 font-medium">
            {out.status === "MAINNET_SETTLED" ? <CheckCircle2 size={14} className="text-pos" /> : <AlertTriangle size={14} className="text-warn" />}
            {out.status} {out.status === "MAINNET_SETTLED" && <Badge tone="pos">MAINNET_SETTLED</Badge>}
          </div>
          {"signature" in out && out.signature && <p className="num break-all text-fg-2">Signature {out.signature}</p>}
          {out.status === "UNKNOWN" && <p className="text-warn">{out.note}. The cap stays reserved and further QA transactions are blocked until the owner reconciles it.</p>}
          {out.status === "REFUSED" && <p>{out.reasons.join("; ")}</p>}
          {out.status === "BROADCAST_REJECTED" && <p>{out.reason}</p>}
          {out.status === "MAINNET_SETTLED" && <p className="text-[11px] text-fg-3">Confirmed on mainnet-beta with a readable error-free transaction. Verify the signature on a block explorer before recording evidence.</p>}
        </div>
      )}
      <button onClick={() => kill.mutate()} className="text-[11px] text-neg underline" data-testid="qa-kill">Engage kill switch</button>
    </div>
  );
}
