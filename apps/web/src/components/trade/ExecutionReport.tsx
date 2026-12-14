"use client";

import { Activity, ShieldCheck, AlertTriangle } from "lucide-react";
import type { Fill } from "@axior/paper-trading";
import { Dec } from "@axior/financial-engine";
import { Badge } from "@/components/ui";
import { fmtUsd } from "@/lib/format";
import { paperSpotQuality, spotQuality } from "@/lib/spot-quality";
import type { StoredReceipt } from "@/store/app";

const timestamp = (at: number) => Number.isFinite(at) && at > 0 && at < 8.64e15
  ? new Date(at).toISOString().replace("T", " ").slice(0, 19) + " UTC" : "Time unavailable";
const money = (n: Dec) => fmtUsd(n.toNumber(), { dp: n.abs().lt("0.01") ? 8 : 4 });
const rate = (n: Dec) => n.isPositive() && n.lt("0.0000000001") ? n.toString() : n.round(10).toString();
const bps = (n: Dec) => `${n.isPositive() ? "+" : ""}${n.toString(2)} bps`;
const costTone = (n: Dec) => n.isNegative() ? "text-pos" : n.isPositive() ? "text-warn" : "text-fg";
const cg = <a className="font-medium text-brand-fg hover:underline" target="_blank" rel="noreferrer" href="https://www.coingecko.com/en/api/">CoinGecko</a>;

function Metric({ label, children, className = "text-fg" }: { label: string; children: React.ReactNode; className?: string }) {
  return <div className="min-w-0"><dt className="text-[11px] text-fg-3">{label}</dt><dd className={`num mt-0.5 font-medium [overflow-wrap:anywhere] ${className}`}>{children}</dd></div>;
}

/** A local comparison to the mark captured when preparation began. Only wallet deltas determine actual execution. */
export function SwapReport({ receipt: r }: { receipt: StoredReceipt }) {
  const q = spotQuality(r);
  const b = r.benchmark;
  const ref = q.reference;
  const mainnet = r.classification === "MAINNET_SETTLED";
  const unavailable = b?.reason === "STALE" ? "The reference was stale or incorrectly dated."
    : b?.reason === "UNSUPPORTED" ? "No verified reference for this pair."
    : "No timestamped price was saved for this swap.";
  return (
    <section className="space-y-3 rounded-lg border border-line bg-bg/60 p-3 text-[12px]" data-testid="execution-receipt">
      <div className="flex flex-wrap items-center justify-between gap-1.5 font-semibold">
        <span className="flex items-center gap-1.5"><Activity className="text-brand-fg" size={15} /> Execution receipt</span>
        <Badge tone={mainnet ? "pos" : "warn"}>{mainnet ? "MAINNET · settled" : "FORK · local Surfpool"}</Badge>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-fg-3">
        <span>Slot {r.slot.toLocaleString()}</span>
        {mainnet ? <a href={`https://solscan.io/tx/${r.signature}`} className="num underline" target="_blank" rel="noreferrer" title={r.signature} data-testid="receipt-signature">{r.signature.slice(0, 12)}… ↗</a>
          : <span className="num" title={r.signature} data-testid="receipt-signature">{r.signature.slice(0, 12)}…</span>}
      </div>
      <dl className="grid grid-cols-2 gap-x-2 gap-y-2 border-t border-line pt-2">
        <Metric label="Paid">{q.input.toString()} {r.inputSymbol}</Metric>
        <Metric label="Received">{q.output.toString()} {r.outputSymbol}</Metric>
        <Metric label="Jupiter quote">{q.quoted.toString()} {r.outputSymbol}</Metric>
        <Metric label="Minimum output">{q.min.toString()} {r.outputSymbol}</Metric>
        <Metric label="Output shortfall">{r.shortfallBps} bps</Metric>
        <Metric label="Network fee">{q.fee.toString()} SOL</Metric>
      </dl>
      <p className={`flex items-center gap-1.5 text-[11px] ${r.minimumRespected ? "text-pos" : "text-neg"}`}>
        {r.minimumRespected ? <><ShieldCheck size={13} /> Minimum respected</> : <><AlertTriangle size={13} /> Below minimum · review settlement</>}
      </p>
      <div className="space-y-2 border-t border-line pt-2" data-testid="swap-benchmark">
        <p className="font-medium">Execution quality{ref && <> · {cg}</>}</p>
        {b?.side && q.fillPrice && (
          <dl className="grid grid-cols-2 gap-2">
            <Metric label="Quoted price">{q.quotePrice ? rate(q.quotePrice) + " USDC" : "—"}</Metric>
            <Metric label="Fill price">{rate(q.fillPrice)} USDC</Metric>
          </dl>
        )}
        {ref && b?.market ? (
          <>
            <dl className="grid grid-cols-2 gap-2">
              <Metric label="Reference price">{money(Dec.fromNumberUnsafe(b.market.usd))}</Metric>
              <Metric label="Fill vs reference" className={costTone(ref.gapBps)}>{bps(ref.gapBps)}</Metric>
              <Metric label="Price difference">{money(ref.gap)}</Metric>
              <Metric label="Network fee estimate">{q.feeUsd ? money(q.feeUsd) : "Unavailable"}</Metric>
            </dl>
            <div className="flex flex-wrap justify-between gap-1 rounded-md bg-raised px-2 py-1.5 font-medium">
              <span>Cost vs reference incl. fee</span>
              <span className={`num ${ref.total ? costTone(ref.total) : "text-fg-3"}`}>{ref.total ? money(ref.total) : "Unavailable"}</span>
            </div>
            <p className="text-[11px] text-fg-3">
              {b.side === "BUY" ? r.outputSymbol : r.inputSymbol} reference from {timestamp(b.market.observedAt)}, captured {Math.floor((b.capturedAt - b.market.observedAt) / 1000)}s later at preparation.
              {b.sol && b.sol.observedAt !== b.market.observedAt && <> SOL fee reference from {timestamp(b.sol.observedAt)}.</>}
              {" "}USD estimates assume 1 USDC = $1. A negative cost means better execution. The price difference can include market movement. Quote shortfall is shown separately.
            </p>
          </>
        ) : <p className="text-[11px] text-fg-3">{unavailable} Reference cost unavailable.</p>}
      </div>
    </section>
  );
}

export function PaperReport({ fill }: { fill: Fill }) {
  const q = paperSpotQuality(fill);
  if (!q) return null;
  return (
    <section className="space-y-2 border-b border-line bg-brand-soft/40 px-3 py-2 text-[12px]" data-testid="paper-execution-report">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Activity className="text-brand-fg" size={14} />
        <span className="font-medium">Execution quality</span>
        <Badge tone="mint">Paper</Badge>
        <span>{fill.side === "BUY" ? "Buy" : "Sell"} {fill.quantity} {fill.symbol}</span>
        <span className="text-[11px] text-fg-3 sm:ml-auto">Source · {fill.priceSource?.startsWith("coingecko:") ? cg : fill.priceSource || "Unknown"} · {timestamp(fill.priceObservedAt)}</span>
      </div>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] gap-2">
        <Metric label="Reference">{money(Dec.from(fill.referencePrice))}</Metric>
        <Metric label="Paper fill">{money(Dec.from(fill.fillPrice))}</Metric>
        <Metric label="Simulated shortfall" className={costTone(q.gapBps)}>{bps(q.gapBps)}</Metric>
        <Metric label="Price difference">{money(q.gap)}</Metric>
        <Metric label="Paper fee">{fill.fee ? money(Dec.from(fill.fee)) : "Unavailable"}</Metric>
        <Metric label="Cost incl. fee">{q.total ? money(q.total) : "Unavailable"}</Metric>
      </dl>
    </section>
  );
}
