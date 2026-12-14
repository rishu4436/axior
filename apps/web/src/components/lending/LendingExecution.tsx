"use client";
import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useNow } from "@/lib/hooks";
import { SwitchToLive, useExecutionTargets, useSigningGuard } from "@/components/trade/ExecutionGuard";
import { useWallet } from "@solana/wallet-adapter-react";
import { VersionedTransaction } from "@solana/web3.js";
import { AlertTriangle, CheckCircle2, Lock, ShieldCheck, XCircle } from "lucide-react";
import { Dec } from "@axior/financial-engine";
import { api, ApiError } from "@/lib/api";
import { shortAddr } from "@/lib/format";
import { useApp, type LendingReceipt } from "@/store/app";
import { Badge, Segmented } from "@/components/ui";
import { QaMainnet, type QaPreparedInfo } from "@/components/trade/QaMainnet";
import { feeEstimateLamports } from "@/lib/network-fee";
import { solscanTx, type LiveInfo } from "@/components/trade/LiveExecution";

type Target = "mainnet" | "fork";
export type LendingActionReq =
  | { kind: "earn-deposit" | "earn-withdraw"; asset: string; amount: string }
  | { kind: "borrow-operate"; vaultId: number; positionId: number; colAmount: string; debtAmount: string; colMax?: boolean; debtMax?: boolean };
interface Prepared {
  id: string; target: Target; wallet: string; description: string; nftId: number | null; messageHash: string; unsignedTx: string; expiresAt: number;
  inspection: { ok: boolean; signers: string[]; instructions: { index: number; programId: string; program: string; kind: string; fields: Record<string, string> }[]; lookupTables: { address: string; verified: boolean }[]; authorityChanges: { instruction: number; kind: string; account: string }[]; transfers: { instruction: number; asset: string; amountAtomic: string; to: string }[]; findings: { severity: string; code: string; message: string }[]; accounts: unknown[] };
  simulation: { ok: boolean; err: unknown; unitsConsumed: number | null; diffs: { account: string; kind: string; mint?: string; delta: string }[]; logsTail: string[] };
  policy: { canSign: boolean; reasons: string[] };
  qa?: QaPreparedInfo;
  live?: LiveInfo;
}
interface SubmitResult { signature: string; timeline: { stage: string; at: number; note?: string }[]; confirmation: { status: string }; receipt: (LendingReceipt & { err: unknown }) | null }

const b64ToBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const bytesToB64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const Row = ({ k, v }: { k: React.ReactNode; v: React.ReactNode }) => <div className="flex items-center justify-between gap-3 py-0.5 text-[12px]"><span className="text-fg-3">{k}</span><span className="num text-right text-fg-2">{v}</span></div>;

/** Keep position selection and transaction preparation on the same network. */
export function useLendingTarget() {
  const targets = useExecutionTargets();
  const forkOk = !targets.isError && !!targets.data?.data.fork.available;
  const [target, setTarget] = useState<Target>("mainnet");
  useEffect(() => { if (forkOk) setTarget("fork"); }, [forkOk]);
  return { target, setTarget, targets };
}

/** Generic prepare → inspect → simulate → authorize → sign → submit → receipt for lending operations. */
export function LendingExecution({ action, ready, tokens, network }: { network: ReturnType<typeof useLendingTarget>; action: LendingActionReq | null; ready: boolean; tokens: Record<string, { symbol: string; decimals: number | null }> }) {
  const { publicKey, connected, signTransaction, wallet } = useWallet();
  const addLendingReceipt = useApp((s) => s.addLendingReceipt);
  const mode = useApp((s) => s.mode);
  const address = publicKey?.toBase58();
  const { target, setTarget, targets } = network;
  const now = useNow();
  const forkOk = !targets.isError && !!targets.data?.data.fork.available;
  const liveOn = !targets.isError && !!targets.data?.data.mainnet.sign;
  const [authorized, setAuthorized] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);
  const key = JSON.stringify(action);
  const prep = useMutation({
    mutationFn: () => api<Prepared>("/api/v1/lending/prepare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ target, wallet: publicKey?.toBase58(), action }) }),
    onMutate: () => { setAuthorized(false); setSignError(null); submit.reset(); },
  });
  const checkSigning = useSigningGuard(JSON.stringify([prep.data?.data.id, key, target, target === "fork" ? forkOk : liveOn, authorized]));
  const submit = useMutation({
    mutationFn: async () => {
      const p = prep.data!.data;
      if (!authorized || !p.policy.canSign || p.target !== target || (target === "mainnet" ? !liveOn || !p.live?.ticket : !forkOk)) throw new Error("Review this transaction again.");
      checkSigning(p.wallet, p.expiresAt);
      if (!signTransaction) throw new Error("This wallet cannot sign transactions");
      let signed: VersionedTransaction;
      try {
        signed = await signTransaction(VersionedTransaction.deserialize(b64ToBytes(p.unsignedTx)));
      } catch (e) {
        setSignError((e as Error).message || "Signature request rejected");
        throw e;
      }
      checkSigning(p.wallet, p.expiresAt);
      return api<SubmitResult>("/api/v1/execution/submit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(p.target === "mainnet" ? { ticket: p.live?.ticket, signedTx: bytesToB64(signed.serialize()) } : { id: p.id, signedTx: bytesToB64(signed.serialize()) }) });
    },
    onSuccess: (r) => { const rc = r.data.receipt; if (rc && !rc.err) addLendingReceipt(rc); },
  });
  useEffect(() => { prep.reset(); submit.reset(); setAuthorized(false); }, [key, target, address, connected, mode, wallet?.adapter]); // eslint-disable-line react-hooks/exhaustive-deps

  const fmt = (mint: string | undefined, atomic: string) => {
    const t = mint ? tokens[mint] : undefined;
    if (!t || t.decimals == null) return `${atomic} atomic${t ? ` ${t.symbol}` : ""}`;
    return `${Dec.fromAtomic(BigInt(atomic), t.decimals).toString(Math.min(t.decimals, 6))} ${t.symbol}`;
  };
  if (mode !== "live") return <SwitchToLive />;
  if (!connected || !publicKey) return <p className="rounded-md bg-brand-soft p-2.5 text-[12px] text-brand-fg">Connect a Solana wallet to prepare and simulate this operation against your own account. AXIOR never takes custody.</p>;
  const p = prep.data?.data;
  const r = submit.data?.data;
  const expired = p ? now >= p.expiresAt : false;
  return (
    <div className="space-y-2.5" data-testid="lending-execution">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-fg-3">Execution target</span>
        <Segmented label="Execution target" value={target} onChange={setTarget} options={[{ value: "mainnet", label: liveOn ? "Mainnet · live" : "Mainnet · simulate" }, ...(forkOk ? [{ value: "fork" as const, label: "Local fork" }] : [])]} />
      </div>
      {target === "mainnet" && liveOn && <p className="rounded-md bg-warn-soft p-2 text-[11px] text-warn" data-testid="lending-live-warning">Real funds on Solana mainnet (Jupiter Lend). You sign in your own wallet; AXIOR never holds keys. Inspected and simulated before signing; limited to ${targets.data?.data.mainnet?.maxTxUsd ?? "100"} per transaction. Borrowing can be liquidated if collateral value falls.</p>}
      {target === "fork" && <p className="rounded-md bg-warn-soft p-2 text-[11px] text-warn">Local Surfpool fork of mainnet-beta. Results are labelled FORK and never count as mainnet settlement.</p>}
      <button disabled={!ready || !action || (target === "fork" && !forkOk) || prep.isPending || submit.isPending} onClick={() => prep.mutate()} className="h-9 w-full rounded-md bg-brand text-[12px] font-semibold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40" data-testid="lending-prepare">
        {prep.isPending ? "Preparing, inspecting & simulating…" : target === "fork" ? "Prepare & simulate on local fork" : "Prepare & simulate on mainnet"}
      </button>
      {prep.error && <p className="text-[12px] text-neg">{(prep.error as ApiError).message}</p>}
      {p && (
        <div className="space-y-1.5 rounded-md border border-line p-2.5 text-[12px]" data-testid="lending-inspection">
          <p className="text-fg-2">{p.description}</p>
          <div className="flex items-center gap-1.5 font-medium">{p.inspection.ok ? <ShieldCheck size={14} className="text-pos" /> : <XCircle size={14} className="text-neg" />} Inspection {p.inspection.ok ? "passed" : "blocked"}<span className="ml-auto text-[10px] text-fg-3" title={p.messageHash}>msg {p.messageHash.slice(0, 10)}…</span></div>
          <Row k="Signer / fee payer" v={p.inspection.signers.map((a) => shortAddr(a)).join(", ")} />
          <Row k="Programs" v={[...new Set(p.inspection.instructions.map((i) => i.program))].join(" · ")} />
          <Row k="Lookup tables" v={p.inspection.lookupTables.length ? p.inspection.lookupTables.map((t) => `${shortAddr(t.address)} ${t.verified ? "✓" : "✗"}`).join(", ") : "None"} />
          <Row k="Authority changes" v={p.inspection.authorityChanges.length ? p.inspection.authorityChanges.map((a) => `#${a.instruction} ${a.kind}`).join("; ") : "None"} />
          {p.inspection.findings.filter((f) => f.severity !== "info").map((f) => <p key={f.code + f.message} className={f.severity === "block" ? "text-neg" : "text-warn"}>{f.message}</p>)}
          <div className="flex items-center gap-1.5 border-t border-line pt-1.5 font-medium">{p.simulation.ok ? <CheckCircle2 size={14} className="text-pos" /> : <XCircle size={14} className="text-neg" />} {p.target === "fork" ? "Fork" : "Mainnet"} simulation {p.simulation.ok ? "succeeded" : "failed"}</div>
          <Row k="Compute units" v={p.simulation.unitsConsumed?.toLocaleString() ?? "—"} />
          {p.simulation.ok && p.simulation.diffs.filter((d) => d.delta !== "0").map((d) => <Row key={d.account} k={d.kind === "lamports" ? "SOL change (wallet)" : `${tokens[d.mint ?? ""]?.symbol ?? "Token"} change`} v={<span className={d.delta.startsWith("-") ? "text-neg" : "text-pos"}>{d.kind === "lamports" ? Dec.fromAtomic(BigInt(d.delta), 9).toString(9) : fmt(d.mint, d.delta)}</span>} />)}
          {!p.simulation.ok && <p className="break-all text-neg">{JSON.stringify(p.simulation.err)}</p>}
          {p.simulation.logsTail.length > 0 && <details><summary className="cursor-pointer text-fg-3">Program logs (tail)</summary><pre className="num mt-1 max-h-40 overflow-auto whitespace-pre-wrap text-[10px] text-fg-3">{p.simulation.logsTail.join("\n")}</pre></details>}
        </div>
      )}
      {p && !p.policy.canSign && <div className="space-y-1 rounded-md bg-warn-soft p-2.5 text-[12px] text-warn">{p.policy.reasons.map((x) => <p key={x} className="flex gap-1.5"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{x}</p>)}</div>}
      {p && p.wallet === address && p.target === target && p.policy.canSign && (p.target === "fork" ? forkOk : liveOn && !!p.live?.ticket) && !r && (
        <div className="space-y-2 rounded-md border border-brand/40 p-2.5">
          <label className="flex items-start gap-2 text-[12px] text-fg-2"><input type="checkbox" className="mt-0.5" checked={authorized} onChange={(e) => setAuthorized(e.target.checked)} data-testid="lending-authorize" /><span>I reviewed this operation ({p.description}); network fee ≈ {Dec.fromAtomic(feeEstimateLamports(p.inspection), 9).toString(9)} SOL; signer {shortAddr(p.wallet)} only.{p.target === "mainnet" ? ` Value ≈ $${p.live?.notionalUsd ?? "?"} (limit $${p.live?.maxTxUsd ?? "?"}). This uses real funds on mainnet.` : ""}</span></label>
          <button disabled={!authorized || submit.isPending || expired} onClick={() => submit.mutate()} className="h-9 w-full rounded-md bg-brand text-[12px] font-semibold text-white hover:brightness-110 disabled:opacity-40" data-testid="lending-sign">
            {submit.isPending ? (p.target === "mainnet" ? "Waiting for wallet / confirming on mainnet…" : "Waiting for wallet / confirming on fork…") : expired ? "Prepared transaction expired: prepare again" : p.target === "mainnet" ? `Sign with ${wallet?.adapter.name ?? "wallet"} & submit to mainnet` : `Sign with ${wallet?.adapter.name ?? "wallet"} & execute on fork`}
          </button>
        </div>
      )}
      {submit.error && <p className="text-[12px] text-neg">{signError ?? (submit.error as ApiError).message}</p>}
      {r?.receipt && !!r.receipt.err && (
        <p className="rounded-md bg-neg-soft p-2 text-[12px] text-neg" role="alert">
          Operation failed on-chain. Network fee {r.receipt.feeLamports} lamports. Signature {r.receipt.signature.slice(0, 12)}…
        </p>
      )}
      {r?.receipt && !r.receipt.err && (
        <div className="space-y-0.5 rounded-md border border-pos/40 p-2.5 text-[12px]" data-testid="lending-receipt">
          <div className="mb-1 flex items-center gap-1.5 font-medium"><CheckCircle2 size={14} className="text-pos" />Receipt {r.receipt.classification === "MAINNET_SETTLED" ? <Badge tone="pos">MAINNET · settled</Badge> : r.receipt.classification === "FORK" ? <Badge tone="warn">FORK · local Surfpool</Badge> : <Badge tone="neg">{String(r.receipt.classification)}</Badge>}</div>
          <Row k="Signature" v={r.receipt.classification === "MAINNET_SETTLED" ? <a href={solscanTx(r.receipt.signature)} target="_blank" rel="noreferrer" className="underline" title={r.receipt.signature} data-testid="lending-receipt-signature">{r.receipt.signature.slice(0, 12)}… ↗</a> : <span title={r.receipt.signature} data-testid="lending-receipt-signature">{r.receipt.signature.slice(0, 12)}…</span>} />
          <Row k="Slot" v={r.receipt.slot.toLocaleString()} />
          {r.receipt.nftId != null && <Row k="Position" v={`#${r.receipt.nftId}`} />}
          {r.receipt.tokenDeltas.map((d) => <Row key={d.mint} k={`${tokens[d.mint]?.symbol ?? shortAddr(d.mint)} change`} v={fmt(d.mint, d.delta)} />)}
          <Row k="Network fee" v={`${r.receipt.feeLamports} lamports`} />
          <p className="pt-1 text-[10px] text-fg-3">{r.receipt.classification === "MAINNET_SETTLED" ? "From the confirmed mainnet transaction's pre/post token balances." : "From the confirmed transaction's pre/post token balances on the local fork. Not a mainnet settlement."}</p>
        </div>
      )}
      {p && p.target === "mainnet" && p.qa?.enabled && <QaMainnet key={p.id} prepared={p} signTx={signTransaction} walletName={wallet?.adapter.name} expired={expired} />}
      {r && !r.receipt && <p className="rounded-md bg-warn-soft p-2 text-[12px] text-warn">Submitted <a className="underline" href={solscanTx(r.signature)} target="_blank" rel="noreferrer">{r.signature.slice(0, 12)}…</a>: status {r.confirmation.status}. Check the explorer before trying again.</p>}
      {target === "mainnet" && !p?.qa?.enabled && !liveOn && <button disabled className="flex h-9 w-full items-center justify-center gap-2 rounded-md border border-line text-[12px] text-fg-3"><Lock size={13} /> Mainnet signing & broadcast disabled on this server</button>}
    </div>
  );
}
