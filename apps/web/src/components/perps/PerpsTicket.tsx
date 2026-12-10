"use client";
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useWallet } from "@solana/wallet-adapter-react";
import { VersionedTransaction } from "@solana/web3.js";
import { AlertTriangle, CheckCircle2, Clock, Lock, XCircle } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { fmtUsd, shortAddr } from "@/lib/format";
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
interface Submitted { txid: string; action: string; positionPubkey: string; status: string; submittedAt: number }
interface Status { status: "SUBMITTED_WAITING_FOR_KEEPER" | "FILLED" | "FAILED" | "EXPIRED_UNSEEN"; slot: number | null; err: unknown; keeperSigned: boolean | null }
interface OpenPosition { positionPubkey: string; side: "long" | "short"; marketMint: string; size: string; collateral: string; entryPrice: string; markPrice: string; liquidationPrice: string; leverage: string; pnlAfterFeesUsd: string }

const LEVERAGES = ["1.5", "2", "3", "5", "10", "20"];
const MARKET_BY_MINT: Record<string, Asset> = { So11111111111111111111111111111111111111112: "SOL", "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs": "ETH", "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh": "BTC" };
const b64ToBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const bytesToB64 = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const Row = ({ k, v }: { k: React.ReactNode; v: React.ReactNode }) => <div className="flex justify-between gap-3 py-0.5"><span className="text-fg-3">{k}</span><span className="num text-right">{v}</span></div>;

export const BetaBadge = () => <Badge tone="warn" title="IMPLEMENTED_UNVERIFIED: the signing and submission path is implemented and tested against simulation only; no AXIOR-observed mainnet fill yet.">Beta · unverified</Badge>;

/** Polls the on-chain status of a submitted request. Never claims a fill until the keeper-signed transaction is confirmed. */
function RequestStatus({ sub }: { sub: Submitted }) {
  const q = useQuery({
    queryKey: ["perp-status", sub.txid],
    queryFn: () => api<Status>(`/api/v1/perps/status?txid=${sub.txid}&submittedAt=${sub.submittedAt}`),
    refetchInterval: (qq) => (qq.state.data?.data.status === "SUBMITTED_WAITING_FOR_KEEPER" || !qq.state.data ? 3000 : false),
  });
  const st = q.data?.data.status ?? "SUBMITTED_WAITING_FOR_KEEPER";
  const link = <a className="underline" href={`https://solscan.io/tx/${sub.txid}`} target="_blank" rel="noreferrer">{sub.txid.slice(0, 12)}… ↗</a>;
  return (
    <div className={`rounded-md border p-2.5 text-[12px] ${st === "FILLED" ? "border-pos/40" : st === "FAILED" || st === "EXPIRED_UNSEEN" ? "border-neg/40" : "border-warn/40 bg-warn-soft"}`} data-testid="perps-request-status" data-status={st}>
      {st === "SUBMITTED_WAITING_FOR_KEEPER" && <p className="flex items-center gap-1.5 font-medium text-warn"><Clock size={13} />Position request submitted — waiting for keeper</p>}
      {st === "FILLED" && <p className="flex items-center gap-1.5 font-medium text-pos"><CheckCircle2 size={13} />{sub.action === "decrease-position" ? "Close executed" : "Position opened"}: keeper execution confirmed on-chain</p>}
      {st === "FAILED" && <p className="flex items-center gap-1.5 font-medium text-neg"><XCircle size={13} />Request failed on-chain: {JSON.stringify(q.data?.data.err)}</p>}
      {st === "EXPIRED_UNSEEN" && <p className="flex items-center gap-1.5 font-medium text-neg"><XCircle size={13} />Not observed on-chain within the keeper deadline. Check the explorer before trying again.</p>}
      <p className="mt-1 text-fg-3">Transaction {link}{q.data?.data.slot ? ` · slot ${q.data.data.slot.toLocaleString()}` : ""}</p>
    </div>
  );
}

/** Confirm → sign in the user's wallet → submit to Jupiter's execute endpoint. Shared by open and close. */
function SignAndSubmit({ prepared, summary, onDone }: { prepared: PreparedBase; summary: string; onDone?: () => void }) {
  const { signTransaction, wallet } = useWallet();
  const [ok, setOk] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const expired = !!prepared.live.ticketExpiresAt && now > prepared.live.ticketExpiresAt;
  const submit = useMutation({
    mutationFn: async () => {
      if (!signTransaction) throw new Error("This wallet cannot sign transactions");
      const signed = await signTransaction(VersionedTransaction.deserialize(b64ToBytes(prepared.unsignedTx!)));
      return api<Submitted>("/api/v1/perps/submit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ticket: prepared.live.ticket, signedTx: bytesToB64(signed.serialize()) }) });
    },
    onSuccess: () => onDone?.(),
  });
  if (submit.data) return <RequestStatus sub={submit.data.data} />;
  if (!prepared.live.ticket) {
    return (
      <div className="space-y-1 rounded-md bg-warn-soft p-2.5 text-[12px] text-warn" data-testid="perps-blocked">
        {prepared.live.reasons.map((r) => <p key={r} className="flex gap-1.5"><AlertTriangle size={13} className="mt-0.5 shrink-0" />{r}</p>)}
      </div>
    );
  }
  return (
    <div className="space-y-2 rounded-md border border-brand/40 p-2.5 text-[12px]" data-testid="perps-confirm">
      <label className="flex items-start gap-2 text-fg-2">
        <input type="checkbox" className="mt-0.5" checked={ok} onChange={(e) => setOk(e.target.checked)} data-testid="perps-authorize" />
        <span>{summary} You sign in your own wallet; Jupiter&apos;s executor co-signs and its keeper executes. Real funds on mainnet; leveraged positions can be liquidated. Beta: AXIOR has not yet observed a mainnet fill through this path.</span>
      </label>
      <button disabled={!ok || submit.isPending || expired} onClick={() => submit.mutate()} className="h-9 w-full rounded-md bg-brand font-semibold text-white disabled:opacity-40" data-testid="perps-submit">
        {submit.isPending ? "Waiting for wallet / submitting to Jupiter…" : expired ? "Prepared request expired: prepare again" : `Sign with ${wallet?.adapter.name ?? "wallet"} & submit request`}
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

export function PerpsTicket({ markets }: { markets: TicketMarket[] }) {
  const { publicKey } = useWallet();
  const [asset, setAsset] = useState<Asset>("SOL");
  const [side, setSide] = useState<"long" | "short">("long");
  const [usdc, setUsdc] = useState("10");
  const [lev, setLev] = useState("2");
  const m = markets.find((x) => x.asset === asset);
  const collateral = Number(usdc);
  const validCollateral = Number.isFinite(collateral) && collateral >= 10;
  const prep = useMutation({
    mutationFn: () => api<PreparedOpen>("/api/v1/perps/prepare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ walletAddress: publicKey!.toBase58(), asset, inputToken: "USDC", inputTokenAmount: String(Math.round(collateral * 1e6)), side, leverage: lev, maxSlippageBps: "100" }) }),
  });
  useEffect(() => { prep.reset(); }, [asset, side, usdc, lev]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = prep.data?.data;
  const borrowApi = m?.api ? (side === "long" ? m.api.longBorrowRatePercent : m.api.shortBorrowRatePercent) : null;
  return (
    <div className="space-y-2 text-[12px]" data-testid="perps-ticket">
      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
        <Segmented label="Market" value={asset} onChange={setAsset} options={(["SOL", "ETH", "BTC"] as const).map((a) => ({ value: a, label: `${a}-PERP` }))} />
        <Segmented label="Side" value={side} onChange={setSide} options={[{ value: "long", label: "Long" }, { value: "short", label: "Short" }]} />
        <label className="block text-fg-3">Collateral (USDC, min $10)
          <input aria-label="Collateral (USDC)" className="num mt-1 h-8 w-full rounded-md border border-line bg-bg px-2 text-fg" value={usdc} onChange={(e) => setUsdc(e.target.value.trim())} inputMode="decimal" data-testid="perps-collateral" />
        </label>
        <div className="text-fg-3">Leverage
          <div className="mt-1"><Segmented label="Leverage" value={lev} onChange={setLev} options={LEVERAGES.map((l) => ({ value: l, label: `${l}×` }))} /></div>
        </div>
      </div>
      {m && (
        <div className="grid grid-cols-2 gap-x-4 rounded-md border border-line p-2 md:grid-cols-4" data-testid="perps-market-data">
          <Row k="Mark (Jupiter)" v={m.markPrice ? fmtUsd(Number(m.markPrice)) : "—"} />
          <Row k={`${side === "long" ? "Long" : "Short"} borrow (Jupiter)`} v={borrowApi ? `${borrowApi}%/h` : "—"} />
          <Row k="Open fee (base)" v={`${(Number(m.baseFeeBps) / 100).toFixed(2)}%`} />
          <Row k="Size at this leverage" v={validCollateral ? fmtUsd(collateral * Number(lev)) : "—"} />
        </div>
      )}
      {!validCollateral && <p className="text-neg">Collateral must be at least $10.</p>}
      {m && !m.permissions.allowIncreasePosition && <p className="text-neg">Jupiter has paused opening positions on this market.</p>}
      <button data-testid="perps-prepare-btn" disabled={!publicKey || prep.isPending || !validCollateral} onClick={() => prep.mutate()} className="h-9 w-full rounded-md bg-brand px-3 font-semibold text-white disabled:opacity-50">
        {prep.isPending ? "Building with Jupiter, inspecting & simulating…" : `Prepare ${side} ${asset} ${lev}× · $${validCollateral ? collateral : "—"} collateral`}
      </button>
      {!publicKey && <p className="flex items-center gap-1.5 text-fg-3"><Lock size={12} />Connect a Solana wallet. Jupiter builds requests only for wallets that hold the USDC collateral on mainnet.</p>}
      {prep.error && <p className="text-neg">{(prep.error as ApiError).message}</p>}
      {d && (
        <div className="space-y-2 rounded-md border border-line p-2.5" data-testid="perps-prepared">
          <div className="flex items-center gap-2 font-medium text-fg-2">Jupiter quote <Badge tone="warn">Prepared · not submitted</Badge></div>
          <div className="grid gap-x-4 md:grid-cols-2">
            <Row k="Entry price" v={fmtUsd(Number(d.quote.entryPriceUsd))} />
            <Row k="Size" v={fmtUsd(Number(d.quote.sizeUsd))} />
            <Row k="Collateral" v={fmtUsd(Number(d.quote.collateralUsd))} />
            <Row k="Leverage" v={`${d.quote.leverage}×`} />
            <Row k="Liquidation price" v={<span className="text-neg" data-testid="perps-liq">{fmtUsd(Number(d.quote.liquidationPriceUsd))}</span>} />
            <Row k="Open fee" v={fmtUsd(Number(d.quote.openFeeUsd), { dp: 4 })} />
            <Row k="Price impact fee" v={`${fmtUsd(Number(d.quote.priceImpactFeeUsd), { dp: 4 })} (${d.quote.priceImpactFeeBps} bps)`} />
            <Row k="Borrow rate (Jupiter)" v={borrowApi ? `${borrowApi}%/h on size` : "—"} />
          </div>
          <Checks d={d} />
          <SignAndSubmit prepared={d} summary={`Open ${d.quote.side} ${asset}: ${fmtUsd(Number(d.quote.collateralUsd))} collateral, ${d.quote.leverage}× (size ${fmtUsd(Number(d.quote.sizeUsd))}), liquidation at ${fmtUsd(Number(d.quote.liquidationPriceUsd))}, open fee ${fmtUsd(Number(d.quote.openFeeUsd), { dp: 4 })}, borrow ${borrowApi ?? "?"}%/h.`} />
        </div>
      )}
      {m && <p className="text-[11px] text-fg-3">Keeper deadline {m.maxRequestExecutionSec ?? "?"} s. Collateral cap ${d?.live.maxCollateralUsd ?? "100"} per request; AXIOR beta limit 20×.</p>}
    </div>
  );
}

function ClosePosition({ p }: { p: OpenPosition }) {
  const { publicKey } = useWallet();
  const prep = useMutation({ mutationFn: () => api<PreparedClose>("/api/v1/perps/close", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ walletAddress: publicKey!.toBase58(), positionPubkey: p.positionPubkey, maxSlippageBps: "200" }) }) });
  const d = prep.data?.data;
  return (
    <div className="space-y-2">
      <button onClick={() => prep.mutate()} disabled={prep.isPending} className="h-7 rounded-md border border-line px-2 hover:bg-hover disabled:opacity-50" data-testid="perps-close-btn">{prep.isPending ? "Preparing close…" : "Close position"}</button>
      {prep.error && <p className="text-neg">{(prep.error as ApiError).message}</p>}
      {d && (
        <div className="space-y-1 rounded-md border border-line p-2.5" data-testid="perps-close-prepared">
          <Row k="Close size" v={fmtUsd(Number(d.quote.sizeUsd))} />
          <Row k="Fees (close + borrow + impact)" v={fmtUsd(Number(d.quote.totalFeeUsd), { dp: 4 })} />
          <Row k="PnL after fees" v={<span className={d.quote.pnlNegative ? "text-neg" : "text-pos"}>{d.quote.pnlNegative ? "-" : ""}{fmtUsd(Number(d.quote.pnlAfterFeesUsd))} ({d.quote.pnlAfterFeesPercent}%)</span>} />
          <Row k="You receive (USDC)" v={fmtUsd(Number(d.quote.receiveUsdc))} />
          <Checks d={d} />
          <SignAndSubmit prepared={d} summary={`Close the entire ${p.side} position ${shortAddr(p.positionPubkey)} and receive about ${fmtUsd(Number(d.quote.receiveUsdc))} USDC.`} />
        </div>
      )}
    </div>
  );
}

export function PerpsPositions() {
  const { publicKey } = useWallet();
  const w = publicKey?.toBase58();
  const q = useQuery({ queryKey: ["perp-positions", w], enabled: !!w, queryFn: () => api<{ positions: OpenPosition[]; fetchedAt: number }>(`/api/v1/perps/positions?wallet=${w}`), refetchInterval: 15_000 });
  if (!w) return <p className="text-[12px] text-fg-3">Connect a wallet to see and close your Jupiter Perps positions.</p>;
  const ps = q.data?.data.positions ?? [];
  return (
    <div className="space-y-2 text-[12px]" data-testid="perps-positions">
      {q.isLoading ? <p className="text-fg-3">Loading positions…</p> : q.error ? <p className="text-neg">{(q.error as ApiError).message}</p> : ps.length === 0 ? <p className="text-fg-3">No open Jupiter Perps positions for {shortAddr(w)}.</p> : ps.map((p) => (
        <div key={p.positionPubkey} className="rounded-md border border-line p-2.5">
          <div className="mb-1 flex flex-wrap items-center gap-2 font-medium">{MARKET_BY_MINT[p.marketMint] ?? "?"}-PERP <Badge tone={p.side === "long" ? "pos" : "neg"}>{p.side}</Badge> {p.leverage}× <span className="text-fg-3">{shortAddr(p.positionPubkey)}</span></div>
          <div className="grid gap-x-4 md:grid-cols-3">
            <Row k="Size" v={fmtUsd(Number(p.size))} /><Row k="Collateral" v={fmtUsd(Number(p.collateral))} /><Row k="Entry / mark" v={`${fmtUsd(Number(p.entryPrice))} / ${fmtUsd(Number(p.markPrice))}`} />
            <Row k="Liquidation" v={fmtUsd(Number(p.liquidationPrice))} /><Row k="PnL after fees" v={<span className={Number(p.pnlAfterFeesUsd) < 0 ? "text-neg" : "text-pos"}>{fmtUsd(Number(p.pnlAfterFeesUsd))}</span>} />
          </div>
          <ClosePosition p={p} />
        </div>
      ))}
    </div>
  );
}
