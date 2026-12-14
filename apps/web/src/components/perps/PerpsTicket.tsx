"use client";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useWallet } from "@solana/wallet-adapter-react";
import { VersionedTransaction } from "@solana/web3.js";
import { AlertTriangle, CheckCircle2, Clock, Lock, XCircle } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { fmtUsd, shortAddr } from "@/lib/format";
import { useApp } from "@/store/app";
import { useNow } from "@/lib/hooks";
import { signatureId, type PerpRequest, type PerpStatus } from "@/lib/perp-request";
import { SwitchToLive, useExecutionTargets, useSigningGuard } from "@/components/trade/ExecutionGuard";
import { Badge, Segmented } from "@/components/ui";

type Asset = "SOL" | "ETH" | "BTC";
export interface TicketMarket {
  asset: Asset;
  markPrice: string | null;
  api: { longBorrowRatePercent: string; shortBorrowRatePercent: string } | null;
  longBorrowRatePerHour: string;
  shortBorrowRatePerHour: string;
  baseFeeBps: string;
  maxRequestExecutionSec: string | null;
  permissions: { allowIncreasePosition: boolean; allowDecreasePosition: boolean };
}
interface Live { enabled: boolean; eligible: boolean; maxCollateralUsd: string; reasons: string[]; ticket?: string; ticketExpiresAt?: number }
interface PreparedBase {
  wallet: string;
  slippageBps: number;
  messageHash: string;
  action: "increase-position" | "decrease-position";
  positionPubkey: string;
  unsignedTx: string | null;
  inspection: { ok: boolean; issues: string[]; instructions: { label: string; allowed: boolean }[] } | null;
  simulation: { ok: boolean; err: unknown; unitsConsumed: number | null } | null;
  keeper: { jupiterSigners: string[]; keeperPresigned: boolean };
  txMetadata: { transactionFeeLamports?: string; accountRentLamports?: string } | null;
  live: Live;
}
interface PreparedOpen extends PreparedBase { quote: Record<string, string> }
interface PreparedClose extends PreparedBase { quote: { side: string; sizeUsd: string; closeFeeUsd: string; borrowFeeUsd: string; priceImpactFeeUsd: string; totalFeeUsd: string; pnlAfterFeesUsd: string; pnlNegative: boolean; pnlAfterFeesPercent: string; receiveUsdc: string } }
interface OpenPosition { positionPubkey: string; side: "long" | "short"; marketMint: string; size: string; collateral: string; entryPrice: string; markPrice: string; liquidationPrice: string; leverage: string; pnlAfterFeesUsd: string }

const LEVERAGES = ["1.5", "2", "3", "5", "10", "20"];
const MARKET_BY_MINT: Record<string, Asset> = { So11111111111111111111111111111111111111112: "SOL", "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": "ETH", "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh": "BTC" };
const b64ToBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const bytesToB64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const Row = ({ k, v }: { k: React.ReactNode; v: React.ReactNode }) => <div className="flex min-w-0 flex-wrap justify-between gap-x-2 py-0.5"><span className="text-fg-3">{k}</span><span className="num text-right">{v}</span></div>;

export const BetaBadge = () => <Badge tone="warn" title="IMPLEMENTED_UNVERIFIED: the signing and submission path is implemented and tested against simulation only; no AXIOR-observed mainnet fill yet.">Beta · unverified</Badge>;

/** Only public request data survives navigation. Poll the original transaction after reconnecting its wallet. */
function RequestStatus({ sub }: { sub: PerpRequest }) {
  const client = useQueryClient();
  const dismiss = useApp((s) => s.dismissPerp);
  const q = useQuery({
    queryKey: ["perp-status", sub.wallet, sub.txid, sub.positionPubkey, sub.action],
    queryFn: () => api<PerpStatus>(`/api/v1/perps/status?${new URLSearchParams({
      txid: sub.txid, wallet: sub.wallet, submittedAt: String(sub.submittedAt), action: sub.action, positionPubkey: sub.positionPubkey,
    })}`),
    refetchInterval: (query) => {
      const status = query.state.data?.data.status;
      if (status === "FILLED" || status === "FAILED" || status === "EXPIRED_UNSEEN") return false;
      return query.state.error || Date.now() - sub.submittedAt > 120_000 ? 30_000 : 3000;
    },
  });
  const st = q.error ? "UNKNOWN" : q.data?.data.status ?? "SUBMITTED_WAITING_FOR_KEEPER";
  useEffect(() => {
    if (st === "FILLED") void client.invalidateQueries({ queryKey: ["perp-positions", sub.wallet] });
  }, [client, st, sub.wallet]);
  const link = <a className="underline" href={`https://solscan.io/tx/${sub.txid}`} target="_blank" rel="noreferrer">{sub.txid.slice(0, 12)}… ↗</a>;
  return (
    <div className={`rounded-md border p-2.5 text-[12px] ${st === "FILLED" ? "border-pos/40" : st === "FAILED" ? "border-neg/40" : "border-warn/40 bg-warn-soft"}`} data-testid="perps-request-status" data-status={st} role="status">
      {st === "SUBMITTED_WAITING_FOR_KEEPER" && <p className="flex items-center gap-1.5 font-medium text-warn"><Clock size={13} />Waiting for keeper confirmation</p>}
      {st === "AWAITING_INDEX" && <p className="text-warn">Confirmed on-chain. Waiting for a matching Jupiter fill.</p>}
      {st === "FILLED" && <p className="flex items-center gap-1.5 font-medium text-pos"><CheckCircle2 size={13} />{sub.action === "decrease-position" ? "Close executed" : "Position increased"} · confirmed on-chain and matched to Jupiter trade history</p>}
      {st === "FAILED" && <p className="flex items-center gap-1.5 font-medium text-neg"><XCircle size={13} />Request failed on-chain. {JSON.stringify(q.data?.data.err)}</p>}
      {st === "EXPIRED_UNSEEN" && <p className="text-warn">No transaction observed by the deadline. Verify in the explorer before trying again.</p>}
      {st === "UNKNOWN" && <p className="text-warn">Confirmation unavailable. Check the explorer before trying again.</p>}
      <div className="mt-1 flex flex-wrap items-center gap-2 text-fg-2">
        <span>{sub.action === "decrease-position" ? "Close" : "Increase"} · {shortAddr(sub.positionPubkey)} · {link}</span>
        {st !== "FILLED" && st !== "FAILED" && <button type="button" onClick={() => void q.refetch()} className="underline">Recheck</button>}
        <button type="button" onClick={() => dismiss(sub.txid)} className="ml-auto underline">Dismiss</button>
      </div>
    </div>
  );
}

function SignAndSubmit({ prepared, summary }: { prepared: PreparedBase; summary: string }) {
  const { signTransaction, wallet, publicKey } = useWallet();
  const mode = useApp((s) => s.mode);
  const targets = useExecutionTargets();
  const readiness = targets.isError ? undefined : targets.data?.data.mainnet.perps;
  const available = prepared.action === "decrease-position" ? readiness?.close : readiness?.open;
  const [ok, setOk] = useState(false);
  const checkSigning = useSigningGuard(available && ok ? prepared.messageHash : undefined);
  const now = useNow();
  const expired = !prepared.live.ticketExpiresAt || now >= prepared.live.ticketExpiresAt;
  const submit = useMutation({
    mutationFn: async () => {
      if (!ok || !available || !prepared.unsignedTx || !prepared.live.eligible || !prepared.live.ticket) throw new Error("Review this request again.");
      if (!signTransaction) throw new Error("This wallet cannot sign transactions");
      checkSigning(prepared.wallet, prepared.live.ticketExpiresAt);
      const signed = await signTransaction(VersionedTransaction.deserialize(b64ToBytes(prepared.unsignedTx)));
      checkSigning(prepared.wallet, prepared.live.ticketExpiresAt);
      const signedTx = bytesToB64(signed.serialize());
      const request: PerpRequest = {
        wallet: prepared.wallet, txid: signatureId(signed.signatures[0]!), action: prepared.action,
        positionPubkey: prepared.positionPubkey, submittedAt: Date.now(),
      };
      useApp.getState().rememberPerp(request);
      try {
        const submitted = await api<{ txid: string }>("/api/v1/perps/submit", {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ticket: prepared.live.ticket, signedTx }),
        });
        if (submitted.data.txid !== request.txid) return "The executor response differed from the signed transaction. Check its status before retrying.";
        return "Request submitted. Check progress under Jupiter Perps positions.";
      } catch (error) {
        if (error instanceof ApiError && ["REFUSED", "RATE_LIMITED", "BROADCAST_DISABLED"].includes(error.code)) {
          useApp.getState().dismissPerp(request.txid);
          throw error;
        }
        return "Submission outcome unknown. Check the transaction under Jupiter Perps positions before retrying.";
      }
    },
  });
  if (submit.data) return <p role="status" className="text-warn">{submit.data}</p>;
  if (mode !== "live") return <SwitchToLive />;
  if (!prepared.live.eligible || !prepared.live.ticket || !available || prepared.wallet !== publicKey?.toBase58()) {
    const reasons = prepared.live.reasons.length ? prepared.live.reasons : [readiness?.reason ?? "Execution status unavailable. Prepare again."];
    return (
      <div className="space-y-1 rounded-md bg-warn-soft p-2.5 text-[12px] text-warn" data-testid="perps-blocked">
        {reasons.map((r) => <p key={r} className="flex gap-1.5"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{r}</p>)}
      </div>
    );
  }
  return (
    <div className="space-y-2 rounded-md border border-brand/40 p-2.5 text-[12px]" data-testid="perps-confirm">
      <label className="flex items-start gap-2 text-fg-2">
        <input type="checkbox" className="mt-0.5" checked={ok} onChange={(e) => setOk(e.target.checked)} data-testid="perps-authorize" />
        <span>{summary} Maximum slippage {prepared.slippageBps} bps. Signing with {shortAddr(prepared.wallet)} can move real funds on mainnet. Jupiter co-signs and executes. Leveraged positions can be liquidated.</span>
      </label>
      <button disabled={!ok || submit.isPending || expired} onClick={() => submit.mutate()} className="min-h-9 w-full rounded-md bg-brand px-2 font-semibold text-white disabled:opacity-40" data-testid="perps-submit">
        {submit.isPending ? "Waiting for wallet and Jupiter…" : expired ? "Request expired. Prepare again." : `Sign with ${wallet?.adapter.name ?? "wallet"} and submit`}
      </button>
      {submit.error && <p className="text-neg">{(submit.error as ApiError).message}</p>}
    </div>
  );
}

function Checks({ d }: { d: PreparedBase }) {
  return (
    <div className="space-y-0.5">
      {d.inspection && <div className="flex items-center gap-1.5">{d.inspection.ok ? <CheckCircle2 size={12} className="text-pos" /> : <XCircle size={12} className="text-neg" />}Allowlist inspection: {[...new Set(d.inspection.instructions.map((i) => i.label))].join(", ")}</div>}
      {d.inspection?.issues.map((x) => <p key={x} className="text-neg">{x}</p>)}
      {d.simulation && <div className="flex items-center gap-1.5">{d.simulation.ok ? <CheckCircle2 size={12} className="text-pos" /> : <XCircle size={12} className="text-neg" />}Mainnet simulation {d.simulation.ok ? `ok · ${d.simulation.unitsConsumed ?? "?"} CU` : `failed: ${JSON.stringify(d.simulation.err)}`}</div>}
      <div className="text-fg-3">Jupiter co-signers: {d.keeper.jupiterSigners.map((s) => shortAddr(s)).join(", ")}{d.keeper.keeperPresigned ? " (keeper pre-signed)" : ""}</div>
    </div>
  );
}

export function PerpsTicket({ markets, market, compact = false }: { markets: TicketMarket[]; market?: Asset; compact?: boolean }) {
  const { publicKey, connected, wallet } = useWallet();
  const mode = useApp((s) => s.mode);
  const address = publicKey?.toBase58();
  const targets = useExecutionTargets();
  const readiness = targets.isError ? undefined : targets.data?.data.mainnet.perps;
  const [selection, setAsset] = useState<Asset>("SOL");
  const asset = market ?? selection;
  const [side, setSide] = useState<"long" | "short">("long");
  const [usdc, setUsdc] = useState("10");
  const [lev, setLev] = useState("2");
  const m = markets.find((x) => x.asset === asset);
  const collateral = Number(usdc);
  const validCollateral = /^\d{1,6}(?:\.\d{1,6})?$/.test(usdc) && collateral >= 10;
  const overCap = readiness && collateral > Number(readiness.maxCollateralUsd);
  const gross = validCollateral ? collateral * Number(lev) : null;
  const prep = useMutation({
    mutationFn: () => api<PreparedOpen>("/api/v1/perps/prepare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ walletAddress: publicKey!.toBase58(), asset, inputToken: "USDC", inputTokenAmount: String(Math.round(collateral * 1e6)), side, leverage: lev, maxSlippageBps: String(Math.min(100, targets.data?.data.mainnet.maxSlippageBps ?? 100)) }) }),
  });
  useEffect(() => { prep.reset(); }, [asset, side, usdc, lev, address, connected, mode, wallet?.adapter]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = prep.data?.data;
  const borrowApi = m?.api ? (side === "long" ? m.api.longBorrowRatePercent : m.api.shortBorrowRatePercent) : null;
  return (
    <div className="space-y-2 text-[12px]" data-testid="perps-ticket">
      <div className={compact ? "grid min-w-0 grid-cols-1 gap-3" : "grid grid-cols-1 gap-2 md:grid-cols-2"}>
        {!market && <Segmented label="Market" value={asset} onChange={setAsset} options={(["SOL", "ETH", "BTC"] as const).map((a) => ({ value: a, label: `${a}-PERP` }))} />}
        <Segmented label="Side" value={side} onChange={setSide} options={[{ value: "long", label: "Long" }, { value: "short", label: "Short" }]} />
        <label className="block text-fg-3">Collateral (USDC, min $10)
          <input aria-label="Collateral (USDC)" className="num mt-1 h-8 w-full rounded-md border border-line bg-bg px-2 text-fg" value={usdc} onChange={(e) => setUsdc(e.target.value.trim())} inputMode="decimal" data-testid="perps-collateral" />
        </label>
        <div className="text-fg-3">Leverage
          <div className="mt-1"><Segmented label="Leverage" value={lev} onChange={setLev} options={LEVERAGES.map((l) => ({ value: l, label: `${l}×` }))} /></div>
        </div>
      </div>
      {m && (
        <div className={compact ? "grid grid-cols-1 rounded-md border border-line p-2" : "grid grid-cols-1 gap-x-4 rounded-md border border-line p-2 sm:grid-cols-2"} data-testid="perps-market-data">
          <Row k="Mark (Jupiter)" v={m.markPrice ? fmtUsd(Number(m.markPrice)) : "—"} />
          <Row k={`${side === "long" ? "Long" : "Short"} borrow (Jupiter)`} v={borrowApi ? `${borrowApi}%/h` : "—"} />
          <Row k="Open fee (base)" v={`${(Number(m.baseFeeBps) / 100).toFixed(2)}%`} />

        </div>
      )}
      <div className="rounded-md bg-raised px-3 py-2" data-testid="perps-exposure">
        <Row k="USDC collateral" v={validCollateral ? fmtUsd(collateral) : "—"} />
        <Row k="Gross exposure before fees" v={gross == null ? "—" : <strong className="text-fg">{fmtUsd(gross)}</strong>} />
        <p className="mt-1 text-[11px] text-fg-3">The cap applies to collateral per increase. Borrow charges accrue on the full position.</p>
      </div>
      {!validCollateral && <p className="text-neg">{collateral < 10 ? "Collateral must be at least $10." : "Enter a USDC amount with up to six decimal places."}</p>}
      {overCap && <p className="text-neg">Above the ${readiness.maxCollateralUsd} collateral limit.</p>}
      {mode === "demo" && <SwitchToLive />}
      {mode === "live" && <p className={readiness?.open ? "text-warn" : "text-fg-2"} data-testid="perps-readiness">{targets.isLoading ? "Checking execution status…" : readiness?.open ? "Mainnet · Real funds. Review and sign in your wallet. You can lose all collateral." : readiness?.reason ?? "Execution status unavailable. Signing is disabled."}</p>}
      {m && !m.permissions.allowIncreasePosition && <p className="text-neg">Jupiter has paused opening positions on this market.</p>}
      <button data-testid="perps-prepare-btn" disabled={mode !== "live" || !connected || !publicKey || prep.isPending || !validCollateral || overCap || !m?.permissions.allowIncreasePosition} onClick={() => prep.mutate()} className="min-h-10 w-full rounded-md bg-brand px-3 font-semibold text-white disabled:opacity-50">
        {prep.isPending ? "Building with Jupiter, inspecting & simulating…" : `${readiness?.open ? "Prepare" : "Simulate"} ${side} ${asset} ${lev}× · $${validCollateral ? collateral : "—"} collateral`}
      </button>
      {!publicKey && <p className="flex items-center gap-1.5 text-fg-3"><Lock size={12} />Connect a Solana wallet. Jupiter builds requests only for wallets that hold the USDC collateral on mainnet.</p>}
      {prep.error && <p className="text-neg">{(prep.error as ApiError).message}</p>}
      {d && mode === "live" && d.wallet === address && (
        <div className="space-y-2 rounded-md border border-line p-2.5" data-testid="perps-prepared">
          <div className="flex items-center gap-2 font-medium text-fg-2">Jupiter quote <Badge tone="warn">Quote preview</Badge></div>
          <div className={compact ? "grid grid-cols-1" : "grid gap-x-4 md:grid-cols-2"}>
            <Row k="Entry price" v={fmtUsd(Number(d.quote.entryPriceUsd))} />
            <Row k="Resulting gross exposure" v={fmtUsd(Number(d.quote.sizeUsd))} />
            <Row k="Collateral" v={fmtUsd(Number(d.quote.collateralUsd))} />
            <Row k="Leverage" v={`${d.quote.leverage}×`} />
            <Row k="Liquidation price" v={<span className="text-neg" data-testid="perps-liq">{fmtUsd(Number(d.quote.liquidationPriceUsd))}</span>} />
            <Row k="Open fee" v={fmtUsd(Number(d.quote.openFeeUsd), { dp: 4 })} />
            <Row k="Price impact fee" v={`${fmtUsd(Number(d.quote.priceImpactFeeUsd), { dp: 4 })} (${d.quote.priceImpactFeeBps} bps)`} />
            <Row k="Borrow rate (Jupiter)" v={borrowApi ? `${borrowApi}%/h on size` : "—"} />
          </div>
          <Checks d={d} />
          <SignAndSubmit key={d.messageHash} prepared={d} summary={`Add ${usdc} USDC to a ${d.quote.side} ${asset} position. Resulting exposure ${fmtUsd(Number(d.quote.sizeUsd))} at ${d.quote.leverage}×, liquidation at ${fmtUsd(Number(d.quote.liquidationPriceUsd))}, open fee ${fmtUsd(Number(d.quote.openFeeUsd), { dp: 4 })}, borrow ${borrowApi ?? "?"}%/h.`} />
        </div>
      )}
      {m && <p className="text-[11px] text-fg-3">Keeper deadline {m.maxRequestExecutionSec ?? "?"} s. {readiness ? `Collateral cap $${readiness.maxCollateralUsd} per increase. Leverage limit ${readiness.maxLeverage}×.` : ""}</p>}
    </div>
  );
}

function ClosePosition({ p }: { p: OpenPosition }) {
  const { publicKey, connected, wallet } = useWallet();
  const address = publicKey?.toBase58();
  const mode = useApp((s) => s.mode);
  const targets = useExecutionTargets();
  const prep = useMutation({ mutationFn: () => api<PreparedClose>("/api/v1/perps/close", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ walletAddress: publicKey!.toBase58(), positionPubkey: p.positionPubkey, maxSlippageBps: String(Math.min(200, targets.data?.data.mainnet.maxSlippageBps ?? 200)) }) }) });
  useEffect(() => { prep.reset(); }, [address, connected, mode, wallet?.adapter, p.positionPubkey]);
  const d = prep.data?.data;
  if (mode !== "live") return <SwitchToLive />;
  return (
    <div className="space-y-2">
      <button onClick={() => prep.mutate()} disabled={!connected || !address || prep.isPending} className="h-7 rounded-md border border-line px-2 hover:bg-hover disabled:opacity-50" data-testid="perps-close-btn">{prep.isPending ? "Preparing close…" : "Close position"}</button>
      {prep.error && <p className="text-neg">{(prep.error as ApiError).message}</p>}
      {d && d.wallet === address && (
        <div className="space-y-1 rounded-md border border-line p-2.5" data-testid="perps-close-prepared">
          <Row k="Close size" v={fmtUsd(Number(d.quote.sizeUsd))} />
          <Row k="Fees (close + borrow + impact)" v={fmtUsd(Number(d.quote.totalFeeUsd), { dp: 4 })} />
          <Row k="PnL after fees" v={<span className={d.quote.pnlNegative ? "text-neg" : "text-pos"}>{d.quote.pnlNegative ? "-" : ""}{fmtUsd(Number(d.quote.pnlAfterFeesUsd))} ({d.quote.pnlAfterFeesPercent}%)</span>} />
          <Row k="You receive (USDC)" v={fmtUsd(Number(d.quote.receiveUsdc))} />
          <Checks d={d} />
          <SignAndSubmit key={d.messageHash} prepared={d} summary={`Close the entire ${p.side} position ${shortAddr(p.positionPubkey)} and receive about ${fmtUsd(Number(d.quote.receiveUsdc))} USDC.`} />
        </div>
      )}
    </div>
  );
}

export function PerpsPositions() {
  const { publicKey } = useWallet();
  const w = publicKey?.toBase58();
  const pending = useApp((s) => s.perpRequests);
  const q = useQuery({ queryKey: ["perp-positions", w], enabled: !!w, queryFn: () => api<{ positions: OpenPosition[]; unreadableCount: number; fetchedAt: number }>(`/api/v1/perps/positions?wallet=${w}`), refetchInterval: 15_000 });
  if (!w) return <p className="text-[12px] text-fg-3">Connect a wallet to see and close your Jupiter Perps positions.</p>;
  const ps = q.data?.data.positions ?? [];
  const unreadable = q.data?.data.unreadableCount;
  return (
    <div className="space-y-2 text-[12px]" data-testid="perps-positions">
      {pending.filter((r) => r.wallet === w).map((r) => <RequestStatus key={r.txid} sub={r} />)}
      {q.isLoading ? <p className="text-fg-3">Loading positions…</p> : q.error || unreadable !== 0 ? (
        <div role="alert" className="space-y-1 rounded-md border border-warn/40 bg-warn-soft p-2.5 text-warn" data-testid="perps-positions-warning">
          <p>{q.error || !unreadable ? "Could not verify your open positions." : `Incomplete position list. AXIOR could not verify ${unreadable} ${unreadable === 1 ? "record" : "records"}.`} You may still have live exposure.</p>
          <a href="https://jup.ag/perps" target="_blank" rel="noreferrer" className="underline">Check and manage positions on Jupiter ↗</a>
          <button type="button" onClick={() => void q.refetch()} disabled={q.isFetching} className="ml-3 underline disabled:opacity-50">Retry</button>
        </div>
      ) : ps.length === 0 && <p className="text-fg-3">No open Jupiter Perps positions for {shortAddr(w)}.</p>}
      {!q.error && ps.map((p) => (
        <div key={p.positionPubkey} className="rounded-md border border-line p-2.5">
          <div className="mb-1 flex flex-wrap items-center gap-2 font-medium">{MARKET_BY_MINT[p.marketMint] ?? "?"}-PERP <Badge tone={p.side === "long" ? "pos" : "neg"}>{p.side}</Badge> {p.leverage}× <span className="text-fg-3">{shortAddr(p.positionPubkey)}</span></div>
          <div className="grid gap-x-4 md:grid-cols-3">
            <Row k="Size" v={fmtUsd(Number(p.size))} /><Row k="Collateral" v={fmtUsd(Number(p.collateral))} /><Row k="Entry / mark" v={`${fmtUsd(Number(p.entryPrice))} / ${fmtUsd(Number(p.markPrice))}`} />
            <Row k="Liquidation" v={fmtUsd(Number(p.liquidationPrice))} /><Row k="PnL after fees" v={<span className={Number(p.pnlAfterFeesUsd) < 0 ? "text-neg" : "text-pos"}>{fmtUsd(Number(p.pnlAfterFeesUsd))}</span>} />
          </div>
          <ClosePosition key={`${p.size}:${p.collateral}:${p.side}`} p={p} />
        </div>
      ))}
    </div>
  );
}
