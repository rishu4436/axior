"use client";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { fmtNum, fmtUsd } from "@/lib/format";
import { ErrorNote, Panel, Segmented, SourceTag } from "@/components/ui";
import type { Finding } from "@/components/intel/types";

interface Bt { venue: "hyperliquid"; coin: string; from: string; to: string; hours: number; hoursInPosition: number; trades: number; fundingPnlUsd: number; feesUsd: number; netPnlUsd: number; netReturnPct: number; annualizedPct: number | null; equity: [number, number][]; assumptions: string[] }
const ASSETS = ["sol", "btc", "eth", "jup", "bonk", "wif", "jto", "pyth"] as const;
const field = "rounded-md border border-line bg-bg px-2 py-1 text-[12px] num";

function Equity({ pts }: { pts: [number, number][] }) {
  if (pts.length < 2) return null;
  const w = 600, h = 120, ys = pts.map((p) => p[1]), min = Math.min(0, ...ys), max = Math.max(0, ...ys), span = max - min || 1;
  const t0 = pts[0]![0], ts = pts[pts.length - 1]![0] - t0 || 1;
  const y = (v: number) => h - ((v - min) / span) * (h - 4) - 2;
  const d = pts.map((p, i) => `${i ? "L" : "M"}${(((p[0] - t0) / ts) * w).toFixed(1)},${y(p[1]).toFixed(1)}`).join(" ");
  return <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-28 w-full" aria-label="Net P&L over time"><line x1="0" x2={w} y1={y(0)} y2={y(0)} stroke="var(--border)" strokeDasharray="3 3" /><path d={d} fill="none" stroke="var(--brand)" strokeWidth="1.25" vectorEffect="non-scaling-stroke" /></svg>;
}

/** Delta-neutral funding-carry backtest on real Hyperliquid hourly funding (paper analysis only; nothing is traded). */
export function FundingBacktest() {
  const sp = useSearchParams();
  const initial = (ASSETS as readonly string[]).includes(sp.get("funding") ?? "") ? sp.get("funding")! : "sol";
  const [asset, setAsset] = useState(initial);
  const [days, setDays] = useState<30 | 90 | 180 | 365>(90);
  const [entry, setEntry] = useState(10), [exit, setExit] = useState(0), [lookback, setLookback] = useState(24), [fee, setFee] = useState(4.5), [notional, setNotional] = useState(10_000);
  const qs = `asset=${asset}&days=${days}&backtest=1&entry=${entry}&exit=${exit}&lookback=${lookback}&fee=${fee}&notional=${notional}`;
  const q = useQuery({ queryKey: ["funding-bt", qs], queryFn: () => api<{ history: Finding; backtest: Bt }>(`/api/v1/intelligence/funding?${qs}`), staleTime: 5 * 60_000, retry: false });
  const bt = q.data?.data.backtest;
  return (
    <Panel title="Funding carry backtest · Hyperliquid" actions={bt ? <SourceTag source="hyperliquid:/info fundingHistory" fetchedAt={Date.parse(q.data!.data.history.computedAt)} /> : null}>
      <div className="grid gap-3 p-3 lg:grid-cols-[280px_1fr]" data-testid="funding-backtest">
        <div className="space-y-2 text-[11px] text-fg-3">
          <label className="block">Asset<select aria-label="Funding asset" className={`${field} mt-0.5 w-full`} value={asset} onChange={(e) => setAsset(e.target.value)}>{ASSETS.map((a) => <option key={a} value={a}>{a.toUpperCase()}</option>)}</select></label>
          <Segmented label="Funding history" value={days} onChange={setDays} options={[{ value: 30, label: "30d" }, { value: 90, label: "90d" }, { value: 180, label: "180d" }, { value: 365, label: "1y" }]} />
          <div className="grid grid-cols-2 gap-2">
            <label>Enter ≥ APR %<input aria-label="Entry APR" className={`${field} mt-0.5 w-full`} type="number" value={entry} onChange={(e) => setEntry(Number(e.target.value))} /></label>
            <label>Exit ≤ APR %<input aria-label="Exit APR" className={`${field} mt-0.5 w-full`} type="number" value={exit} onChange={(e) => setExit(Number(e.target.value))} /></label>
            <label>Lookback (h)<input aria-label="Lookback hours" className={`${field} mt-0.5 w-full`} type="number" value={lookback} onChange={(e) => setLookback(Math.max(1, Math.round(Number(e.target.value) || 1)))} /></label>
            <label>Fee bps / side<input aria-label="Fee bps per side" className={`${field} mt-0.5 w-full`} type="number" value={fee} onChange={(e) => setFee(Math.max(0, Number(e.target.value)))} /></label>
            <label className="col-span-2">Notional USD<input aria-label="Notional" className={`${field} mt-0.5 w-full`} type="number" value={notional} onChange={(e) => setNotional(Math.max(100, Number(e.target.value)))} /></label>
          </div>
          <p>Short the Hyperliquid perp and hold equal spot while the trailing mean funding is above the entry threshold.</p>
        </div>
        <div className="min-w-0 space-y-2">
          {q.isLoading && <p className="text-[12px] text-fg-3">Loading Hyperliquid funding history…</p>}
          {q.error && <ErrorNote error={q.error} />}
          {bt && (
            <>
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[["Net P&L", fmtUsd(bt.netPnlUsd)], ["Funding received", fmtUsd(bt.fundingPnlUsd)], ["Fees", fmtUsd(bt.feesUsd)], ["Net annualized", bt.annualizedPct == null ? "—" : `${fmtNum(bt.annualizedPct, 2)}%`], ["Time in position", `${fmtNum((bt.hoursInPosition / Math.max(1, bt.hours)) * 100, 0)}%`], ["Entries + exits", String(bt.trades)], ["Hours of data", fmtNum(bt.hours, 0)], ["Window", `${bt.from.slice(0, 10)} → ${bt.to.slice(0, 10)}`]].map(([k, v]) => (
                  <div key={k}><dt className="text-[11px] text-fg-3">{k}</dt><dd className="num text-[13px]">{v}</dd></div>
                ))}
              </dl>
              <Equity pts={bt.equity} />
              <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-fg-3">{bt.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>
            </>
          )}
        </div>
      </div>
    </Panel>
  );
}
