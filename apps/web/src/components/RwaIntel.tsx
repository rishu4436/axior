"use client";
import Link from "next/link";
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { usEquitySessionOpen } from "@axior/alerts";
import { useAlerts } from "@/store/alerts";
import { api } from "@/lib/api";
import { fmtUsd, shortAddr } from "@/lib/format";
import { useNow } from "@/lib/hooks";
import { Badge, StatusBadge } from "@/components/ui";

export interface RwaIntelAsset {
  assetId: string; symbol: string; mint: string; underlying: string | null;
  issuer: { brand: string; legalName: string; jurisdiction: string; regulator: string; instrument: string; holderRights: string; distribution: string; ownership: string; sources: { label: string; url: string }[] } | null;
  onChain: { supplyUi: number | null; multiplier: number | null; pendingMultiplier: { value: number; effectiveAt: number } | null; mintAuthority: string | null; freezeAuthority: string | null; permanentDelegate: string | null; paused: boolean | null; transferHook: string | null; extensions: string[]; metadataName: string | null } | null;
  reference: { underlying: { price: number; publishTime: number; source?: string; confBps?: number | null } | null; sharesPerToken: { value: number; publishTime: number } | null; tokenPrice: { price: number; publishTime: number; source: string } | null; multiplierCheck: { onChain: number; oracle: number; diffBps: number } | null; status: "AVAILABLE" | "BLOCKED"; premiumPct: string | null; referencePerToken: string | null; reason: string | null; source: string; sessionOpen?: boolean };
  collateral: { venue: "jupiter-lend" | "kamino"; marketId: string; debt: string; maxLtv: number; liquidationThreshold: number | null; borrowRate: number | null; rateKind: "APR" | "APY" }[];
}

export const useRwaIntel = () => useQuery({
  queryKey: ["rwa-intel"],
  queryFn: () => api<{ assets: RwaIntelAsset[]; fetchedAt: number; feedsGeneratedAt: string }>("/api/v1/rwa/intelligence"),
  refetchInterval: () => {
    const now = Date.now();
    // Session boundaries are on minute marks. Refresh just after the bell.
    const nextMinute = 60_000 - now % 60_000;
    for (const delay of [nextMinute, nextMinute + 60_000]) {
      if (usEquitySessionOpen(now) !== usEquitySessionOpen(now + delay)) return delay + 100;
    }
    return 120_000;
  },
});

const R = ({ k, v, title }: { k: string; v: React.ReactNode; title?: string }) => <div className="flex justify-between gap-2 py-0.5"><span className="text-fg-3">{k}</span><span className="num text-right" title={title}>{v}</span></div>;
const age = (ms: number) => { const d = Date.now() - ms; return d < 3_600_000 ? `${Math.round(d / 60_000)} min ago` : d < 172_800_000 ? `${Math.round(d / 3_600_000)} h ago` : `${Math.round(d / 86_400_000)} days ago`; };
const pct = (f: number | null) => (f == null ? "—" : `${(f * 100).toFixed(f < 0.1 ? 2 : 0)}%`);

export function RwaInstrumentIntel({ intel, loading }: { intel: RwaIntelAsset | undefined; loading: boolean }) {
  const investigate = useAlerts((s) => s.investigate);
  const now = useNow(30_000);
  useEffect(() => { if (intel) investigate(intel.assetId); }, [intel, investigate]);
  if (loading) return <p className="text-[11px] text-fg-3">Loading on-chain controls, collateral and reference prices…</p>;
  if (!intel) return null;
  const oc = intel.onChain;
  // Even if a refresh fails, hide the last premium after the closing bell.
  const r = intel.reference.status === "AVAILABLE" && !usEquitySessionOpen(now)
    ? { ...intel.reference, status: "BLOCKED", sessionOpen: false, reason: "MARKET_CLOSED: Outside the scheduled US equity session" }
    : intel.reference;
  return (
    <div className="space-y-2" data-testid={`rwa-intel-${intel.assetId}`}>
      <div className="rounded-md bg-bg p-2.5">
        <div className="flex items-center justify-between py-0.5"><span className="text-fg-3">Premium / discount</span>{r.status === "AVAILABLE" ? <span className={`num font-medium ${Number(r.premiumPct) >= 0 ? "text-pos" : "text-neg"}`} data-testid="premium-value">{Number(r.premiumPct) >= 0 ? "+" : ""}{Number(r.premiumPct).toFixed(2)}%</span> : r.reason?.startsWith("MARKET_CLOSED") ? <Badge tone="warn">Market closed</Badge> : r.reason?.startsWith("NOT_ENTITLED") ? <Badge tone="warn">Feed not entitled</Badge> : <StatusBadge status="BLOCKED_EXTERNAL_DEPENDENCY" />}</div>
        {r.status === "AVAILABLE" && <R k="Reference per token" v={fmtUsd(Number(r.referencePerToken))} />}
        <R k="Underlying (Pyth equity)" v={r.underlying ? `${fmtUsd(r.underlying.price)}${r.underlying.confBps != null ? ` ±${r.underlying.confBps} bps` : ""} · ${age(r.underlying.publishTime)}` : "No feed"} title={r.underlying?.source} />
        <R k="Token price" v={r.tokenPrice ? `${fmtUsd(r.tokenPrice.price)} · ${age(r.tokenPrice.publishTime)}` : "No feed"} title={r.tokenPrice?.source} />
        <R k="Shares per token (mint)" v={oc?.multiplier != null ? oc.multiplier.toFixed(6) : "—"} title="Token-2022 ScaledUiAmount multiplier read from the mint" />
        {r.multiplierCheck && <R k="Oracle ratio cross-check" v={`${r.multiplierCheck.oracle.toFixed(6)} (${r.multiplierCheck.diffBps} bps${r.sharesPerToken ? `, ${age(r.sharesPerToken.publishTime)}` : ""})`} />}
        <p className="mt-1 text-[11px] text-fg-3">{r.source}{r.sessionOpen === false ? " · US regular session closed" : r.sessionOpen ? " · US regular session open" : ""}</p>
        {r.reason && <p className="mt-1 text-[11px] text-fg-3" data-testid="premium-reason">Not shown: {r.reason}. A premium needs a fresh underlying price; the last close is never used.</p>}
      </div>
      <div className="rounded-md border border-line p-2.5">
        <div className="mb-1 flex items-center justify-between font-medium"><span>Collateral eligibility</span><span className="text-[10px] font-normal text-fg-3">live protocol data</span></div>
        {intel.collateral.length === 0 ? <p className="text-[11px] text-fg-3">Not accepted as collateral by Jupiter Lend or Kamino right now.</p> : (
          <ul className="space-y-0.5 text-[11px]" data-testid="rwa-collateral">
            {intel.collateral.map((c) => (
              <li key={c.venue + c.marketId} className="flex justify-between gap-2"><span>{c.venue === "kamino" ? "Kamino" : `Jupiter Lend #${c.marketId}`} → {c.debt}</span><span className="num text-fg-2">LTV {pct(c.maxLtv)} · liq {pct(c.liquidationThreshold)} · {c.borrowRate == null ? "—" : `${(c.borrowRate * 100).toFixed(2)}% ${c.rateKind}`}</span></li>
            ))}
          </ul>
        )}
        {intel.collateral.length > 0 && <Link href={`/earn?collateral=${encodeURIComponent(intel.symbol)}`} className="mt-1.5 block text-[11px] text-brand-fg hover:underline">Inspect borrowing capacity →</Link>}
      </div>
      {oc && (
        <details className="rounded-md border border-line p-2.5 text-[11px]">
          <summary className="cursor-pointer font-medium">On-chain controls (Token-2022)</summary>
          <div className="mt-1">
            <R k="Supply (UI, scaled)" v={oc.supplyUi?.toLocaleString(undefined, { maximumFractionDigits: 2 }) ?? "—"} />
            <R k="Mint authority" v={oc.mintAuthority ? shortAddr(oc.mintAuthority) : "None"} title={oc.mintAuthority ?? ""} />
            <R k="Freeze authority" v={oc.freezeAuthority ? shortAddr(oc.freezeAuthority) : "None"} title={oc.freezeAuthority ?? ""} />
            <R k="Permanent delegate" v={oc.permanentDelegate ? shortAddr(oc.permanentDelegate) : "None"} title={oc.permanentDelegate ?? ""} />
            <R k="Pausable" v={oc.paused == null ? "No" : oc.paused ? "PAUSED" : "Yes (not paused)"} />
            <R k="Transfer hook" v={oc.transferHook ? shortAddr(oc.transferHook) : "None"} />
            {oc.pendingMultiplier && <R k="Scheduled multiplier" v={`${oc.pendingMultiplier.value.toFixed(6)} on ${new Date(oc.pendingMultiplier.effectiveAt).toLocaleDateString()}`} />}
            <div className="mt-1 flex flex-wrap gap-1">{oc.extensions.map((e) => <Badge key={e}>{e}</Badge>)}</div>
            <p className="mt-1 text-fg-3">The issuer can freeze accounts, move tokens (permanent delegate) and pause transfers. These are issuer controls, read directly from the mint.</p>
          </div>
        </details>
      )}
      {intel.issuer && (
        <details className="rounded-md border border-line p-2.5 text-[11px]">
          <summary className="cursor-pointer font-medium">Issuer: {intel.issuer.legalName}</summary>
          <div className="mt-1 space-y-1 text-fg-2">
            <p>{intel.issuer.jurisdiction}. {intel.issuer.regulator}.</p>
            <p>{intel.issuer.instrument}. {intel.issuer.holderRights}.</p>
            <p>{intel.issuer.distribution}. {intel.issuer.ownership}.</p>
            <ul className="text-fg-3">{intel.issuer.sources.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer" className="hover:underline">{s.label}</a></li>)}</ul>
          </div>
        </details>
      )}
    </div>
  );
}
