"use client";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useWallet } from "@solana/wallet-adapter-react";
import { VersionedTransaction } from "@solana/web3.js";
import { AlertTriangle, CheckCircle2, Circle, Lock, ShieldCheck, XCircle } from "lucide-react";
import type { AssetRecord } from "@axior/asset-registry";
import { Dec } from "@axior/financial-engine";
import { api, ApiError } from "@/lib/api";
import { shortAddr } from "@/lib/format";
import { useApp, type StoredReceipt } from "@/store/app";
import { useWorkspaceCtx } from "@/store/workspace";
import { Badge, Segmented } from "@/components/ui";
import { QaMainnet, type QaPreparedInfo } from "./QaMainnet";

type Target = "mainnet" | "fork";
interface Targets { mainnet: { simulate: boolean; sign: boolean; reason: string; maxTxUsd?: string }; fork: { available: boolean; reason: string; slot?: number } }
interface Finding { severity: "info" | "warn" | "block"; code: string; message: string }
interface Prepared {
  id: string;
  target: Target;
  wallet: string;
  quote: { inAmount: string; outAmount: string; minimumOut: string; slippageBps: number; priceImpactPct: string | null; route: string[] };
  unsignedTx: string;
  messageHash: string;
  inspection: {
    ok: boolean;
    signers: string[];
    instructions: { index: number; program: string; kind: string; fields: Record<string, string> }[];
    lookupTables: { address: string; verified: boolean; frozen: boolean; entriesUsed: number }[];
    transfers: { instruction: number; asset: string; amountAtomic: string; from: string; to: string }[];
    authorityChanges: { instruction: number; kind: string; account: string; newAuthority: string | null }[];
    writableSignerAccounts: string[];
    accounts: unknown[];
    findings: Finding[];
  };
  simulation: { ok: boolean; err: unknown; unitsConsumed: number | null; slot: number | null; diffs: { account: string; kind: string; mint?: string; delta: string; before: string; after: string }[]; logsTail: string[] };
  simulatedOutAtomic: string | null;
  policy: { canSign: boolean; reasons: string[] };
  qa?: QaPreparedInfo;
  live?: LiveInfo;
  unreviewed?: { mint: string; symbol: string; warnings: { code: string; message: string }[] }[];
  expiresAt: number;
}
export interface LiveInfo { enabled: boolean; eligible: boolean; notionalUsd: string | null; maxTxUsd: string; reasons: string[]; ticket?: string; ticketExpiresAt?: number }
interface Receipt extends Omit<StoredReceipt, "inputSymbol" | "outputSymbol" | "inputDecimals" | "outputDecimals"> { err: unknown }
interface SubmitResult { signature: string; timeline: { stage: string; at: number; note?: string }[]; receipt: Receipt | null; confirmation: { status: string } }

const STAGES = ["Quote", "Prepare", "Inspect", "Simulate", "Authorize", "Sign", "Submit", "Confirm", "Reconcile", "Receipt"] as const;
const Row = ({ k, v }: { k: React.ReactNode; v: React.ReactNode }) => (
  <div className="flex items-center justify-between gap-3 py-0.5 text-[12px]"><span className="text-fg-3">{k}</span><span className="num text-right text-fg-2">{v}</span></div>
);
const b64ToBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const bytesToB64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const ui = (atomic: string, dec: number, dp = 6) => Dec.fromAtomic(BigInt(atomic), dec).toString(dp);
/** Network fee estimate from the inspected instructions: 5,000 lamports per signature + compute-budget priority fee. */
export function feeEstimateLamports(insp: { signers: string[]; instructions: { kind: string; fields?: Record<string, string> }[] }): bigint {
  let units = 200_000n, micro = 0n;
  for (const i of insp.instructions) {
    const f = i.fields ?? {};
    if (f.units && /^\d+$/.test(f.units)) units = BigInt(f.units);
    if (f.microLamports && /^\d+$/.test(f.microLamports)) micro = BigInt(f.microLamports);
  }
  return 5000n * BigInt(Math.max(1, insp.signers.length)) + (units * micro + 999_999n) / 1_000_000n;
}
export const solscanTx = (sig: string) => `https://solscan.io/tx/${sig}`;

export function LiveExecution({ input, output, atomic, slippage, quoteReady }: { input: AssetRecord; output: AssetRecord; atomic: bigint; slippage: number; quoteReady: boolean }) {
  const { publicKey, connected, signTransaction, wallet } = useWallet();
  const addReceipt = useApp((s) => s.addReceipt);
  const targets = useQuery({ queryKey: ["exec-targets"], queryFn: () => api<Targets>("/api/v1/execution/targets"), staleTime: 30_000 });
  const forkOk = targets.data?.data.fork.available ?? false;
  const liveOn = targets.data?.data.mainnet.sign ?? false;
  const [target, setTarget] = useState<Target>("mainnet");
  const [authorized, setAuthorized] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);
  useEffect(() => { if (forkOk) setTarget("fork"); }, [forkOk]);

  const prep = useMutation({
    mutationFn: () => api<Prepared>("/api/v1/execution/prepare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ target, inputMint: input.mint, outputMint: output.mint, amount: atomic.toString(), slippageBps: slippage, wallet: publicKey?.toBase58() }) }),
    onMutate: () => { setAuthorized(false); setSignError(null); submit.reset(); },
  });
  const submit = useMutation({
    mutationFn: async () => {
      const p = prep.data!.data;
      if (!signTransaction) throw new Error("This wallet cannot sign transactions");
      const tx = VersionedTransaction.deserialize(b64ToBytes(p.unsignedTx));
      let signed: VersionedTransaction;
      try {
        signed = await signTransaction(tx);
      } catch (e) {
        setSignError((e as Error).message || "Signature request rejected");
        throw e;
      }
      const body = p.target === "mainnet" ? { ticket: p.live?.ticket, signedTx: bytesToB64(signed.serialize()) } : { id: p.id, signedTx: bytesToB64(signed.serialize()) };
      return api<SubmitResult>("/api/v1/execution/submit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    },
    onSuccess: (r) => {
      const rc = r.data.receipt;
      if (rc) addReceipt({ ...rc, inputSymbol: input.symbol, outputSymbol: output.symbol, inputDecimals: input.decimals, outputDecimals: output.decimals });
    },
  });
  // UI-only signal: while the wallet is asked to sign, the assistant hides (wallet dialogs have precedence). Does not affect execution.
  useEffect(() => { useWorkspaceCtx.getState().setWalletDialog("tx-pending", submit.isPending); return () => useWorkspaceCtx.getState().setWalletDialog("tx-pending", false); }, [submit.isPending]);
  // Any change to the order invalidates a prepared transaction.
  useEffect(() => { prep.reset(); submit.reset(); setAuthorized(false); }, [input.mint, output.mint, atomic, slippage, target]); // eslint-disable-line react-hooks/exhaustive-deps

  const p = prep.data?.data;
  const r = submit.data?.data;
  const expired = p ? Date.now() > p.expiresAt : false;
  const done = (s: (typeof STAGES)[number]): "done" | "fail" | "todo" => {
    switch (s) {
      case "Quote": return quoteReady ? "done" : "todo";
      case "Prepare": return p ? "done" : prep.error ? "fail" : "todo";
      case "Inspect": return p ? (p.inspection.ok ? "done" : "fail") : "todo";
      case "Simulate": return p ? (p.simulation.ok ? "done" : "fail") : "todo";
      case "Authorize": return authorized && p?.policy.canSign ? "done" : "todo";
      case "Sign": return r ? "done" : signError ? "fail" : "todo";
      case "Submit": return r ? "done" : submit.error && !signError ? "fail" : "todo";
      case "Confirm": return r ? (r.confirmation.status === "confirmed" || r.confirmation.status === "finalized" ? "done" : "fail") : "todo";
      case "Reconcile": return r?.receipt ? "done" : "todo";
      case "Receipt": return r?.receipt ? (r.receipt.minimumRespected ? "done" : "fail") : "todo";
    }
  };

  if (!connected || !publicKey) return <p className="rounded-md bg-brand-soft p-2.5 text-[12px] text-brand-fg">Connect a Solana wallet to prepare, inspect and simulate this swap against your own account. AXIOR never takes custody.</p>;

  return (
    <div className="space-y-3" data-testid="live-execution">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-fg-3">Execution target</span>
        <Segmented label="Execution target" value={target} onChange={setTarget} options={[{ value: "mainnet", label: liveOn ? "Mainnet · live" : "Mainnet · simulate" }, ...(forkOk ? [{ value: "fork" as const, label: "Local fork" }] : [])]} />
      </div>
      {target === "mainnet" && liveOn && <p className="rounded-md bg-warn-soft p-2 text-[11px] text-warn" data-testid="live-warning">Real funds on Solana mainnet. You sign in your own wallet; AXIOR never holds keys. Every transaction is inspected against the program allowlist and simulated before you can sign, and is limited to ${targets.data?.data.mainnet.maxTxUsd ?? "100"} per transaction. Settled transactions cannot be reversed.</p>}
      {target === "fork" && <p className="rounded-md bg-warn-soft p-2 text-[11px] text-warn">Local Surfpool fork of mainnet-beta. Transactions execute against forked state on this machine only; results are labelled FORK and never count as mainnet settlement.</p>}

      <ol className="grid grid-cols-5 gap-1 text-[10px]" aria-label="Execution lifecycle">
        {STAGES.map((s) => {
          const st = done(s);
          return (
            <li key={s} className={`flex items-center gap-1 rounded px-1 py-0.5 ${st === "done" ? "text-pos" : st === "fail" ? "text-neg" : "text-fg-3"}`} data-stage={s} data-state={st}>
              {st === "done" ? <CheckCircle2 size={11} /> : st === "fail" ? <XCircle size={11} /> : <Circle size={11} />}{s}
            </li>
          );
        })}
      </ol>

      <button disabled={!quoteReady || prep.isPending} onClick={() => prep.mutate()} className="h-10 w-full rounded-md bg-brand text-[13px] font-semibold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40">
        {prep.isPending ? "Preparing, inspecting & simulating…" : target === "fork" ? "Prepare & simulate on local fork" : "Prepare & simulate on mainnet"}
      </button>
      {prep.error && <p className="text-[12px] text-neg">{(prep.error as ApiError).message}</p>}

      {p && (
        <div className="space-y-2 rounded-md border border-line p-2.5 text-[12px]" data-testid="inspection">
          <div className="flex items-center gap-1.5 font-medium">{p.inspection.ok ? <ShieldCheck size={14} className="text-pos" /> : <XCircle size={14} className="text-neg" />} Inspection {p.inspection.ok ? "passed" : "blocked"} <span className="ml-auto text-[10px] text-fg-3" title={p.messageHash}>msg {p.messageHash.slice(0, 10)}…</span></div>
          <Row k="Signer / fee payer" v={p.inspection.signers.map((a) => shortAddr(a)).join(", ")} />
          <Row k="Accounts" v={`${p.inspection.accounts.length} (${p.inspection.lookupTables.reduce((a, t) => a + t.entriesUsed, 0)} via lookup tables)`} />
          <Row k="Lookup tables" v={p.inspection.lookupTables.length ? p.inspection.lookupTables.map((t) => `${shortAddr(t.address)} ${t.verified ? "✓ on-chain" : "✗"}`).join(", ") : "None"} />
          <details>
            <summary className="cursor-pointer text-fg-3">Instructions ({p.inspection.instructions.length})</summary>
            <ul className="mt-1 space-y-0.5 text-[11px]">
              {p.inspection.instructions.map((i) => (
                <li key={i.index} className="flex flex-wrap gap-1"><span className="num text-fg-3">#{i.index}</span><span className="text-fg-2">{i.program}</span><Badge>{i.kind}</Badge>{Object.entries(i.fields).filter(([k]) => ["lamports", "amount", "units", "microLamports"].includes(k)).map(([k, v]) => <span key={k} className="num text-fg-3">{k} {v}</span>)}</li>
              ))}
            </ul>
          </details>
          <Row k="Explicit transfers" v={p.inspection.transfers.length ? p.inspection.transfers.map((t) => `#${t.instruction} ${t.asset} ${t.amountAtomic} → ${shortAddr(t.to)}`).join("; ") : "None outside the route"} />
          <Row k="Authority changes / closes" v={p.inspection.authorityChanges.length ? p.inspection.authorityChanges.map((a) => `#${a.instruction} ${a.kind} ${shortAddr(a.account)}`).join("; ") : "None"} />
          {p.inspection.findings.filter((f) => f.severity !== "info").map((f) => <p key={f.code + f.message} className={f.severity === "block" ? "text-neg" : "text-warn"}>{f.message}</p>)}

          <div className="mt-1 flex items-center gap-1.5 border-t border-line pt-1.5 font-medium">{p.simulation.ok ? <CheckCircle2 size={14} className="text-pos" /> : <XCircle size={14} className="text-neg" />} {p.target === "fork" ? "Fork" : "Mainnet"} simulation {p.simulation.ok ? "succeeded" : "failed"}</div>
          <Row k="Compute units" v={p.simulation.unitsConsumed?.toLocaleString() ?? "—"} />
          {p.simulation.diffs.filter((d) => !(d.kind === "token" && d.delta === "0" && d.mint !== input.mint && d.mint !== output.mint)).map((d) => (
            <Row key={d.account} k={d.kind === "lamports" ? "SOL change (wallet)" : `${d.mint === input.mint ? input.symbol : d.mint === output.mint ? output.symbol : "Token"} change`} v={<span className={BigInt(d.delta) > 0n ? "text-pos" : BigInt(d.delta) < 0n ? "text-neg" : ""}>{d.kind === "lamports" ? ui(d.delta, 9, 9) : ui(d.delta, d.mint === output.mint ? output.decimals : input.decimals)}</span>} />
          ))}
          {p.simulatedOutAtomic && <Row k="Simulated out vs minimum" v={`${ui(p.simulatedOutAtomic, output.decimals)} ≥ ${ui(p.quote.minimumOut, output.decimals)} ${BigInt(p.simulatedOutAtomic) >= BigInt(p.quote.minimumOut) ? "✓" : "✗"}`} />}
          {!p.simulation.ok && <p className="break-all text-neg">{JSON.stringify(p.simulation.err)}</p>}
          {p.simulation.logsTail.length > 0 && <details><summary className="cursor-pointer text-fg-3">Program logs (tail)</summary><pre className="num mt-1 max-h-40 overflow-auto whitespace-pre-wrap text-[10px] text-fg-3">{p.simulation.logsTail.join("\n")}</pre></details>}
        </div>
      )}

      {p && !p.policy.canSign && (
        <div className="space-y-1 rounded-md bg-warn-soft p-2.5 text-[12px] text-warn">
          {p.policy.reasons.map((x) => <p key={x} className="flex gap-1.5"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{x}</p>)}
        </div>
      )}

      {p && (p.unreviewed?.length ?? 0) > 0 && (
        <div className="space-y-1 rounded-md border border-warn/40 bg-warn-soft p-2.5 text-[12px] text-warn" data-testid="ticket-unreviewed-warnings">
          {p.unreviewed!.map((u) => (
            <div key={u.mint}>
              <p className="font-semibold">{u.symbol} is not reviewed by AXIOR</p>
              <ul className="ml-4 list-disc [overflow-wrap:anywhere]">{u.warnings.filter((w) => w.code !== "NOT_REVIEWED").map((w) => <li key={w.code} data-warning={w.code}>{w.message}</li>)}</ul>
            </div>
          ))}
        </div>
      )}

      {p && p.policy.canSign && (p.target === "fork" || !!p.live?.ticket) && !r && (
        <div className="space-y-2 rounded-md border border-brand/40 p-2.5">
          <label className="flex items-start gap-2 text-[12px] text-fg-2">
            <input type="checkbox" className="mt-0.5" checked={authorized} onChange={(e) => setAuthorized(e.target.checked)} data-testid="authorize" />
            <span>I reviewed this transaction: pay {ui(p.quote.inAmount, input.decimals)} {input.symbol}, receive at least {ui(p.quote.minimumOut, output.decimals)} {output.symbol} (quoted {ui(p.quote.outAmount, output.decimals)}, slippage {p.quote.slippageBps} bps), network fee ≈ {ui(feeEstimateLamports(p.inspection).toString(), 9, 9)} SOL, signer {shortAddr(p.wallet)} only.{p.unreviewed?.length ? ` I understand ${p.unreviewed.map((u) => u.symbol).join(", ")} is not reviewed by AXIOR and accept the warnings above.` : ""}{p.target === "mainnet" ? ` Value ≈ $${p.live?.notionalUsd ?? "?"} (limit $${p.live?.maxTxUsd ?? "?"}). This uses real funds on mainnet.` : ""}</span>
          </label>
          <button disabled={!authorized || submit.isPending || expired} onClick={() => submit.mutate()} className="h-10 w-full rounded-md bg-brand text-[13px] font-semibold text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40">
            {submit.isPending ? (p.target === "mainnet" ? "Waiting for wallet / confirming on mainnet…" : "Waiting for wallet / confirming on fork…") : expired ? "Prepared transaction expired: prepare again" : p.target === "mainnet" ? `Sign with ${wallet?.adapter.name ?? "wallet"} & submit to mainnet` : `Sign with ${wallet?.adapter.name ?? "wallet"} & execute on fork`}
          </button>
        </div>
      )}
      {submit.error && <p className="text-[12px] text-neg">{signError ?? (submit.error as ApiError).message}</p>}

      {r?.receipt && (
        <div className="space-y-0.5 rounded-md border border-pos/40 p-2.5 text-[12px]" data-testid="execution-receipt">
          <div className="mb-1 flex items-center gap-1.5 font-medium"><CheckCircle2 size={14} className="text-pos" />Execution receipt {r.receipt.classification === "MAINNET_SETTLED" ? <Badge tone="pos">MAINNET · settled</Badge> : r.receipt.classification === "FORK" ? <Badge tone="warn">FORK · local Surfpool</Badge> : <Badge tone="neg">{String(r.receipt.classification)}</Badge>}</div>
          <Row k="Signature" v={r.receipt.classification === "MAINNET_SETTLED" ? <a href={solscanTx(r.receipt.signature)} target="_blank" rel="noreferrer" className="underline" title={r.receipt.signature} data-testid="receipt-signature">{r.receipt.signature.slice(0, 12)}… ↗</a> : <span title={r.receipt.signature} data-testid="receipt-signature">{r.receipt.signature.slice(0, 12)}…</span>} />
          <Row k="Slot" v={r.receipt.slot.toLocaleString()} />
          <Row k={`Paid (${input.symbol})`} v={ui(r.receipt.actualInAtomic, input.decimals)} />
          <Row k={`Received (${output.symbol})`} v={ui(r.receipt.actualOutAtomic, output.decimals)} />
          <Row k="Quoted / minimum" v={`${ui(r.receipt.quotedOutAtomic, output.decimals)} / ${ui(r.receipt.minimumOutAtomic, output.decimals)}`} />
          <Row k="Shortfall vs quote" v={`${r.receipt.shortfallBps} bps`} />
          <Row k="Network fee" v={`${r.receipt.feeLamports} lamports`} />
          <Row k="Minimum respected" v={r.receipt.minimumRespected ? "Yes" : "No — reconciliation required"} />
          <p className="pt-1 text-[10px] text-fg-3">{r.receipt.classification === "MAINNET_SETTLED" ? "Reconciled from the confirmed mainnet transaction's pre/post balances." : "Reconciled from the confirmed transaction's pre/post balances on the local fork. Not a mainnet settlement."}</p>
        </div>
      )}

      {p && p.target === "mainnet" && p.qa?.enabled && <QaMainnet prepared={p} signTx={signTransaction} walletName={wallet?.adapter.name} expired={expired} />}
      {r && !r.receipt && <p className="rounded-md bg-warn-soft p-2 text-[12px] text-warn" data-testid="execution-unknown">Submitted {r.signature ? <a className="underline" href={solscanTx(r.signature)} target="_blank" rel="noreferrer">{r.signature.slice(0, 12)}…</a> : null}: status {r.confirmation.status}. Check the explorer before trying again; do not resubmit blindly.</p>}
      {target === "mainnet" && !p?.qa?.enabled && !liveOn && (
        <button disabled className="flex h-10 w-full items-center justify-center gap-2 rounded-md border border-line text-[12px] text-fg-3" title="MAINNET_BROADCAST_ENABLED is off on this server">
          <Lock size={13} /> Mainnet signing & broadcast are switched off on this server
        </button>
      )}
    </div>
  );
}
