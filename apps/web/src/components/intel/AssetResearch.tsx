"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAlerts } from "@/store/alerts";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import type { AssetRecord } from "@axior/asset-registry";
import { api } from "@/lib/api";
import { Badge, EmptyState, ErrorNote, Panel } from "@/components/ui";
import { RwaInstrumentIntel, useRwaIntel } from "@/components/RwaIntel";
import { FindingCard } from "./FindingCard";
import { LatestInsightCard, type LatestInsightData } from "./LatestInsight";
import type { Finding } from "./types";

type Tab = "overview" | "fundamentals" | "technicals" | "onchain" | "holders" | "derivatives" | "risk" | "venues" | "news";
const LABEL: Record<Tab, string> = { overview: "Overview", fundamentals: "Fundamentals", technicals: "Technicals", onchain: "On-chain", holders: "Holders & smart money", derivatives: "Derivatives", risk: "Risk", venues: "Venues", news: "News" };
interface TabData { asset: AssetRecord; category: "stablecoin" | "tokenized_equity" | "crypto"; tabs: Tab[]; tab: Tab; findings: Finding[]; latestInsight?: LatestInsightData; generatedAt: string }

const CAT_LABEL = { stablecoin: "Stablecoin", tokenized_equity: "Tokenized equity", crypto: "Crypto" } as const;
const NOTE: Partial<Record<Tab, string>> = {
  holders: "Large holders, holder-count history and, where CoinGecko covers the token, top traders. Unlabelled wallets are unknown entities. Nothing here is a trading signal.",
  onchain: "Recent DEX flow from the latest trades CoinGecko returns. The wallet ranking is a recent-flow view, not a historical top-trader list.",
  derivatives: "Venue-specific: cross-venue funding is shown as reported (intervals differ); Hyperliquid funding is hourly and annualized only for that venue.",
  news: "Third-party headlines and CoinGecko-written insights, attributed to their authors. AXIOR does not score sentiment or verify claims.",
  risk: "Independent on-chain facts. Issuer controls on a regulated tokenized security are expected; the same controls on a speculative token are flagged.",
};

/** Asset Research Workspace (owner brief §3): category-aware tabs, each loaded on demand (asset-scoped credits). */
export function AssetResearch({ asset, tabs, category }: { asset: AssetRecord; tabs: Tab[]; category: TabData["category"] }) {
  const [tab, setTab] = useState<Tab>("overview");
  const q = useQuery({ queryKey: ["intel-asset", asset.id, tab], queryFn: () => api<TabData>(`/api/v1/intelligence/asset/${asset.id}?tab=${tab}`), staleTime: 60_000 });
  const rwa = useRwaIntel();
  const investigate = useAlerts((s) => s.investigate);
  useEffect(() => { investigate(asset.id); }, [asset.id, investigate]);
  const isRwa = category === "tokenized_equity";
  const tradable = asset.id !== "usdc" && asset.id !== "usdt";
  return (
    <div className="mx-auto min-w-0 max-w-6xl space-y-3 p-3 lg:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/intelligence" className="text-fg-3 hover:text-fg-2" aria-label="Back to Intelligence"><ArrowLeft size={16} /></Link>
        {asset.icon && <img src={asset.icon} alt="" width={22} height={22} className="rounded-full" />}
        <h1 className="text-[16px] font-semibold text-fg">{asset.symbol}</h1>
        <span className="text-[13px] text-fg-3">{asset.name}</span>
        <Badge tone="brand">{CAT_LABEL[category]}</Badge>
        {asset.underlying && <Badge>{asset.underlying}</Badge>}
        <div className="ml-auto flex items-center gap-2">
          {tradable && <Link href={`/trade/${asset.id}?review=plan`} className="inline-flex items-center gap-1 rounded-md border border-line px-3 py-1.5 text-[12px] text-brand-fg hover:bg-raised"><img alt="" width={18} height={18} src="/brand/babygecko.svg"/>Generate plan</Link>}
          {tradable && <Link href={`/trade/${asset.id}`} className="inline-flex items-center gap-1 rounded-md bg-brand px-3 py-1.5 text-[12px] font-medium text-white hover:bg-brand-hover" data-testid="research-trade-link">Trade {asset.symbol}<ArrowUpRight size={13} /></Link>}
        </div>
      </div>
      <nav className="-mx-3 overflow-x-auto px-3" aria-label="Research sections">
        <div role="tablist" className="inline-flex gap-1 border-b border-line">
          {tabs.map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`whitespace-nowrap border-b-2 px-3 py-2 text-[12px] font-medium ${tab === t ? "border-brand text-fg" : "border-transparent text-fg-3 hover:text-fg-2"}`}>{LABEL[t]}</button>
          ))}
        </div>
      </nav>
      {NOTE[tab] && <p className="text-[11px] text-fg-3">{NOTE[tab]}</p>}
      {tab === "overview" && <LatestInsightCard data={q.data?.data.latestInsight} loading={q.isLoading} onSeeAll={() => setTab("news")} />}
      {tab === "overview" && isRwa && (
        <Panel title="Issuer, controls, reference price and collateral">
          <div className="p-3 text-[12px]"><RwaInstrumentIntel intel={rwa.data?.data.assets.find((x) => x.assetId === asset.id)} loading={rwa.isLoading} /></div>
        </Panel>
      )}
      {q.isLoading && <Panel><p className="p-4 text-[12px] text-fg-3">Loading {LABEL[tab].toLowerCase()}…</p></Panel>}
      {q.error && <ErrorNote error={q.error} />}
      {q.data && q.data.data.findings.length === 0 && <Panel><EmptyState title="Nothing to show" body="No findings for this section." /></Panel>}
      <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2">
        {q.data?.data.findings.map((f) => (
          <div key={f.id} className={`min-w-0 ${f.table && f.table.rows.length > 3 ? "lg:col-span-2" : ""}`}><FindingCard f={f} /></div>
        ))}
      </div>
      <p className="text-[10px] text-fg-3">Research is informational and read-only. It never places, signs or blocks a trade. Generated {q.data ? new Date(q.data.data.generatedAt).toLocaleString() : "…"}.</p>
    </div>
  );
}
