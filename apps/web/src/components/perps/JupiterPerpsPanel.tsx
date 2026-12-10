"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { fmtUsd } from "@/lib/format";
import { Badge, ErrorNote, Panel, Segmented, SourceTag } from "@/components/ui";
import { AxiorLoader } from "@/components/Brand";
import { TrueCostPanel } from "@/components/cost/TrueCostPanel";
import { BetaBadge, PerpsPositions, PerpsTicket } from "./PerpsTicket";

interface PerpMarket {
  asset: "SOL" | "ETH" | "BTC";
  markPrice: string | null;
  change24hPct: string | null;
  longBorrowRatePerHour: string;
  shortBorrowRatePerHour: string;
  api: { longBorrowRatePercent: string; shortBorrowRatePercent: string } | null;
  rateCheck: "MATCH" | "MISMATCH" | "API_UNAVAILABLE";
  longUtilization: string;
  shortUtilization: string;
  baseFeeBps: string;
  openingMaxLeverage: string;
  protocolMaxLeverage: string;
  availableLiquidityUsd: { long: string | null; short: string | null };
  maxRequestExecutionSec: string | null;
  permissions: { allowIncreasePosition: boolean; allowDecreasePosition: boolean };
}
const pctH = (frac: string) => `${(Number(frac) * 100).toFixed(5)}%/h`;
const apr = (frac: string) => `${(Number(frac) * 100 * 8760).toFixed(2)}%/yr`;

export function JupiterPerpsPanel() {
  const q = useQuery({ queryKey: ["perps-markets"], queryFn: () => api<{ markets: PerpMarket[]; fetchedAt: number }>("/api/v1/perps/markets"), refetchInterval: 60_000 });
  const [costAsset, setCostAsset] = useState<"SOL" | "ETH" | "BTC">("SOL");
  const ms = q.data?.data.markets ?? [];
  return (
    <div className="space-y-3">
      <Panel title="Jupiter Perps · JLP markets" actions={<SourceTag source={q.data?.meta.source} fetchedAt={q.data?.meta.fetchedAt} />}>
        {q.isLoading ? <div className="flex justify-center py-8"><AxiorLoader variant="mark" size={32} /></div> : q.error ? <ErrorNote error={q.error} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-[12px]" data-testid="perps-markets">
              <thead className="text-fg-3"><tr className="border-b border-line"><th className="px-3 py-2 text-left font-medium">Market</th><th className="px-3 py-2 text-right font-medium">Mark</th><th className="px-3 py-2 text-right font-medium">Long borrow</th><th className="px-3 py-2 text-right font-medium">Short borrow</th><th className="px-3 py-2 text-right font-medium">Utilization L / S</th><th className="px-3 py-2 text-right font-medium">Base fee</th><th className="px-3 py-2 text-right font-medium">Max lev.</th><th className="px-3 py-2 text-left font-medium">Rate check</th></tr></thead>
              <tbody>
                {ms.map((m) => (
                  <tr key={m.asset} className="border-b border-line/70" data-perp={m.asset}>
                    <td className="px-3 py-2 font-medium">{m.asset}-PERP</td>
                    <td className="num px-3 py-2 text-right">{m.markPrice ? fmtUsd(Number(m.markPrice)) : "—"}</td>
                    <td className="num px-3 py-2 text-right" title={apr(m.longBorrowRatePerHour)}>{pctH(m.longBorrowRatePerHour)}</td>
                    <td className="num px-3 py-2 text-right" title={apr(m.shortBorrowRatePerHour)}>{pctH(m.shortBorrowRatePerHour)}</td>
                    <td className="num px-3 py-2 text-right">{(Number(m.longUtilization) * 100).toFixed(2)}% / {(Number(m.shortUtilization) * 100).toFixed(2)}%</td>
                    <td className="num px-3 py-2 text-right">{(Number(m.baseFeeBps) / 100).toFixed(2)}%</td>
                    <td className="num px-3 py-2 text-right">{m.openingMaxLeverage}×</td>
                    <td className="px-3 py-2"><Badge tone={m.rateCheck === "MATCH" ? "pos" : "warn"} title={m.api ? `API: long ${m.api.longBorrowRatePercent}%/h, short ${m.api.shortBorrowRatePercent}%/h` : "API unavailable"}>{m.rateCheck === "MATCH" ? "On-chain = API" : m.rateCheck === "MISMATCH" ? "Mismatch" : "API down"}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="px-3 py-2 text-[11px] text-fg-3">JLP markets charge an hourly borrow fee on the full position size (no funding). Rates are derived from each custody account&apos;s on-chain jump-rate curve and checked against Jupiter&apos;s API. Trades are executed by Jupiter keepers.</p>
          </div>
        )}
      </Panel>
      <Panel title="Trade Jupiter Perps · leverage" actions={<BetaBadge />}><div className="p-3"><PerpsTicket markets={ms} /></div></Panel>
      <Panel title="Your Jupiter Perps positions" actions={<BetaBadge />}><div className="p-3"><PerpsPositions /></div></Panel>
      <Panel title="Holding cost: spot vs Jupiter Lend vs Jupiter Perps" actions={<Segmented label="Cost asset" value={costAsset} onChange={setCostAsset} options={["SOL", "ETH", "BTC"].map((a) => ({ value: a as "SOL", label: a }))} />}>
        <div className="p-3"><TrueCostPanel key={costAsset} asset={costAsset} /></div>
      </Panel>
    </div>
  );
}
