"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { ErrorNote, Panel, Segmented } from "@/components/ui";
import { FindingCard } from "./FindingCard";
import type { Finding } from "./types";

interface FundingResp { venue: "hyperliquid"; coin: string; days: number; history: Finding }

/** Venue-specific funding history (Hyperliquid, hourly settlement). Shown beside, never merged with, CoinGecko cross-venue rates. */
export function HyperliquidFundingPanel({ asset }: { asset: string }) {
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const q = useQuery({ queryKey: ["hl-funding", asset, days], queryFn: () => api<FundingResp>(`/api/v1/intelligence/funding?asset=${asset}&days=${days}`), staleTime: 5 * 60_000, retry: false });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[12px] text-fg-3">Hyperliquid settles funding hourly, so its history can be annualized on that interval. Venue-specific; not averaged with the venues above.</p>
        <div className="flex items-center gap-2">
          <Segmented label="History window" value={days} onChange={setDays} options={[{ value: 7, label: "7d" }, { value: 30, label: "30d" }, { value: 90, label: "90d" }]} />
          <Link href={`/strategies?funding=${asset}`} className="text-[11px] text-brand-fg hover:underline">Backtest carry →</Link>
        </div>
      </div>
      {q.isLoading && <Panel><p className="p-4 text-[12px] text-fg-3">Loading Hyperliquid funding…</p></Panel>}
      {q.error && <ErrorNote error={q.error} />}
      {q.data && <FindingCard f={q.data.data.history} />}
    </div>
  );
}
