"use client";
import { useEffect, useMemo, useState } from "react";
import { PreTradeCheck } from "@/components/intel/PreTradeCheck";
import { useAlerts } from "@/store/alerts";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, PanelLeftClose, PanelLeftOpen, Star, ShieldCheck, RotateCcw } from "lucide-react";
import { Dec } from "@axior/financial-engine";
import { valueAccount } from "@axior/paper-trading";
import type { AssetRecord } from "@axior/asset-registry";
import { api } from "@/lib/api";
import type { MarketRow } from "@/lib/types";
import { TRADABLE, isRwa } from "@/lib/assets";
import { changeClass, fmtPct, fmtUsd, shortAddr, ago } from "@/lib/format";
import { marksFrom, useHydrated, useTradablePrices } from "@/lib/hooks";
import { useApp } from "@/store/app";
import { Badge } from "@/components/ui";
import { PriceChart } from "./PriceChart";
import { OrderPanel, type PriceInfo } from "./OrderPanel";
import { BottomDrawer } from "./BottomDrawer";

const IDS = TRADABLE.map((a) => a.coingeckoId).filter(Boolean).join(",");

function useTradableMarkets() {
  return useQuery({ queryKey: ["markets", "tradable"], queryFn: () => api<MarketRow[]>(`/api/v1/markets?ids=${IDS}`), refetchInterval: 60_000 });
}

function Watchlist({ current, rows }: { current: string; rows: Map<string, MarketRow> }) {
  const watch = useApp((s) => s.watchlist);
  const [f, setF] = useState("");
  const list = TRADABLE.filter((a) => (a.symbol + a.name).toLowerCase().includes(f.toLowerCase())).sort((a, b) => Number(watch.includes(b.coingeckoId ?? "")) - Number(watch.includes(a.coingeckoId ?? "")));
  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-line p-2"><input value={f} onChange={(e) => setF(e.target.value)} placeholder="Search tradable" aria-label="Search tradable assets" className="h-7 w-full rounded border border-line bg-bg px-2 text-[12px] outline-none focus:border-brand" /></div>
      <ul className="min-h-0 flex-1 overflow-y-auto" aria-label="Tradable assets">
        {list.map((a) => {
          const r = a.coingeckoId ? rows.get(a.coingeckoId) : undefined;
          const starred = watch.includes(a.coingeckoId ?? "");
          return (
            <li key={a.id}>
              <Link href={`/trade/${a.id}`} aria-current={a.id === current ? "page" : undefined} className={`flex items-center justify-between gap-2 px-2.5 py-1.5 text-[12px] hover:bg-hover ${a.id === current ? "bg-raised" : ""}`}>
                <span className="flex min-w-0 items-center gap-1.5">
                  {starred ? <Star size={10} fill="var(--warn)" stroke="var(--warn)" aria-label="In watchlist" /> : <span className="w-[10px]" />}
                  <span className="font-medium">{a.symbol}</span>
                  {isRwa(a) && <span className="text-[9px] text-mint">RWA</span>}
                </span>
                <span className="text-right">
                  <span className="num block">{fmtUsd(r?.price)}</span>
                  <span className={`num block text-[10px] ${changeClass(r?.change24h)}`}>{fmtPct(r?.change24h)}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Stat({ k, v, className = "" }: { k: string; v: React.ReactNode; className?: string }) {
  return <div className={`shrink-0 ${className}`}><div className="text-[10px] text-fg-3">{k}</div><div className="num text-[12px] text-fg-2">{v}</div></div>;
}

function MarketStrip({ asset, row, onToggleWatch, starred }: { asset: AssetRecord; row?: MarketRow; onToggleWatch: () => void; starred: boolean }) {
  const rwa = isRwa(asset);
  return (
    <div className="flex items-center gap-5 overflow-x-auto border-b border-line bg-surface px-3 py-2">
      <div className="flex shrink-0 items-center gap-2">
        {row?.image && <img src={row.image} alt="" width={26} height={26} className="rounded-full" />}
        <div>
          <div className="flex items-center gap-1.5">
            <h1 className="text-[15px] font-semibold">{asset.symbol}<span className="text-fg-3">/USDC</span></h1>
            <button onClick={onToggleWatch} aria-pressed={starred} aria-label={starred ? "Remove from watchlist" : "Add to watchlist"} className="text-fg-3 hover:text-warn"><Star size={13} fill={starred ? "var(--warn)" : "none"} stroke={starred ? "var(--warn)" : "currentColor"} /></button>
          </div>
          <div className="flex items-center gap-1 text-[11px] text-fg-3">
            {rwa ? <Badge tone="mint">Tokenized equity</Badge> : <Badge>Spot</Badge>}
            <span>Jupiter · Solana</span>
            <Link href={`/intelligence/asset/${asset.id}`} className="ml-1 text-brand-fg hover:underline" data-testid="terminal-research-link">Research</Link>
          </div>
        </div>
      </div>
      <div className="shrink-0">
        <div className="num text-[18px] font-semibold">{fmtUsd(row?.price)}</div>
        <div className={`num text-[11px] ${changeClass(row?.change24h)}`}>{fmtPct(row?.change24h)} 24h</div>
      </div>
      <Stat k="24h high" v={fmtUsd(row?.high24h)} />
      <Stat k="24h low" v={fmtUsd(row?.low24h)} />
      <Stat k="24h volume" v={fmtUsd(row?.volume24h, { compact: true })} />
      <Stat k={rwa ? "Tokenized mcap" : "Market cap"} v={fmtUsd(row?.marketCap, { compact: true })} className="hidden md:block" />
      {rwa && <Stat k="Underlying" v={asset.underlying ?? "—"} />}
      {rwa && <Stat k="Issuer" v={asset.issuerId ?? "—"} className="hidden md:block" />}
      <Stat k="Mint" v={<span className="inline-flex items-center gap-1" title={`${asset.mint}\nVerified by: ${asset.sources.join(", ")}`}><ShieldCheck size={11} className="text-pos" />{shortAddr(asset.mint)}</span>} className="hidden lg:block" />
      <Stat k="Data" v={<span title="CoinGecko coins/markets">CoinGecko · {row?.lastUpdated ? ago(Date.parse(row.lastUpdated)) : "—"}</span>} className="hidden xl:block" />
    </div>
  );
}

function AccountBar({ marks }: { marks: Record<string, string | undefined> }) {
  const demo = useApp((s) => s.demo);
  const mode = useApp((s) => s.mode);
  const resetDemo = useApp((s) => s.resetDemo);
  const [confirm, setConfirm] = useState(false);
  if (mode !== "demo" || !demo) return null;
  const v = valueAccount(demo, marks);
  const ret = Dec.from(demo.initialBalance).isPositive() ? v.equity.sub(Dec.from(demo.initialBalance)).div(Dec.from(demo.initialBalance)).mul("100") : null;
  return (
    <div className="flex items-center gap-4 overflow-x-auto border-t border-line px-3 py-1.5 text-[11px]">
      <span className="text-fg-3">Demo equity <span className="num text-fg">{fmtUsd(v.equity.toNumber())}</span></span>
      <span className="text-fg-3">Return <span className={`num ${ret ? changeClass(ret.toNumber()) : ""}`}>{ret ? fmtPct(ret.toNumber()) : "—"}</span></span>
      <span className="text-fg-3">Cash <span className="num text-fg-2">{fmtUsd(v.cash.toNumber())}</span></span>
      <span className="text-fg-3">Reserved <span className="num text-fg-2">{fmtUsd(v.reservedCash.toNumber())}</span></span>
      <span className="text-fg-3">Unrealized <span className={`num ${changeClass(v.perpUnrealized.toNumber())}`}>{fmtUsd(v.perpUnrealized.toNumber())}</span></span>
      {v.spotUnpriced.length > 0 && <span className="text-warn">Unpriced: {v.spotUnpriced.join(", ")}</span>}
      <span className="ml-auto flex shrink-0 items-center gap-1">
        {confirm ? (
          <>
            <span className="text-fg-3">Reset to</span>
            {["10000", "50000", "100000"].map((b) => <button key={b} onClick={() => { resetDemo(b); setConfirm(false); }} className="num rounded border border-line px-1.5 py-0.5 hover:bg-hover">{Number(b) / 1000}k</button>)}
            <button onClick={() => setConfirm(false)} className="px-1 text-fg-3">Cancel</button>
          </>
        ) : (
          <button onClick={() => setConfirm(true)} className="inline-flex items-center gap-1 text-fg-3 hover:text-fg"><RotateCcw size={11} /> Reset demo</button>
        )}
      </span>
    </div>
  );
}

export function TradeTerminal({ assetId }: { assetId: string }) {
  const asset = TRADABLE.find((a) => a.id === assetId)!;
  const hydrated = useHydrated();
  const ws = useApp((s) => s.workspace);
  const setWs = useApp((s) => s.setWorkspace);
  const demo = useApp((s) => s.demo);
  const ensureDemo = useApp((s) => s.ensureDemo);
  const watch = useApp((s) => s.watchlist);
  const toggleWatch = useApp((s) => s.toggleWatch);
  const markets = useTradableMarkets();
  const prices = useTradablePrices();
  useEffect(() => { if (hydrated) ensureDemo(); }, [hydrated, ensureDemo]);
  const investigate = useAlerts((s) => s.investigate);
  useEffect(() => { if (hydrated) investigate(assetId); }, [hydrated, assetId, investigate]);

  const rows = useMemo(() => new Map((markets.data?.data ?? []).map((r) => [r.id, r])), [markets.data]);
  const marks = useMemo(() => marksFrom(prices.data?.data), [prices.data]);
  const priceInfos = useMemo(() => {
    const m: Record<string, PriceInfo> = {};
    for (const a of TRADABLE) {
      const p = a.coingeckoId ? prices.data?.data[a.coingeckoId] : undefined;
      m[a.id] = { usd: p?.usd ?? null, lastUpdatedAt: p?.lastUpdatedAt ?? null };
    }
    return m;
  }, [prices.data]);
  const row = asset.coingeckoId ? rows.get(asset.coingeckoId) : undefined;
  const solPrice = priceInfos.sol?.usd ?? null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <MarketStrip asset={asset} row={row} starred={watch.includes(asset.coingeckoId ?? "")} onToggleWatch={() => asset.coingeckoId && toggleWatch(asset.coingeckoId)} />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-visible">
        {hydrated && ws.watchlistOpen && (
          <aside className="trade-watchlist hidden w-48 shrink-0 border-r border-line bg-surface xl:block" aria-label="Watchlist"><Watchlist current={asset.id} rows={rows} /></aside>
        )}
        <div className="contents lg:flex lg:min-h-0 lg:min-w-0 lg:flex-1 lg:flex-col">
          <div className="relative order-1 h-[360px] shrink-0 lg:order-none lg:h-auto lg:min-h-0 lg:flex-1 lg:shrink">
            <button onClick={() => setWs({ watchlistOpen: !ws.watchlistOpen })} aria-label={ws.watchlistOpen ? "Hide watchlist" : "Show watchlist"} className="absolute bottom-2 left-2 z-20 hidden rounded border border-line bg-surface p-1 text-fg-3 hover:text-fg xl:block">
              {ws.watchlistOpen ? <PanelLeftClose size={13} /> : <PanelLeftOpen size={13} />}
            </button>
            {asset.coingeckoId ? <PriceChart coinId={asset.coingeckoId} assetId={asset.id} fills={hydrated ? demo?.fills ?? [] : []} perps={hydrated ? demo?.perps ?? [] : []} /> : <p className="p-4 text-fg-3">No CoinGecko chart mapping for this asset.</p>}
          </div>
          <div className={`order-3 flex shrink-0 flex-col border-t border-line bg-surface lg:order-none ${hydrated && ws.bottomOpen ? "h-[300px] lg:h-[260px]" : "h-auto"}`}>
            {hydrated && ws.bottomOpen ? (
              <div className="relative min-h-0 flex-1">
                <button onClick={() => setWs({ bottomOpen: false })} aria-label="Collapse account drawer" className="absolute right-2 top-2 z-10 rounded p-0.5 text-fg-3 hover:text-fg"><ChevronDown size={14} /></button>
                <BottomDrawer marks={marks} prices={priceInfos} />
              </div>
            ) : (
              <button onClick={() => setWs({ bottomOpen: true })} className="flex h-9 items-center justify-between px-3 text-[12px] text-fg-3 hover:text-fg"><span>Positions, orders, fills & ledger</span><ChevronUp size={14} /></button>
            )}
            {hydrated && <AccountBar marks={marks} />}
          </div>
        </div>
        <aside className="order-2 flex w-full shrink-0 flex-col border-t border-line bg-surface lg:order-none lg:w-[340px] lg:border-l lg:border-t-0" aria-label="Order entry">
          <div className="lg:min-h-0 lg:flex-1">{hydrated ? <OrderPanel asset={asset} price={priceInfos[asset.id]!} solPrice={solPrice} /> : <div className="p-4 text-fg-3">Loading order entry…</div>}</div>
          {hydrated && <PreTradeCheck assetId={asset.id} symbol={asset.symbol} />}
        </aside>
      </div>
    </div>
  );
}
