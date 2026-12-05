"use client";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { FundingRow } from "@/lib/types";
import { fmtPct, fmtUsd } from "@/lib/format";
import { ErrorNote, Panel, SourceTag } from "@/components/ui";
import { AxiorLoader } from "@/components/Brand";
import { JupiterPerpsPanel } from "@/components/perps/JupiterPerpsPanel";
import { HyperliquidFundingPanel } from "@/components/intel/HyperliquidFundingPanel";

const DIR = { LONGS_PAY_SHORTS: "Longs pay shorts", SHORTS_PAY_LONGS: "Shorts pay longs", NEUTRAL: "Neutral" } as const;

export function FundingView() {
  const [asset, setAsset] = useState("SOL");
  const q = useQuery({ queryKey: ["funding"], queryFn: () => api<FundingRow[]>("/api/v1/funding"), refetchInterval: 120_000 });
  const rows = useMemo(() => (q.data?.data ?? []).filter((r) => !asset || r.underlying.toUpperCase() === asset || r.symbol.toUpperCase().startsWith(asset)).sort((a, b) => (b.openInterestUsd ?? 0) - (a.openInterestUsd ?? 0)), [q.data, asset]);
  const rates = rows.map((r) => r.periodicRate).filter((x): x is number => x != null);
  const median = rates.length ? [...rates].sort((a, b) => a - b)[Math.floor(rates.length / 2)]! : null;
  return (
    <div className="mx-auto flex max-w-6xl flex-col p-3 lg:p-6">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-[16px] font-semibold">Funding &amp; perps</h1>
          <p className="text-[12px] text-fg-3">Perpetual funding across venues from CoinGecko derivatives. Rates are per funding period. CoinGecko does not report each venue&apos;s interval, so AXIOR does not annualize them.</p>
        </div>
        <div className="flex gap-1" role="group" aria-label="Underlying">
          {["SOL", "BTC", "ETH", "JUP", "BONK", "WIF"].map((a) => <button key={a} aria-pressed={asset === a} onClick={() => setAsset(a)} className={`rounded-md border px-2.5 py-1 text-[12px] ${asset === a ? "border-brand bg-brand-soft text-brand-fg" : "border-line text-fg-3 hover:text-fg-2"}`}>{a}</button>)}
        </div>
      </div>
      <div className="mb-3 grid grid-cols-3 gap-3">
        <div className="rounded-[var(--radius-card)] border border-line bg-surface p-3"><div className="text-[11px] text-fg-3">Venues listed</div><div className="num text-[18px] font-semibold">{rows.length}</div></div>
        <div className="rounded-[var(--radius-card)] border border-line bg-surface p-3"><div className="text-[11px] text-fg-3">Median rate / period</div><div className="num text-[18px] font-semibold">{median == null ? "—" : fmtPct(median * 100, 4)}</div></div>
        <div className="rounded-[var(--radius-card)] border border-line bg-surface p-3"><div className="text-[11px] text-fg-3">Open interest (sum)</div><div className="num text-[18px] font-semibold">{fmtUsd(rows.reduce((s, r) => s + (r.openInterestUsd ?? 0), 0), { compact: true })}</div></div>
      </div>
      <Panel className="flex max-h-[420px] flex-col" title={`${asset} perpetuals · CoinGecko`} actions={<SourceTag source={q.data?.meta.source} fetchedAt={q.data?.meta.fetchedAt} cacheStatus={q.data?.meta.cacheStatus} />}>
        <div className="min-h-0 flex-1 overflow-auto">
          {q.isLoading ? <div className="flex justify-center py-16"><AxiorLoader variant="lockup" size={48} /></div> : q.error ? <ErrorNote error={q.error} /> : (
            <table className="w-full min-w-[720px] text-[12px]">
              <thead className="sticky top-0 bg-surface text-fg-3"><tr className="border-b border-line"><th className="px-3 py-2 text-left font-medium">Venue</th><th className="px-3 py-2 text-left font-medium">Contract</th><th className="px-3 py-2 text-right font-medium">Mark</th><th className="px-3 py-2 text-right font-medium">Basis vs index</th><th className="px-3 py-2 text-right font-medium">Funding / period</th><th className="px-3 py-2 text-left font-medium">Direction</th><th className="px-3 py-2 text-right font-medium">Open interest</th><th className="px-3 py-2 text-right font-medium">Volume 24h</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.venueId + r.symbol} className="border-b border-line/70">
                    <td className="px-3 py-2">{r.venue}</td>
                    <td className="px-3 py-2 text-fg-2">{r.symbol}</td>
                    <td className="num px-3 py-2 text-right">{fmtUsd(r.price)}</td>
                    <td className="num px-3 py-2 text-right">{fmtPct(r.basisPct, 3)}</td>
                    <td className="num px-3 py-2 text-right">{r.periodicRate == null ? "Unknown" : fmtPct(r.periodicRate * 100, 4)}</td>
                    <td className="px-3 py-2 text-[11px] text-fg-3">{r.direction ? DIR[r.direction] : "Unknown"}</td>
                    <td className="num px-3 py-2 text-right">{fmtUsd(r.openInterestUsd, { compact: true })}</td>
                    <td className="num px-3 py-2 text-right">{fmtUsd(r.volume24hUsd, { compact: true })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {rows.length === 0 && !q.isLoading && !q.error && <p className="p-4 text-fg-3">CoinGecko lists no perpetuals for {asset} right now.</p>}
        </div>
      </Panel>
      <div className="mt-3"><HyperliquidFundingPanel asset={asset.toLowerCase()} /></div>
      <div className="mt-3"><JupiterPerpsPanel /></div>
    </div>
  );
}
